/*
 * Revisión de reseñas denunciadas.
 *
 * Uso (desde server/):
 *   read -rs PROD_DATABASE_URL && export PROD_DATABASE_URL
 *   npx tsx scripts/moderation.ts                       # reseñas y usuarios denunciados
 *   npx tsx scripts/moderation.ts --restore 42          # vuelve a mostrar la reseña
 *   npx tsx scripts/moderation.ts --delete 42           # borra la reseña
 *   npx tsx scripts/moderation.ts --ban-user 7          # da de baja al usuario
 *   npx tsx scripts/moderation.ts --unsuspend-user 7    # levanta suspensión o baja
 *
 * --restore descarta las denuncias de esa reseña: si la vuelven a
 * denunciar, empieza de cero. --delete la borra para siempre (con sus
 * denuncias).
 *
 * Usuarios: la suspensión de 24 h es automática (services/userModeration.ts);
 * la baja la confirma quien modera con --ban-user, que además le avisa por
 * mail. --unsuspend-user es borrón y cuenta nueva: levanta la suspensión o
 * la baja, y la próxima vez vuelve a empezar por la suspensión de 24 h.
 *
 * Con la URL de la base local también funciona, para probar.
 */
import 'dotenv/config';
import pg from 'pg';
import { sendAccountBannedEmail } from '../src/services/email.js';

type ReportedReview = {
    id: number;
    rating: number;
    comment: string;
    createdAt: Date;
    hiddenAt: Date | null;
    cafe: string;
    author: string | null;
    reports: number;
    reasons: string[];
};

const REASON_LABELS: Record<string, string> = {
    OFFENSIVE: 'Lenguaje ofensivo',
    SPAM: 'Spam o publicidad',
    OFF_TOPIC: 'No habla de la cafetería',
    OTHER: 'Otro',
};

function fail(message: string): never
{
    console.error(`\n✖ ${message}\n`);
    process.exit(1);
}

const ACTIONS = {
    '--restore': 'restore',
    '--delete': 'delete',
    '--ban-user': 'ban-user',
    '--unsuspend-user': 'unsuspend-user',
} as const;

type Action = typeof ACTIONS[keyof typeof ACTIONS];

function parseArgs(argv: string[]): { action: 'list' } | { action: Action; id: number }
{
    const [flag, rawId, ...rest] = argv;

    if (!flag)
    {
        return { action: 'list' };
    }

    const action = ACTIONS[flag as keyof typeof ACTIONS];

    if (!action || rest.length > 0)
    {
        fail('Uso: moderation.ts [--restore <id> | --delete <id> | --ban-user <id> | --unsuspend-user <id>]');
    }

    const id = Number(rawId);

    if (!Number.isSafeInteger(id) || id <= 0)
    {
        fail(`"${rawId ?? ''}" no es un ID válido.`);
    }

    return { action, id };
}

function connectionUrl(): string
{
    const databaseUrl = process.env.PROD_DATABASE_URL?.trim();

    if (!databaseUrl)
    {
        fail('Falta PROD_DATABASE_URL (la URL de la base).');
    }

    // Nunca se imprime nada de la URL salvo el host: puede tener la contraseña.
    let parsed: URL;

    try
    {
        parsed = new URL(databaseUrl);
    }
    catch
    {
        fail('PROD_DATABASE_URL no es una URL válida (no se muestra su contenido).');
    }

    if (!/^postgres(ql)?:$/.test(parsed.protocol) || !parsed.hostname)
    {
        fail('PROD_DATABASE_URL tiene que empezar con postgresql:// e incluir el host.');
    }

    console.log(`Base: ${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}\n`);

    return databaseUrl;
}

const formatDate = (date: Date) =>
    date.toLocaleString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        dateStyle: 'short',
        timeStyle: 'short',
    });

