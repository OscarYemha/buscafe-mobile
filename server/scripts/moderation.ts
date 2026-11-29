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
 * Cafeterías (reportes y sugerencias de la comunidad):
 *   npx tsx scripts/moderation.ts --find-place "Café X, Palermo"   # busca en Google y da el ID
 *   npx tsx scripts/moderation.ts --hide-cafe <idGoogle>           # lo esconde (cierra sus reportes)
 *   npx tsx scripts/moderation.ts --unhide-cafe <idGoogle>         # lo vuelve a mostrar
 *   npx tsx scripts/moderation.ts --allow-cafe <idGoogle> [--suggestion 3]   # lo habilita
 *   npx tsx scripts/moderation.ts --dismiss-cafe-report 12         # descarta un reporte
 *   npx tsx scripts/moderation.ts --dismiss-suggestion 3           # descarta una sugerencia
 *
 * --find-place usa GOOGLE_PLACES_API_KEY de server/.env (una consulta a Google).
 * Esconder/habilitar tarda hasta un minuto en notarse (caché del server).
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

type Args =
    | { action: 'list' }
    | {
        action: 'restore' | 'delete' | 'ban-user' | 'unsuspend-user' | 'dismiss-cafe-report' | 'dismiss-suggestion';
        id: number;
    }
    | { action: 'hide-cafe' | 'unhide-cafe'; placeId: string }
    | { action: 'allow-cafe'; placeId: string; suggestionId: number | null }
    | { action: 'find-place'; query: string };

const NUMERIC_ACTIONS = {
    '--restore': 'restore',
    '--delete': 'delete',
    '--ban-user': 'ban-user',
    '--unsuspend-user': 'unsuspend-user',
    '--dismiss-cafe-report': 'dismiss-cafe-report',
    '--dismiss-suggestion': 'dismiss-suggestion',
} as const;

const USAGE = 'Uso: mirá los comandos al principio de scripts/moderation.ts';

const GOOGLE_PLACE_ID_REGEX = /^[A-Za-z0-9_-]{10,300}$/;

function parseId(raw: string | undefined): number
{
    const id = Number(raw);

    if (!Number.isSafeInteger(id) || id <= 0)
    {
        fail(`"${raw ?? ''}" no es un ID válido.`);
    }

    return id;
}

function parsePlaceId(raw: string | undefined): string
{
    if (!raw || !GOOGLE_PLACE_ID_REGEX.test(raw))
    {
        fail(`"${raw ?? ''}" no parece un ID de lugar de Google (usá --find-place para buscarlo).`);
    }

    return raw;
}

