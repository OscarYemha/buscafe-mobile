import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('dotenv/config', () => ({}));
vi.mock('../../lib/supabase.js', () => ({ supabase: {} }));
vi.mock('../../services/email.js', () => ({
    sendVerificationEmail: vi.fn(),
    sendEmailChangeVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendReviewHiddenEmail: vi.fn().mockResolvedValue(undefined),
    sendAccountSuspendedEmail: vi.fn().mockResolvedValue(undefined),
    sendModerationNotice: vi.fn().mockResolvedValue(undefined),
    sendAdminNotice: vi.fn().mockResolvedValue(undefined),
}));

import app from '../../app.js';
import prisma from '../../lib/prisma.js';
import { REPORTS_TO_HIDE } from '../../routes/reviews.routes.js';
import { PROFILE_REPORTS_TO_SUSPEND } from '../../services/userModeration.js';
import { createCafe, createUser, resetDb, uniqueIp } from './helpers.js';

const HOUR = 60 * 60 * 1000;

type TestUser = Awaited<ReturnType<typeof createUser>>;

const report = (reviewId: number, user: TestUser) =>
    request(app)
        .post(`/reviews/${reviewId}/report`)
        .set('X-Forwarded-For', uniqueIp())
        .set(user.auth)
        .send({ reason: 'OFFENSIVE' });

const reportBy = async (people: number, reviewIds: number[]) =>
{
    for (let i = 0; i < people; i++)
    {
        await report(reviewIds[i % reviewIds.length]!, await createUser(`Denunciante ${i}`));
    }
};

beforeEach(async () =>
{
    await resetDb();
    delete process.env.MODERATION_EMAIL;
});

describe('denuncias de reseñas con Postgres real', () =>
{
    it(`con ${REPORTS_TO_HIDE} personas distintas se oculta; repetir no suma`, async () =>
    {
        const author = await createUser('Autor');
        const cafe = await createCafe();
        const review = await prisma.review.create({
            data: { cafeId: cafe.id, userId: author.id, rating: 1, comment: 'denunciada' },
        });

        await reportBy(REPORTS_TO_HIDE - 1, [review.id]);

        const repeated = await createUser();
        expect((await report(review.id, repeated)).status).toBe(201);
        // La restricción única (reviewId, reporterId) de la base: 200, no otra denuncia.
        expect((await report(review.id, repeated)).status).toBe(200);

        expect(await prisma.reviewReport.count({ where: { reviewId: review.id } })).toBe(REPORTS_TO_HIDE);
        expect((await prisma.review.findUnique({ where: { id: review.id } }))?.hiddenAt).toBeInstanceOf(Date);
    });

    it('al borrar la reseña se borran sus denuncias (cascada)', async () =>
    {
        const author = await createUser();
        const cafe = await createCafe();
        const review = await prisma.review.create({
            data: { cafeId: cafe.id, userId: author.id, rating: 1, comment: 'x' },
        });
        await reportBy(2, [review.id]);

        const res = await request(app)
            .delete(`/reviews/${review.id}`)
            .set('X-Forwarded-For', uniqueIp())
            .set(author.auth);

        expect(res.status).toBe(204);
        expect(await prisma.reviewReport.count()).toBe(0);
    });
});

