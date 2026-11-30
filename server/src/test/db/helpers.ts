import jwt from 'jsonwebtoken';
import prisma from '../../lib/prisma.js';

/*
 * Vacía todas las tablas (menos las migraciones). Sin RESTART IDENTITY a
 * propósito: los IDs siguen creciendo entre tests, así los rate limiters
 * (en memoria, por usuario) no mezclan usuarios de tests distintos.
 */
export async function resetDb()
{
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    `;

    if (tables.length > 0)
    {
        await prisma.$executeRawUnsafe(
            `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`
        );
    }
}

let counter = 0;

export async function createUser(name = 'Usuario de prueba')
{
    counter++;

    const user = await prisma.user.create({
        data: {
            name,
            email: `db-test-${Date.now()}-${counter}@example.com`,
            passwordHash: 'x',
            emailVerified: true,
        },
    });

    return {
        ...user,
        auth: {
            Authorization: `Bearer ${jwt.sign({ userId: user.id, tokenVersion: user.tokenVersion }, 'test-jwt-secret')}`,
        },
    };
}

export async function createCafe(name = 'Café de prueba')
{
    counter++;

    return prisma.cafe.create({
        data: {
            googlePlaceId: `ChIJdbtest${Date.now()}${counter}`,
            name,
            address: 'Calle 123',
            latitude: -34.6,
            longitude: -58.38,
        },
    });
}

let ipCounter = 0;

/** IP propia por pedido (198.18.0.0/15, reservada para pruebas). */
export function uniqueIp(): string
{
    ipCounter++;
    return `198.${18 + ((ipCounter >> 16) & 1)}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}
