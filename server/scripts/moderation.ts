/*
 * Revisión de reseñas denunciadas.
 *
 * Uso (desde server/):
 *   read -rs PROD_DATABASE_URL && export PROD_DATABASE_URL
 *   npx tsx scripts/moderation.ts                 # lista las denunciadas
 *   npx tsx scripts/moderation.ts --restore 42    # la vuelve a mostrar
 *   npx tsx scripts/moderation.ts --delete 42     # la borra
 *
 * --restore descarta las denuncias de esa reseña: si la vuelven a
 * denunciar, empieza de cero. --delete la borra para siempre (con sus
 * denuncias).
 *
 * Con la URL de la base local también funciona, para probar.
 */
import pg from 'pg';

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

function parseArgs(argv: string[])
{
    const [flag, rawId, ...rest] = argv;

    if (!flag)
    {
        return { action: 'list' as const };
    }

    if ((flag !== '--restore' && flag !== '--delete') || rest.length > 0)
    {
        fail('Uso: moderation.ts [--restore <id> | --delete <id>]');
    }

    const id = Number(rawId);

    if (!Number.isSafeInteger(id) || id <= 0)
    {
        fail(`"${rawId ?? ''}" no es un ID de reseña válido.`);
    }

    return { action: flag === '--restore' ? 'restore' as const : 'delete' as const, id };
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
        }
        else if (args.action === 'restore')
        {
            await restore(client, args.id);
        }
        else
        {
            await remove(client, args.id);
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