describe('suspensión de perfiles con Postgres real', () =>
{
    it('cuenta personas distintas entre todas sus reseñas y suspende 24 h', async () =>
    {
        const author = await createUser('Autor');
        const cafe = await createCafe();
        const reviews = await Promise.all([1, 2].map((n) =>
            prisma.review.create({ data: { cafeId: cafe.id, userId: author.id, rating: 1, comment: `r${n}` } })
        ));

        await reportBy(PROFILE_REPORTS_TO_SUSPEND, reviews.map((review) => review.id));

        const row = await prisma.user.findUnique({ where: { id: author.id } });
        expect(row?.suspensionCount).toBe(1);
        expect(row?.tokenVersion).toBe(1);
        expect(row?.suspendedUntil?.getTime()).toBeGreaterThan(Date.now() + 23 * HOUR);
    });

    it('solo cuentan las denuncias posteriores al reinicio del conteo', async () =>
    {
        const author = await createUser('Reincidente');
        const cafe = await createCafe();
        const review = await prisma.review.create({
            data: { cafeId: cafe.id, userId: author.id, rating: 1, comment: 'x' },
        });

        // Ya cumplió una suspensión; el conteo arrancó hace 2 días.
        await prisma.user.update({
            where: { id: author.id },
            data: {
                suspensionCount: 1,
                suspendedUntil: new Date(Date.now() - 24 * HOUR),
                reportsCountedSince: new Date(Date.now() - 48 * HOUR),
            },
        });

        // Denuncias viejas: no cuentan.
        for (let i = 0; i < PROFILE_REPORTS_TO_SUSPEND; i++)
        {
            const old = await createUser(`Vieja ${i}`);
            await prisma.reviewReport.create({
                data: { reviewId: review.id, reporterId: old.id, reason: 'OFFENSIVE', createdAt: new Date(Date.now() - 72 * HOUR) },
            });
        }

        await reportBy(1, [review.id]);

        expect((await prisma.user.findUnique({ where: { id: author.id } }))?.banReviewRequestedAt).toBeNull();
    });
});

describe('reseñas con Postgres real', () =>
{
    it('editar dentro del período de gracia no marca editada; después sí', async () =>
    {
        const user = await createUser();
        const cafe = await createCafe();
        const recent = await prisma.review.create({ data: { cafeId: cafe.id, userId: user.id, rating: 3, comment: 'nueva' } });
        const old = await prisma.review.create({
            data: { cafeId: cafe.id, userId: user.id, rating: 3, comment: 'vieja', createdAt: new Date(Date.now() - 2 * HOUR) },
        });

        const edit = (id: number) =>
            request(app)
                .patch(`/reviews/${id}`)
                .set('X-Forwarded-For', uniqueIp())
                .set(user.auth)
                .send({ rating: 5, comment: 'editada' });

        expect((await edit(recent.id)).body.editedAt).toBeNull();
        expect((await edit(old.id)).body.editedAt).not.toBeNull();
    });

    it('24 horas entre reseñas del mismo café: la consulta por café funciona', async () =>
    {
        const user = await createUser();
        const cafe = await createCafe();
        const other = await createCafe('Otro');

        const publish = (googlePlaceId: string) =>
            request(app)
                .post('/reviews')
                .set('X-Forwarded-For', uniqueIp())
                .set(user.auth)
                .send({ googlePlaceId, rating: 4, comment: 'rico' });

        expect((await publish(cafe.googlePlaceId)).status).toBe(201);
        expect((await publish(cafe.googlePlaceId)).status).toBe(409);
        expect((await publish(other.googlePlaceId)).status).toBe(201);

        await prisma.review.updateMany({ where: { cafeId: cafe.id }, data: { createdAt: new Date(Date.now() - 25 * HOUR) } });

        expect((await publish(cafe.googlePlaceId)).status).toBe(201);
        expect(await prisma.review.count({ where: { cafeId: cafe.id } })).toBe(2);
    });

    it('Mis reseñas devuelve hiddenAt y las opciones de comida', async () =>
    {
        const user = await createUser();
        const cafe = await createCafe();
        await prisma.review.create({
            data: { cafeId: cafe.id, userId: user.id, rating: 2, comment: 'x', hiddenAt: new Date(), hasVeganOptions: true },
        });

        const res = await request(app)
            .get('/users/me/reviews')
            .set('X-Forwarded-For', uniqueIp())
            .set(user.auth);

        expect(res.status).toBe(200);
        expect(res.body.reviews[0].hiddenAt).not.toBeNull();
        expect(res.body.reviews[0].hasVeganOptions).toBe(true);
    });
});
