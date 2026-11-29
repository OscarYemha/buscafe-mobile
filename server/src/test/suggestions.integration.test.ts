import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const email = vi.hoisted(() =>
{
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.VERIFICATION_CODE_SECRET = 'test-verification-code-secret';

    return { sendAdminNotice: vi.fn() };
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
    sendAdminNotice: email.sendAdminNotice,
}));

import app from '../app.js';
import { PROFANITY_MESSAGE } from '../services/profanityFilter.js';
import { db } from './fakePrisma.js';
import { createUser, uniqueIp } from './helpers.js';

const PLACE = 'ChIJ_cafe_reportado';

const post = (path: string, body: object, token?: string) =>
{
    const req = request(app).post(path).set('X-Forwarded-For', uniqueIp()).send(body);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() =>
{
    db.reset();
    email.sendAdminNotice.mockReset().mockResolvedValue(undefined);
    process.env.MODERATION_EMAIL = 'moderacion@example.com';
});

describe('POST /cafes/place/:id/report', () =>
{
    const report = (body: object, token?: string, place = PLACE) =>
        post(`/cafes/place/${place}/report`, body, token);

    it('401 sin sesión', async () =>
    {
        expect((await report({ reason: 'CLOSED' })).status).toBe(401);
    });

    it('400 con motivo inválido, comentario muy largo o ID inválido', async () =>
    {
        const me = await createUser();

        expect((await report({ reason: 'NO_ME_GUSTA' }, me.token)).status).toBe(400);
        expect((await report({ reason: 'OTHER', comment: 'x'.repeat(501) }, me.token)).status).toBe(400);
        expect((await report({ reason: 'CLOSED' }, me.token, 'a b')).status).toBe(400);
        expect(db.cafeReports.rows).toHaveLength(0);
    });

    it('400 con un comentario ofensivo', async () =>
    {
        const me = await createUser();

        const res = await report({ reason: 'OTHER', comment: 'el dueño es un boludo' }, me.token);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe(PROFANITY_MESSAGE);
    });

    it('guarda el reporte y avisa a moderación; repetirlo no suma otro', async () =>
    {
        const me = await createUser();

        const first = await report({ reason: 'CLOSED', comment: ' Ahora es una heladería ', cafeName: 'Café X' }, me.token);
        const again = await report({ reason: 'OTHER' }, me.token);
        await flush();

        expect(first.status).toBe(201);
        expect(again.status).toBe(200);
        expect(db.cafeReports.rows).toHaveLength(1);
        expect(db.cafeReports.rows[0]).toMatchObject({
            googlePlaceId: PLACE,
            cafeName: 'Café X',
            reason: 'CLOSED',
            comment: 'Ahora es una heladería',
            reporterId: me.id,
        });
        expect(email.sendAdminNotice).toHaveBeenCalledTimes(1);
        expect(email.sendAdminNotice.mock.calls[0]?.[1]).toBe('Reporte de cafetería: Café X');
    });

    it('si el café está en la base usa su nombre real, no el que manda la app', async () =>
    {
        const me = await createUser();
        db.cafes.insert({ googlePlaceId: PLACE, name: 'Nombre real', address: 'x', latitude: 0, longitude: 0 });

        await report({ reason: 'NOT_A_CAFE', cafeName: 'NOMBRE FALSO' }, me.token);

        expect(db.cafeReports.rows[0]?.cafeName).toBe('Nombre real');
    });
});

describe('POST /suggestions', () =>
{
    it('401 sin sesión', async () =>
    {
        expect((await post('/suggestions', { name: 'Café', address: 'Palermo' })).status).toBe(401);
    });

    it('400 sin nombre o sin dirección', async () =>
    {
        const me = await createUser();

        expect((await post('/suggestions', { name: '', address: 'Palermo' }, me.token)).status).toBe(400);
        expect((await post('/suggestions', { name: 'Café', address: '   ' }, me.token)).status).toBe(400);
        expect((await post('/suggestions', { name: 'x'.repeat(101), address: 'Palermo' }, me.token)).status).toBe(400);
        expect(db.cafeSuggestions.rows).toHaveLength(0);
    });

    it('400 con lenguaje ofensivo en cualquier campo', async () =>
    {
        const me = await createUser();

        const res = await post('/suggestions', { name: 'Café', address: 'Palermo', comment: 'una mierda de lugar' }, me.token);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe(PROFANITY_MESSAGE);
    });

    it('guarda la sugerencia y avisa a moderación', async () =>
    {
        const me = await createUser();

        const res = await post('/suggestions', {
            name: ' Café Nuevo ',
            address: 'Honduras 5000, Palermo',
            comment: 'Abrió hace un mes',
        }, me.token);
        await flush();

        expect(res.status).toBe(201);
        expect(db.cafeSuggestions.rows[0]).toMatchObject({
            name: 'Café Nuevo',
            address: 'Honduras 5000, Palermo',
            comment: 'Abrió hace un mes',
            userId: me.id,
        });
        expect(email.sendAdminNotice).toHaveBeenCalledTimes(1);
        expect(email.sendAdminNotice.mock.calls[0]?.[3]?.[0]).toContain('--find-place');
    });
});
