import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const email = vi.hoisted(() =>
{
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.VERIFICATION_CODE_SECRET = 'test-verification-code-secret';

    return {
        sendReviewHiddenEmail: vi.fn(),
        sendAccountSuspendedEmail: vi.fn(),
        sendModerationNotice: vi.fn(),
    };
});

vi.mock('dotenv/config', () => ({}));
vi.mock('../lib/prisma.js', async () => ({
    default: (await import('./fakePrisma.js')).fakePrisma,
}));
vi.mock('../lib/prisma', async () => ({
    default: (await import('./fakePrisma.js')).fakePrisma,
}));
vi.mock('../lib/supabase.js', () => ({ supabase: {} }));
vi.mock('../services/email.js', () => ({
    sendVerificationEmail: vi.fn(),
    sendEmailChangeVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    ...email,
}));

import app from '../app.js';
import { getCafeStats } from '../services/cafeStats.js';
import { BANNED_MESSAGE, PROFILE_REPORTS_TO_SUSPEND, SUSPENSION_MS } from '../services/userModeration.js';
import { db } from './fakePrisma.js';
import { createUser, uniqueIp } from './helpers.js';

const HOUR = 60 * 60 * 1000;

const report = (reviewId: unknown, token: string) =>
    request(app)
        .post(`/reviews/${reviewId}/report`)
        .set('X-Forwarded-For', uniqueIp())
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'OFFENSIVE' });

const login = (user: { email: string; password: string }, password = user.password) =>
    request(app)
        .post('/users/login')
        .set('X-Forwarded-For', uniqueIp())
        .send({ email: user.email, password });

const seedAuthorWithReviews = async (count: number) =>
{
    const author = await createUser({ name: 'Autor Problemático' });
    const cafe = db.cafes.insert({
        googlePlaceId: `ChIJ${Math.random().toString(36).slice(2)}`,
        name: 'Café',
        address: 'x',
        latitude: 0,
        longitude: 0,
    });

    const reviews = Array.from({ length: count }, (_, i) =>
        db.reviews.insert({ userId: author.id, cafeId: cafe.id, rating: 1, comment: `Reseña ${i}` })
    );

    return { author, cafe, reviews };
};

/** N personas distintas denuncian (repartidas entre las reseñas). */
const reportBy = async (people: number, reviews: { id: unknown }[]) =>
{
    for (let i = 0; i < people; i++)
    {
        const reporter = await createUser();
        await report(reviews[i % reviews.length]!.id, reporter.token);
    }
};

const flush = () => new Promise((resolve) => setImmediate(resolve));
const authorRow = (id: number) => db.users.find({ id })!;

beforeEach(() =>
{
    db.reset();
    Object.values(email).forEach((fn) => fn.mockReset().mockResolvedValue(undefined));
    process.env.MODERATION_EMAIL = 'moderacion@example.com';
});

describe('suspensión automática de perfiles', () =>
{
    it(`con ${PROFILE_REPORTS_TO_SUSPEND} personas distintas (entre todas sus reseñas) lo suspende 24 h`, async () =>
    {
        const { author, reviews } = await seedAuthorWithReviews(2);
        const before = Date.now();

        await reportBy(PROFILE_REPORTS_TO_SUSPEND, reviews);
        await flush();

        const row = authorRow(author.id);
        expect(row.suspensionCount).toBe(1);
        expect(row.tokenVersion).toBe(1);
        expect((row.suspendedUntil as Date).getTime()).toBeGreaterThanOrEqual(before + SUSPENSION_MS);
        expect(row.reportsCountedSince).toBeInstanceOf(Date);

        expect(email.sendAccountSuspendedEmail).toHaveBeenCalledTimes(1);
        expect(email.sendAccountSuspendedEmail.mock.calls[0]?.[0]).toBe(author.email);
        expect(email.sendModerationNotice).toHaveBeenCalledTimes(1);
        expect(email.sendModerationNotice.mock.calls[0]?.[1].subject).toContain('suspendido');
    });

    it('con una persona menos no pasa nada', async () =>
    {
        const { author, reviews } = await seedAuthorWithReviews(3);

        await reportBy(PROFILE_REPORTS_TO_SUSPEND - 1, reviews);

        expect(authorRow(author.id).suspensionCount).toBe(0);
        expect(email.sendAccountSuspendedEmail).not.toHaveBeenCalled();
    });

    it('la misma persona denunciando varias reseñas cuenta una sola vez', async () =>
    {
        const { author, reviews } = await seedAuthorWithReviews(PROFILE_REPORTS_TO_SUSPEND);
        const reporter = await createUser();

        for (const review of reviews)
        {
            await report(review.id, reporter.token);
        }

        await reportBy(PROFILE_REPORTS_TO_SUSPEND - 2, reviews);

        expect(authorRow(author.id).suspensionCount).toBe(0);
    });

    it('la suspensión cierra la sesión y bloquea el login con el motivo', async () =>
    {
        const { author, reviews } = await seedAuthorWithReviews(1);

        await reportBy(PROFILE_REPORTS_TO_SUSPEND, reviews);

        const me = await request(app)
            .get('/users/me')
            .set('X-Forwarded-For', uniqueIp())
            .set('Authorization', `Bearer ${author.token}`);
        expect(me.status).toBe(401);

        const res = await login(author);
        expect(res.status).toBe(403);
        expect(res.body.accountSuspended).toBe(true);
        expect(res.body.error).toMatch(/suspendida hasta el .* Si vuelve a pasar, se dará de baja/);
    });

    it('con la contraseña mal no revela que está suspendida', async () =>
    {
        const { author, reviews } = await seedAuthorWithReviews(1);
        await reportBy(PROFILE_REPORTS_TO_SUSPEND, reviews);

        const res = await login(author, 'otra-cosa');

        expect(res.status).toBe(401);
        expect(res.body.accountSuspended).toBeUndefined();
    });

    it('pasadas las 24 h puede volver a entrar', async () =>
    {
        const { author, reviews } = await seedAuthorWithReviews(1);
        await reportBy(PROFILE_REPORTS_TO_SUSPEND, reviews);

        db.users.patch(authorRow(author.id), { suspendedUntil: new Date(Date.now() - HOUR) });

        expect((await login(author)).status).toBe(200);
    });
});