type ReportedUser = {
    id: number;
    name: string;
    suspensionCount: number;
    suspendedUntil: Date | null;
    bannedAt: Date | null;
    banReviewRequestedAt: Date | null;
    reportersNow: number;
    reportersTotal: number;
    hiddenReviews: number;
};

async function listUsers(client: pg.Client)
{
    const { rows } = await client.query<ReportedUser>(`
        SELECT u.id, u.name, u."suspensionCount", u."suspendedUntil", u."bannedAt",
               u."banReviewRequestedAt",
               COUNT(DISTINCT rr."reporterId") FILTER (
                   WHERE u."reportsCountedSince" IS NULL OR rr."createdAt" >= u."reportsCountedSince"
               )::int AS "reportersNow",
               COUNT(DISTINCT rr."reporterId")::int AS "reportersTotal",
               COUNT(DISTINCT r.id) FILTER (WHERE r."hiddenAt" IS NOT NULL)::int AS "hiddenReviews"
        FROM "User" u
        LEFT JOIN "Review" r ON r."userId" = u.id
        LEFT JOIN "ReviewReport" rr ON rr."reviewId" = r.id
        GROUP BY u.id
        HAVING COUNT(rr.id) > 0 OR u."suspensionCount" > 0 OR u."bannedAt" IS NOT NULL
        ORDER BY u."banReviewRequestedAt" IS NULL AND u."bannedAt" IS NULL, "reportersNow" DESC
    `);

    if (rows.length === 0)
    {
        console.log('No hay usuarios denunciados.');
        return;
    }

    console.log(`Usuarios denunciados: ${rows.length}\n`);

    const now = new Date();

    for (const row of rows)
    {
        const state = row.bannedAt
            ? `DADO DE BAJA el ${formatDate(row.bannedAt)}`
            : row.banReviewRequestedAt
                ? '⚠ PEDIDO DE BAJA: reincidió después de la suspensión'
                : row.suspendedUntil && row.suspendedUntil > now
                    ? `SUSPENDIDO hasta ${formatDate(row.suspendedUntil)}`
                    : row.suspensionCount > 0
                        ? `activo (${row.suspensionCount} suspensión anterior)`
                        : 'activo';

        console.log(`#${row.id} ${row.name} · ${state}`);
        console.log(`  Personas que lo denunciaron: ${row.reportersNow} desde el último reinicio (${row.reportersTotal} en total) · reseñas ocultas: ${row.hiddenReviews}\n`);
    }

    console.log('Para resolver: --ban-user <id> (baja definitiva) o --unsuspend-user <id> (borrón y cuenta nueva).');
}

async function banUser(client: pg.Client, id: number)
{
    const { rows } = await client.query<{ name: string; email: string }>(
        `UPDATE "User"
         SET "bannedAt" = now(), "suspendedUntil" = NULL, "tokenVersion" = "tokenVersion" + 1
         WHERE id = $1 AND "bannedAt" IS NULL
         RETURNING name, email`,
        [id]
    );

    if (rows.length === 0)
    {
        fail(`No existe el usuario #${id} o ya estaba dado de baja.`);
    }

    const user = rows[0]!;

    console.log(`✔ ${user.name} (#${id}) dado de baja: se cerró su sesión y sus reseñas dejaron de mostrarse.`);

    try
    {
        await sendAccountBannedEmail(user.email, user.name);
        console.log('  Se le avisó por mail.');
    }
    catch (error)
    {
        console.warn(`  ⚠ No se pudo enviar el mail de aviso: ${error instanceof Error ? error.message : error}`);
    }
}

async function unsuspendUser(client: pg.Client, id: number)
{
    const { rows } = await client.query<{ name: string }>(
        `UPDATE "User"
         SET "suspendedUntil" = NULL, "bannedAt" = NULL, "banReviewRequestedAt" = NULL,
             "suspensionCount" = 0, "reportsCountedSince" = now()
         WHERE id = $1
         RETURNING name`,
        [id]
    );

    if (rows.length === 0)
    {
        fail(`No existe el usuario #${id}.`);
    }

    console.log(`✔ ${rows[0]!.name} (#${id}) habilitado: puede entrar, sus reseñas vuelven a verse y las denuncias cuentan desde cero.`);
}

