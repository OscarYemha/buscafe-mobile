import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('dotenv/config', () => ({}));
vi.mock('../../lib/supabase.js', () => ({ supabase: {} }));
vi.mock('../../services/email.js', () => ({
    sendVerificationEmail: vi.fn(),
    sendEmailChangeVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendAdminNotice: vi.fn().mockResolvedValue(undefined),
}));

import app from '../../app.js';
import prisma from '../../lib/prisma.js';
import { clearPlaceOverridesCache, loadPlaceOverrides } from '../../services/placeOverrides.js';
import { createUser, resetDb, uniqueIp } from './helpers.js';

beforeEach(async () =>
{
    await resetDb();
    clearPlaceOverridesCache();
    delete process.env.MODERATION_EMAIL;
});

describe('reportes y sugerencias de cafeterías con Postgres real', () =>
{
    it('un reporte por persona y lugar (restricción única de la base)', async () =>
    {
        const user = await createUser();

        const send = () =>
            request(app)
                .post('/cafes/place/ChIJ_db_lugar/report')
                .set('X-Forwarded-For', uniqueIp())
                .set(user.auth)
                .send({ reason: 'CLOSED', cafeName: 'Café' });

        expect((await send()).status).toBe(201);
        expect((await send()).status).toBe(200);
        expect(await prisma.cafeReport.count()).toBe(1);
    });

    it('guarda la sugerencia', async () =>
    {
        const user = await createUser();

        const res = await request(app)
            .post('/suggestions')
            .set('X-Forwarded-For', uniqueIp())
            .set(user.auth)
            .send({ name: 'Café Nuevo', address: 'Palermo' });

        expect(res.status).toBe(201);
        expect(await prisma.cafeSuggestion.findFirst({ where: { userId: user.id } })).toMatchObject({
            name: 'Café Nuevo',
            address: 'Palermo',
            resolvedAt: null,
        });
    });

    it('carga los lugares escondidos y habilitados', async () =>
    {
        await prisma.placeOverride.createMany({
            data: [
                { googlePlaceId: 'ChIJ_escondido', action: 'HIDE' },
                { googlePlaceId: 'ChIJ_habilitado', action: 'ALLOW' },
            ],
        });

        const overrides = await loadPlaceOverrides();

        expect([...overrides.hidden]).toEqual(['ChIJ_escondido']);
        expect([...overrides.allowed]).toEqual(['ChIJ_habilitado']);
    });

    it('al borrar una cuenta se borran sus reportes y sugerencias (cascada)', async () =>
    {
        const user = await createUser();
        await prisma.cafeReport.create({
            data: { googlePlaceId: 'ChIJ_x', cafeName: 'X', reason: 'OTHER', reporterId: user.id },
        });
        await prisma.cafeSuggestion.create({ data: { name: 'Y', address: 'Z', userId: user.id } });

        await prisma.user.delete({ where: { id: user.id } });

        expect(await prisma.cafeReport.count()).toBe(0);
        expect(await prisma.cafeSuggestion.count()).toBe(0);
    });
});
