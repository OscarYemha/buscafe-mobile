import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('dotenv/config', () => ({}));
vi.mock('../../services/email.js', () => ({ sendAdminNotice: vi.fn().mockResolvedValue(undefined) }));

import prisma from '../../lib/prisma.js';
import { argentinaDay, GoogleQuotaExceededError, reserveGoogleCall } from '../../services/googleQuota.js';
import { resetDb } from './helpers.js';

beforeEach(async () =>
{
    await resetDb();
    process.env.GOOGLE_DAILY_CALL_LIMIT = '10';
});

afterEach(() =>
{
    delete process.env.GOOGLE_DAILY_CALL_LIMIT;
});

describe('tope diario de Google con Postgres real', () =>
{
    it('con 25 llamadas simultáneas pasan exactamente 10 (sin carreras) y se cuentan todas', async () =>
    {
        const now = new Date();

        const results = await Promise.allSettled(
            Array.from({ length: 25 }, () => reserveGoogleCall(now))
        );

        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
        expect(results.filter((r) =>
            r.status === 'rejected' && r.reason instanceof GoogleQuotaExceededError
        )).toHaveLength(15);

        const row = await prisma.googleApiUsage.findUnique({ where: { day: argentinaDay(now) } });
        expect(row?.calls).toBe(25);
        expect(row?.limitNotifiedAt).toBeInstanceOf(Date);
    });
});