async function list(client: pg.Client)
{
    const { rows } = await client.query<ReportedReview>(`
        SELECT r.id, r.rating, r.comment, r."createdAt", r."hiddenAt",
               c.name AS cafe, u.name AS author,
               COUNT(rr.id)::int AS reports,
               array_agg(DISTINCT rr.reason::text) AS reasons
        FROM "Review" r
        JOIN "Cafe" c ON c.id = r."cafeId"
        LEFT JOIN "User" u ON u.id = r."userId"
        JOIN "ReviewReport" rr ON rr."reviewId" = r.id
        GROUP BY r.id, c.name, u.name
        ORDER BY r."hiddenAt" IS NULL, MAX(rr."createdAt") DESC
    `);

    if (rows.length === 0)
    {
        console.log('No hay reseñas denunciadas. 🎉');
        return;
    }

    const hidden = rows.filter((row) => row.hiddenAt !== null).length;

    console.log(`Reseñas denunciadas: ${rows.length} (ocultas: ${hidden})\n`);

    for (const row of rows)
    {
        const state = row.hiddenAt ? `OCULTA desde ${formatDate(row.hiddenAt)}` : 'visible';
        const reasons = row.reasons.map((reason) => REASON_LABELS[reason] ?? reason).join(', ');

        console.log(`#${row.id} · ${state} · ${row.reports} denuncia(s): ${reasons}`);
        console.log(`  Café: ${row.cafe}`);
        console.log(`  Autor: ${row.author ?? 'Usuario eliminado'} · ${row.rating}/5 · ${formatDate(row.createdAt)}`);
        console.log(`  "${row.comment}"\n`);
    }

    console.log('Para resolver: --restore <id> (la vuelve a mostrar) o --delete <id> (la borra).');
}

async function restore(client: pg.Client, id: number)
{
    await client.query('BEGIN');

    try
    {
        const { rowCount } = await client.query(
            'UPDATE "Review" SET "hiddenAt" = NULL WHERE id = $1',
            [id]
        );

        if (rowCount === 0)
        {
            await client.query('ROLLBACK');
            fail(`No existe la reseña #${id}.`);
        }

        const { rowCount: reports } = await client.query(
            'DELETE FROM "ReviewReport" WHERE "reviewId" = $1',
            [id]
        );

        await client.query('COMMIT');

        console.log(`✔ Reseña #${id} visible de nuevo. Se descartaron ${reports} denuncia(s).`);
    }
    catch (error)
    {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    }
}

async function remove(client: pg.Client, id: number)
{
    const { rows } = await client.query<{ comment: string }>(
        'DELETE FROM "Review" WHERE id = $1 RETURNING comment',
        [id]
    );

    if (rows.length === 0)
    {
        fail(`No existe la reseña #${id}.`);
    }

    console.log(`✔ Reseña #${id} borrada: "${rows[0]!.comment}"`);
}

async function main()
{
    const args = parseArgs(process.argv.slice(2));
    const client = new pg.Client({ connectionString: connectionUrl() });

    await client.connect();

    try
    {
        if (args.action === 'list')
        {
            await list(client);
            console.log('\n────────────────────────────────────────\n');
            await listUsers(client);
        }
        else if (args.action === 'restore')
        {
            await restore(client, args.id);
        }
        else if (args.action === 'delete')
        {
            await remove(client, args.id);
        }
        else if (args.action === 'ban-user')
        {
            await banUser(client, args.id);
        }
        else
        {
            await unsuspendUser(client, args.id);
        }
    }
    finally
    {
        await client.end();
    }
}

main().catch((error) =>
{
    fail(error instanceof Error ? error.message : String(error));
});
