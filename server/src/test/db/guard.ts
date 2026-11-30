/*
 * Protección de los tests de base real: vacían las tablas antes de cada
 * test, así que solo pueden correr contra una base LOCAL cuyo nombre
 * tenga "test" (ej.: buscafe_test). Nunca la de desarrollo ni producción.
 *
 * La URL sale de TEST_DATABASE_URL (no de DATABASE_URL de server/.env, a
 * propósito) y se copia a DATABASE_URL antes de que se cargue Prisma.
 */
const raw = process.env.TEST_DATABASE_URL?.trim();

if (!raw)
{
    throw new Error(
        'Falta TEST_DATABASE_URL (ej.: postgresql://usuario:clave@localhost:5432/buscafe_test).'
    );
}

const url = new URL(raw);
const database = url.pathname.replace(/^\//, '');

if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname))
{
    throw new Error(`TEST_DATABASE_URL tiene que ser local (es ${url.hostname}). Estos tests vacían las tablas.`);
}

if (!/test/i.test(database))
{
    throw new Error(`La base de TEST_DATABASE_URL tiene que tener "test" en el nombre (es "${database}"). Estos tests vacían las tablas.`);
}

process.env.DATABASE_URL = raw;
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.VERIFICATION_CODE_SECRET = 'test-verification-code-secret';
