import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const google = vi.hoisted(() =>
{
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.VERIFICATION_CODE_SECRET = 'test-verification-code-secret';

    return { getPlaceDetails: vi.fn() };
});

vi.mock('dotenv/config', () => ({}));
vi.mock('../lib/prisma.js', async () => ({
    default: (await import('./fakePrisma.js')).fakePrisma,
}));
vi.mock('../lib/supabase.js', () => ({ supabase: {} }));
vi.mock('../services/email.js', () => ({
    sendVerificationEmail: vi.fn(),
    sendEmailChangeVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
}));
vi.mock('../services/googlePlaces.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../services/googlePlaces.js')>()),
    getPlaceDetails: google.getPlaceDetails,
}));

import app from '../app.js';
import { PROFANITY_NAME_MESSAGE, PROFANITY_REVIEW_MESSAGE } from '../services/profanityFilter.js';
import { db } from './fakePrisma.js';
import { createUser, uniqueEmail, uniqueIp } from './helpers.js';

const send = (
    method: 'post' | 'patch',
    path: string,
    body: object,
    token?: string
) =>
{
    const req = request(app)[method](path).set('X-Forwarded-For', uniqueIp());
    return (token ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
};

beforeEach(() =>
{
    db.reset();
    google.getPlaceDetails.mockReset();
});

describe('filtro de lenguaje', () =>
{
    it('POST /reviews rechaza un comentario ofensivo sin consultar a Google ni guardar', async () =>
    {
        const me = await createUser();

        const res = await send('post', '/reviews', {
            googlePlaceId: 'ChIJ_cualquiera',
            rating: 1,
            comment: 'Atiende un pelotudo',
        }, me.token);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe(PROFANITY_REVIEW_MESSAGE);
        expect(google.getPlaceDetails).not.toHaveBeenCalled();
        expect(db.reviews.rows).toHaveLength(0);
    });

    it('PATCH /reviews/:id rechaza un comentario ofensivo y no la cambia', async () =>
    {
        const me = await createUser();
        const cafe = db.cafes.insert({
            googlePlaceId: 'ChIJ_x',
            name: 'Café',
            address: 'x',
            latitude: 0,
            longitude: 0,
        });
        const review = db.reviews.insert({ userId: me.id, cafeId: cafe.id, rating: 4, comment: 'Rico' });

        const res = await send('patch', `/reviews/${review.id}`, { rating: 1, comment: 'una m1erda' }, me.token);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe(PROFANITY_REVIEW_MESSAGE);
        expect(db.reviews.find({ id: review.id })?.comment).toBe('Rico');
    });

    it('el registro rechaza un nombre ofensivo sin crear la cuenta', async () =>
    {
        const res = await send('post', '/users', {
            name: 'Boludo Pérez',
            email: uniqueEmail(),
            password: 'password-segura',
        });

        expect(res.status).toBe(400);
        expect(res.body.error).toBe(PROFANITY_NAME_MESSAGE);
        expect(db.users.rows).toHaveLength(0);
    });

    it('cambiar el nombre a uno ofensivo da 400 y deja el anterior', async () =>
    {
        const me = await createUser({ name: 'Oscar' });

        for (const path of ['/users/me', '/users/me/profile'])
        {
            const res = await send('patch', path, { name: 'forro' }, me.token);

            expect(res.status).toBe(400);
            expect(res.body.error).toBe(PROFANITY_NAME_MESSAGE);
        }

        expect(db.users.find({ id: me.id })?.name).toBe('Oscar');
    });
});
