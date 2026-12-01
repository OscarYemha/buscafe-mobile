import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const email = vi.hoisted(() => ({ sendAdminNotice: vi.fn() }));

vi.mock('../lib/prisma.js', async () => ({
    default: (await import('../test/fakePrisma.js')).fakePrisma,
}));
vi.mock('./email.js', () => email);

import {
    argentinaDay,
    dailyCallLimit,
    DEFAULT_DAILY_CALL_LIMIT,
    GoogleQuotaExceededError,
    reserveGoogleCall,
} from './googleQuota.js';
import { db, fakePrisma } from '../test/fakePrisma.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

const NOON = new Date('2026-12-01T15:00:00Z'); // 12:00 en Argentina

beforeEach(() =>
{
    db.reset();
    email.sendAdminNotice.mockReset().mockResolvedValue(undefined);
    process.env.GOOGLE_DAILY_CALL_LIMIT = '3';
    process.env.MODERATION_EMAIL = 'moderacion@example.com';
});

afterEach(() =>
{
    delete process.env.GOOGLE_DAILY_CALL_LIMIT;
    vi.restoreAllMocks();
});

describe('tope diario de llamadas a Google', () =>
{
    it('deja pasar hasta el tope y corta la siguiente', async () =>
    {
        for (let i = 0; i < 3; i++)
        {
            await reserveGoogleCall(NOON);
        }

        await expect(reserveGoogleCall(NOON)).rejects.toBeInstanceOf(GoogleQuotaExceededError);
    });

    it('al pasar el tope avisa por mail una sola vez por día', async () =>
    {
        for (let i = 0; i < 3; i++)
        {
            await reserveGoogleCall(NOON);
        }

        await reserveGoogleCall(NOON).catch(() => {});
        await reserveGoogleCall(NOON).catch(() => {});
        await flush();

        expect(email.sendAdminNotice).toHaveBeenCalledTimes(1);
        expect(email.sendAdminNotice.mock.calls[0]?.[0]).toBe('moderacion@example.com');
        expect(email.sendAdminNotice.mock.calls[0]?.[1]).toContain('tope diario');
    });

    it('el conteo arranca de cero a la medianoche de Argentina, no a la de UTC', async () =>
    {
        // 23:30 del 1/12 en Argentina (ya es 2/12 en UTC): mismo día que el mediodía.
        const lateNight = new Date('2026-12-02T02:30:00Z');
        expect(argentinaDay(lateNight)).toEqual(argentinaDay(NOON));

        for (let i = 0; i < 3; i++)
        {
            await reserveGoogleCall(NOON);
        }

        await expect(reserveGoogleCall(lateNight)).rejects.toBeInstanceOf(GoogleQuotaExceededError);

        // 00:30 del 2/12 en Argentina: día nuevo.
        await expect(reserveGoogleCall(new Date('2026-12-02T03:30:00Z'))).resolves.toBeUndefined();
    });

    it('si falla la base, la búsqueda sale igual', async () =>
    {
        vi.spyOn(fakePrisma.googleApiUsage, 'upsert').mockRejectedValue(new Error('base caída'));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await expect(reserveGoogleCall(NOON)).resolves.toBeUndefined();
    });

    it('sin GOOGLE_DAILY_CALL_LIMIT (o inválido) usa el tope por defecto', () =>
    {
        delete process.env.GOOGLE_DAILY_CALL_LIMIT;
        expect(dailyCallLimit()).toBe(DEFAULT_DAILY_CALL_LIMIT);

        process.env.GOOGLE_DAILY_CALL_LIMIT = 'mil';
        expect(dailyCallLimit()).toBe(DEFAULT_DAILY_CALL_LIMIT);
    });
});
