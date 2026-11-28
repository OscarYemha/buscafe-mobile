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
    sendReviewHiddenEmail: email.sendReviewHiddenEmail,
    sendAccountSuspendedEmail: email.sendAccountSuspendedEmail,
    sendModerationNotice: email.sendModerationNotice,
}));

import app from '../app.js';
import { REPORTS_TO_HIDE } from '../routes/reviews.routes.js';
import { getCafeStats } from '../services/cafeStats.js';
import { db } from './fakePrisma.js';
import { createUser, uniqueIp } from './helpers.js';

const report = (id: unknown, body: object, token?: string) =>
{
    const req = request(app)
        .post(`/reviews/${id}/report`)
        .set('X-Forwarded-For', uniqueIp())
        .send(body);

    return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

const seedReview = async () =>
{
    const author = await createUser({ name: 'Autora' });
    const cafe = db.cafes.insert({
        googlePlaceId: `ChIJ${Math.random().toString(36).slice(2)}`,
        name: 'Café <Denunciado>',
        address: 'x',
        latitude: 0,
        longitude: 0,
    });
    const review = db.reviews.insert({
        userId: author.id,
        cafeId: cafe.id,
        rating: 1,
        comment: 'Comentario problemático',
    });

    return { author, cafe, review };
};

/** Que terminen las tareas sin await (el mail sale en segundo plano). */
const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() =>
{
    db.reset();
    email.sendReviewHiddenEmail.mockReset();
    email.sendAccountSuspendedEmail.mockReset().mockResolvedValue(undefined);
    email.sendModerationNotice.mockReset().mockResolvedValue(undefined);
    process.env.MODERATION_EMAIL = 'moderacion@example.com';
});

describe('POST /reviews/:id/report', () =>
{
    it('401 sin sesión', async () =>
    {
        const { review } = await seedReview();

        expect((await report(review.id, { reason: 'SPAM' })).status).toBe(401);
    });

    it('400 sin motivo o con uno inválido', async () =>
    {
        const { review } = await seedReview();
        const me = await createUser();

        expect((await report(review.id, {}, me.token)).status).toBe(400);
        expect((await report(review.id, { reason: 'ME_CAE_MAL' }, me.token)).status).toBe(400);
        expect(db.reviewReports.rows).toHaveLength(0);
    });

    it('404 si la reseña no existe o el id es inválido', async () =>
    {
        const me = await createUser();

        expect((await report(999999, { reason: 'SPAM' }, me.token)).status).toBe(404);
        expect((await report('abc', { reason: 'SPAM' }, me.token)).status).toBe(404);
    });

    it('400 al denunciar la propia reseña', async () =>
    {
        const { author, review } = await seedReview();

        const res = await report(review.id, { reason: 'SPAM' }, author.token);

        expect(res.status).toBe(400);
        expect(db.reviewReports.rows).toHaveLength(0);
    });

    it('guarda la denuncia; repetirla no suma otra', async () =>
    {
        const { review } = await seedReview();
        const me = await createUser();

        expect((await report(review.id, { reason: 'OFFENSIVE' }, me.token)).status).toBe(201);
        expect((await report(review.id, { reason: 'SPAM' }, me.token)).status).toBe(200);

        expect(db.reviewReports.rows).toHaveLength(1);
        expect(db.reviewReports.rows[0]).toMatchObject({
            reviewId: review.id,
            reporterId: me.id,
            reason: 'OFFENSIVE',
        });
    });

    it(`con ${REPORTS_TO_HIDE} denuncias de personas distintas la oculta y avisa una sola vez`, async () =>
    {
        const { review } = await seedReview();

        for (let i = 0; i < REPORTS_TO_HIDE - 1; i++)
        {
            const reporter = await createUser();
            await report(review.id, { reason: 'OFFENSIVE' }, reporter.token);
        }

        expect(db.reviews.find({ id: review.id })?.hiddenAt).toBeNull();

        const last = await createUser();
        await report(review.id, { reason: 'SPAM' }, last.token);
        await flush();

        expect(db.reviews.find({ id: review.id })?.hiddenAt).toBeInstanceOf(Date);
        expect(email.sendReviewHiddenEmail).toHaveBeenCalledTimes(1);
        expect(email.sendReviewHiddenEmail).toHaveBeenCalledWith('moderacion@example.com', {
            reviewId: review.id,
            cafeName: 'Café <Denunciado>',
            authorName: 'Autora',
            rating: 1,
            comment: 'Comentario problemático',
            reasons: ['Lenguaje ofensivo', 'Spam o publicidad'],
            authorHiddenReviews: 1,
        });

        // Una cuarta denuncia no vuelve a avisar.
        const another = await createUser();
        await report(review.id, { reason: 'OTHER' }, another.token);
        await flush();

        expect(email.sendReviewHiddenEmail).toHaveBeenCalledTimes(1);
    });

    it('si falla el mail, la denuncia se guarda igual', async () =>
    {
        email.sendReviewHiddenEmail.mockRejectedValue(new Error('Resend caído'));
        const { review } = await seedReview();
        let lastStatus = 0;

        for (let i = 0; i < REPORTS_TO_HIDE; i++)
        {
            const reporter = await createUser();
            lastStatus = (await report(review.id, { reason: 'OFFENSIVE' }, reporter.token)).status;
        }

        await flush();

        expect(lastStatus).toBe(201);
        expect(db.reviews.find({ id: review.id })?.hiddenAt).toBeInstanceOf(Date);
    });

    it('una reseña oculta sigue oculta aunque su autor la edite', async () =>
    {
        const { author, review } = await seedReview();
        db.reviews.patch(db.reviews.find({ id: review.id })!, { hiddenAt: new Date() });

        const res = await request(app)
            .patch(`/reviews/${review.id}`)
            .set('X-Forwarded-For', uniqueIp())
            .set('Authorization', `Bearer ${author.token}`)
            .send({ rating: 5, comment: 'Ahora digo que es buenísimo' });

        expect(res.status).toBe(200);
        expect(db.reviews.find({ id: review.id })?.hiddenAt).toBeInstanceOf(Date);
    });
});

describe('reseñas ocultas', () =>
{
    it('no se muestran ni cuentan en las estadísticas del café', async () =>
    {
        const { cafe, review } = await seedReview();
        db.reviews.insert({ userId: null, cafeId: cafe.id, rating: 5, comment: 'Visible' });
        db.reviews.patch(db.reviews.find({ id: review.id })!, { hiddenAt: new Date() });

        const stats = await getCafeStats(cafe.googlePlaceId as string);

        expect(stats.reviewsCount).toBe(1);
        expect(stats.rating).toBe(5);
        expect(stats.reviews.map((r) => r.comment)).toEqual(['Visible']);
    });

    it('su autor la sigue viendo en Mis reseñas, con hiddenAt', async () =>
    {
        const { author, review } = await seedReview();
        db.reviews.patch(db.reviews.find({ id: review.id })!, { hiddenAt: new Date() });

        const res = await request(app)
            .get('/users/me/reviews')
            .set('X-Forwarded-For', uniqueIp())
            .set('Authorization', `Bearer ${author.token}`);

        expect(res.body.reviews).toHaveLength(1);
        expect(res.body.reviews[0].hiddenAt).not.toBeNull();
    });
});