describe('reincidencia: pedido de baja', () =>
{
    const suspendedYesterday = async () =>
    {
        const setup = await seedAuthorWithReviews(2);

        // Ya cumplió una suspensión: el conteo arrancó hace 2 días.
        db.users.patch(authorRow(setup.author.id), {
            suspensionCount: 1,
            suspendedUntil: new Date(Date.now() - 24 * HOUR),
            reportsCountedSince: new Date(Date.now() - 48 * HOUR),
        });

        return setup;
    };

    it('las denuncias anteriores a la suspensión no cuentan', async () =>
    {
        const { author, reviews } = await suspendedYesterday();

        // 4 denuncias viejas, de antes del reinicio del conteo.
        for (let i = 0; i < PROFILE_REPORTS_TO_SUSPEND - 1; i++)
        {
            const reporter = await createUser();
            db.reviewReports.insert({
                reviewId: reviews[0]!.id,
                reporterId: reporter.id,
                reason: 'OFFENSIVE',
                createdAt: new Date(Date.now() - 72 * HOUR),
            });
        }

        await reportBy(1, reviews);

        expect(authorRow(author.id).banReviewRequestedAt).toBeNull();
        expect(email.sendModerationNotice).not.toHaveBeenCalled();
    });

    it('al volver a llegar al límite pide la baja una sola vez, sin aplicarla', async () =>
    {
        const { author, reviews } = await suspendedYesterday();

        await reportBy(PROFILE_REPORTS_TO_SUSPEND + 2, reviews);
        await flush();

        const row = authorRow(author.id);
        expect(row.banReviewRequestedAt).toBeInstanceOf(Date);
        expect(row.bannedAt).toBeNull();
        expect(row.suspensionCount).toBe(1);

        expect(email.sendModerationNotice).toHaveBeenCalledTimes(1);
        expect(email.sendModerationNotice.mock.calls[0]?.[1].subject).toContain('Confirmá la baja');
        expect(email.sendAccountSuspendedEmail).not.toHaveBeenCalled();

        // Sigue pudiendo entrar hasta que Oscar decida.
        expect((await login(author)).status).toBe(200);
    });
});

describe('cuenta dada de baja', () =>
{
    it('no puede entrar y sus reseñas no se muestran ni cuentan', async () =>
    {
        const { author, cafe } = await seedAuthorWithReviews(2);
        db.reviews.insert({ userId: null, cafeId: cafe.id, rating: 5, comment: 'De otra persona' });
        db.users.patch(authorRow(author.id), { bannedAt: new Date() });

        const res = await login(author);
        expect(res.status).toBe(403);
        expect(res.body.error).toBe(BANNED_MESSAGE);

        const stats = await getCafeStats(cafe.googlePlaceId as string);
        expect(stats.reviews.map((review) => review.comment)).toEqual(['De otra persona']);
        expect(stats.rating).toBe(5);
    });
});