function parseArgs(argv: string[]): Args
{
    const [flag, value, ...rest] = argv;

    if (!flag)
    {
        return { action: 'list' };
    }

    const numeric = NUMERIC_ACTIONS[flag as keyof typeof NUMERIC_ACTIONS];

    if (numeric)
    {
        if (rest.length > 0) fail(USAGE);
        return { action: numeric, id: parseId(value) };
    }

    switch (flag)
    {
        case '--hide-cafe':
        case '--unhide-cafe':
            if (rest.length > 0) fail(USAGE);
            return { action: flag === '--hide-cafe' ? 'hide-cafe' : 'unhide-cafe', placeId: parsePlaceId(value) };

        case '--allow-cafe':
        {
            const placeId = parsePlaceId(value);

            if (rest.length === 0)
            {
                return { action: 'allow-cafe', placeId, suggestionId: null };
            }

            if (rest[0] !== '--suggestion' || rest.length !== 2) fail(USAGE);

            return { action: 'allow-cafe', placeId, suggestionId: parseId(rest[1]) };
        }

        case '--find-place':
            if (!value?.trim() || rest.length > 0) fail('Uso: --find-place "nombre, dirección" (entre comillas)');
            return { action: 'find-place', query: value.trim() };

        default:
            fail(USAGE);
    }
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

const CAFE_REPORT_LABELS: Record<string, string> = {
    CLOSED: 'Cerró definitivamente',
    NOT_A_CAFE: 'No es una cafetería',
    WRONG_INFO: 'Ubicación o datos mal',
    OTHER: 'Otro',
};

async function listCafeReports(client: pg.Client)
{
    const { rows } = await client.query<{
        id: number; googlePlaceId: string; cafeName: string; reason: string; comment: string | null; createdAt: Date;
    }>(`
        SELECT id, "googlePlaceId", "cafeName", reason::text AS reason, comment, "createdAt"
        FROM "CafeReport"
        WHERE "resolvedAt" IS NULL
        ORDER BY "googlePlaceId", "createdAt"
    `);

    if (rows.length === 0)
    {
        console.log('No hay reportes de cafeterías abiertos.');
        return;
    }

    const byPlace = new Map<string, typeof rows>();

    for (const row of rows)
    {
        byPlace.set(row.googlePlaceId, [...(byPlace.get(row.googlePlaceId) ?? []), row]);
    }

    console.log(`Cafeterías reportadas: ${byPlace.size} (${rows.length} reporte(s) abiertos)\n`);

    for (const [placeId, reports] of byPlace)
    {
        console.log(`${reports[0]!.cafeName} · ${reports.length} reporte(s) · ${placeId}`);

        for (const report of reports)
        {
            console.log(`  #${report.id} ${CAFE_REPORT_LABELS[report.reason] ?? report.reason} · ${formatDate(report.createdAt)}${report.comment ? ` · "${report.comment}"` : ''}`);
        }

        console.log('');
    }

    console.log('Para resolver: --hide-cafe <idGoogle> (esconderlo) o --dismiss-cafe-report <id> (descartar).');
}

async function listSuggestions(client: pg.Client)
{
    const { rows } = await client.query<{
        id: number; name: string; address: string; comment: string | null; createdAt: Date;
    }>(`
        SELECT id, name, address, comment, "createdAt"
        FROM "CafeSuggestion"
        WHERE "resolvedAt" IS NULL
        ORDER BY "createdAt"
    `);

    if (rows.length === 0)
    {
        console.log('No hay sugerencias de cafeterías abiertas.');
        return;
    }

    console.log(`Sugerencias de cafeterías: ${rows.length}\n`);

    for (const row of rows)
    {
        console.log(`#${row.id} ${row.name} · ${row.address} · ${formatDate(row.createdAt)}`);

        if (row.comment)
        {
            console.log(`  "${row.comment}"`);
        }

        console.log(`  Buscarla: --find-place "${row.name}, ${row.address}"\n`);
    }

    console.log('Para resolver: --allow-cafe <idGoogle> --suggestion <id> o --dismiss-suggestion <id>.');
}

async function hideCafe(client: pg.Client, placeId: string)
{
    await client.query('BEGIN');

    try
    {
        await client.query(
            `INSERT INTO "PlaceOverride" ("googlePlaceId", action, note)
             VALUES ($1, 'HIDE', 'Escondido por reportes')
             ON CONFLICT ("googlePlaceId") DO UPDATE SET action = 'HIDE', note = EXCLUDED.note`,
            [placeId]
        );

        const { rowCount } = await client.query(
            `UPDATE "CafeReport" SET "resolvedAt" = now(), resolution = 'Escondido'
             WHERE "googlePlaceId" = $1 AND "resolvedAt" IS NULL`,
            [placeId]
        );

        await client.query('COMMIT');

        console.log(`✔ ${placeId} escondido de las búsquedas y el mapa (en hasta un minuto). Se cerraron ${rowCount} reporte(s).`);
    }
    catch (error)
    {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    }
}

async function unhideCafe(client: pg.Client, placeId: string)
{
    const { rowCount } = await client.query(
        `DELETE FROM "PlaceOverride" WHERE "googlePlaceId" = $1 AND action = 'HIDE'`,
        [placeId]
    );

    if (rowCount === 0)
    {
        fail(`${placeId} no estaba escondido.`);
    }

    console.log(`✔ ${placeId} vuelve a mostrarse (en hasta un minuto).`);
}

async function allowCafe(client: pg.Client, placeId: string, suggestionId: number | null)
{
    await client.query('BEGIN');

    try
    {
        await client.query(
            `INSERT INTO "PlaceOverride" ("googlePlaceId", action, note)
             VALUES ($1, 'ALLOW', $2)
             ON CONFLICT ("googlePlaceId") DO UPDATE SET action = 'ALLOW', note = EXCLUDED.note`,
            [placeId, suggestionId ? `Sugerencia #${suggestionId}` : 'Habilitado a mano']
        );

        if (suggestionId)
        {
            const { rowCount } = await client.query(
                `UPDATE "CafeSuggestion" SET "resolvedAt" = now(), resolution = 'Habilitada', "googlePlaceId" = $2
                 WHERE id = $1`,
                [suggestionId, placeId]
            );

            if (rowCount === 0)
            {
                await client.query('ROLLBACK');
                fail(`No existe la sugerencia #${suggestionId}. No se habilitó nada.`);
            }
        }

        await client.query('COMMIT');

        console.log(`✔ ${placeId} habilitado: aparece en las búsquedas aunque el filtro de Google lo dejara afuera (en hasta un minuto).`);
        console.log('  Ojo: en "Cerca de vos" aparece solo si Google lo devuelve al buscar cafeterías; por nombre, siempre.');
    }
    catch (error)
    {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    }
}

async function resolveRow(client: pg.Client, table: 'CafeReport' | 'CafeSuggestion', id: number, resolution: string)
{
    const { rowCount } = await client.query(
        `UPDATE "${table}" SET "resolvedAt" = now(), resolution = $2 WHERE id = $1 AND "resolvedAt" IS NULL`,
        [id, resolution]
    );

    if (rowCount === 0)
    {
        fail(`No existe el ${table === 'CafeReport' ? 'reporte' : 'la sugerencia'} #${id} o ya estaba resuelto.`);
    }

    console.log(`✔ ${table === 'CafeReport' ? 'Reporte' : 'Sugerencia'} #${id}: ${resolution.toLowerCase()}.`);
}

type FoundPlace = {
    id: string;
    displayName?: { text: string };
    formattedAddress?: string;
    types?: string[];
    primaryType?: string;
    userRatingCount?: number;
    businessStatus?: string;
};

/** Busca en Google sin el filtro de la app, para encontrar el ID de un lugar. */
async function findPlace(query: string)
{
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey)
    {
        fail('Falta GOOGLE_PLACES_API_KEY en server/.env.');
    }

    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.types,places.primaryType,places.userRatingCount,places.businessStatus',
        },
        body: JSON.stringify({ textQuery: query, pageSize: 5, languageCode: 'es' }),
    });

    if (!response.ok)
    {
        fail(`Google respondió ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }

    const { places = [] } = (await response.json()) as { places?: FoundPlace[] };

    if (places.length === 0)
    {
        console.log('Google no encontró nada. Si el lugar existe, se puede agregar en Google Maps ("Agregar un lugar faltante").');
        return;
    }

    const { shouldShowPlace } = await import('../src/services/googlePlaces.js');

    for (const place of places)
    {
        const shown = shouldShowPlace(place as Parameters<typeof shouldShowPlace>[0]);

        console.log(`${place.displayName?.text ?? '(sin nombre)'} · ${place.formattedAddress ?? ''}`);
        console.log(`  ID: ${place.id}`);
        console.log(`  Tipo: ${place.primaryType ?? '-'} · reseñas en Google: ${place.userRatingCount ?? 0}${place.businessStatus === 'CLOSED_PERMANENTLY' ? ' · CERRADO' : ''}`);
        console.log(`  ¿Lo muestra hoy la app? ${shown ? 'sí' : 'no (el filtro lo deja afuera)'}\n`);
    }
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

    // No toca la base: solo consulta a Google.
    if (args.action === 'find-place')
    {
        await findPlace(args.query);
        return;
    }

    const client = new pg.Client({ connectionString: connectionUrl() });

    await client.connect();

    try
    {
        if (args.action === 'list')
        {
            const separator = '\n────────────────────────────────────────\n';
            await list(client);
            console.log(separator);
            await listUsers(client);
            console.log(separator);
            await listCafeReports(client);
            console.log(separator);
            await listSuggestions(client);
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
        else if (args.action === 'unsuspend-user')
        {
            await unsuspendUser(client, args.id);
        }
        else if (args.action === 'hide-cafe')
        {
            await hideCafe(client, args.placeId);
        }
        else if (args.action === 'unhide-cafe')
        {
            await unhideCafe(client, args.placeId);
        }
        else if (args.action === 'allow-cafe')
        {
            await allowCafe(client, args.placeId, args.suggestionId);
        }
        else if (args.action === 'dismiss-cafe-report')
        {
            await resolveRow(client, 'CafeReport', args.id, 'Descartado');
        }
        else if (args.action === 'dismiss-suggestion')
        {
            await resolveRow(client, 'CafeSuggestion', args.id, 'Descartada');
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
