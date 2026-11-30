import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('dotenv/config', () => ({}));

import prisma from '../../lib/prisma.js';
import { getCafeStats } from '../../services/cafeStats.js';
import { createCafe, createUser, resetDb } from './helpers.js';

beforeEach(resetDb);

describe('getCafeStats con Postgres real', () =>
{
    it('no cuenta las reseñas ocultas ni las de cuentas dadas de baja; sí las de cuentas borradas', async () =>
    {
        const cafe = await createCafe();
        const normal = await createUser('Normal');
        const banned = await createUser('Dado de baja');

        await prisma.review.createMany({
            data: [
                { cafeId: cafe.id, userId: normal.id, rating: 4, comment: 'visible' },
                { cafeId: cafe.id, userId: normal.id, rating: 1, comment: 'oculta', hiddenAt: new Date() },
                { cafeId: cafe.id, userId: banned.id, rating: 1, comment: 'de cuenta dada de baja' },
                // Cuenta borrada: userId null (onDelete: SetNull). Tiene que contar.
                { cafeId: cafe.id, userId: null, rating: 5, comment: 'de cuenta borrada' },
            ],
        });
        await prisma.user.update({ where: { id: banned.id }, data: { bannedAt: new Date() } });

        const stats = await getCafeStats(cafe.googlePlaceId);

        expect(stats.reviews.map((review) => review.comment).sort()).toEqual(['de cuenta borrada', 'visible']);
        expect(stats.reviewsCount).toBe(2);
        expect(stats.rating).toBe(4.5);
    });

    it('cuenta las respuestas de Wi-Fi y opciones de comida', async () =>
    {
        const cafe = await createCafe();
        const user = await createUser();

        await prisma.review.createMany({
            data: [
                { cafeId: cafe.id, userId: user.id, rating: 4, comment: 'a', hasWifi: true, hasGlutenFreeOptions: true },
                { cafeId: cafe.id, userId: user.id, rating: 4, comment: 'b', hasWifi: false, hasGlutenFreeOptions: true },
                { cafeId: cafe.id, userId: user.id, rating: 4, comment: 'c' },
            ],
        });

        const stats = await getCafeStats(cafe.googlePlaceId);

        expect(stats.wifi).toEqual({ yesCount: 1, responsesCount: 2 });
        expect(stats.glutenFreeOptions).toEqual({ yesCount: 2, responsesCount: 2 });
        expect(stats.veganOptions).toEqual({ yesCount: 0, responsesCount: 0 });
    });
});
