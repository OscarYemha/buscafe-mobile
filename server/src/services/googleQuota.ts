import prisma from '../lib/prisma.js';

/*
 * Tope diario de llamadas pagas a Google Places (búsqueda de cercanos, por
 * nombre y detalle). Cada búsqueda de cercanos cuesta USD 0,04 pasadas las
 * 1.000 gratis del mes (nov 2026): sin tope, un abuso o un error en la app
 * se come el crédito o genera una factura grande.
 *
 * Al pasar el tope, las búsquedas fallan con GoogleQuotaExceededError hasta
 * la medianoche de Argentina, y llega un mail (uno por día) a
 * MODERATION_EMAIL. El tope se cambia con GOOGLE_DAILY_CALL_LIMIT en Render.
 *
 * Las fotos y las sugerencias de zonas no cuentan: tienen cuotas gratis
 * mucho más altas y no pasan por acá.
 */
export const DEFAULT_DAILY_CALL_LIMIT = 300;

export const QUOTA_EXCEEDED_MESSAGE =
    'Por hoy se pausaron las búsquedas de cafeterías. Volvé a intentar mañana.';

export class GoogleQuotaExceededError extends Error
{
    constructor()
    {
        super(QUOTA_EXCEEDED_MESSAGE);
        this.name = 'GoogleQuotaExceededError';
    }
}

export function dailyCallLimit(): number
{
    const value = Number(process.env.GOOGLE_DAILY_CALL_LIMIT);

    return Number.isInteger(value) && value > 0 ? value : DEFAULT_DAILY_CALL_LIMIT;
}

/** El día de hoy en Argentina, como fecha (medianoche UTC) para la columna DATE. */
export function argentinaDay(now = new Date()): Date
{
    // en-CA da AAAA-MM-DD.
    const ymd = now.toLocaleDateString('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires',
    });

    return new Date(`${ymd}T00:00:00.000Z`);
}

async function notifyLimitReached(day: Date, limit: number, now: Date)
{
    // Condicional: aunque lleguen muchas búsquedas juntas, un solo mail.
    const { count } = await prisma.googleApiUsage.updateMany({
        where: { day, limitNotifiedAt: null },
        data: { limitNotifiedAt: now },
    });

    const to = process.env.MODERATION_EMAIL?.trim();

    if (count !== 1 || !to)
    {
        return;
    }

    // Import diferido: googlePlaces carga este módulo, y email.ts exige
    // RESEND_API_KEY al cargarse (rompería los tests y scripts que buscan
    // en Google sin configurar el mail).
    const { sendAdminNotice } = await import('./email.js');

    await sendAdminNotice(
        to,
        'BusCafé llegó al tope diario de Google',
        [
            `Hoy ya se hicieron ${limit} llamadas pagas a Google Places (el tope diario).`,
            'Las búsquedas de cafeterías quedan pausadas hasta la medianoche (hora de Argentina).',
            'Si es uso normal, subí GOOGLE_DAILY_CALL_LIMIT en Render. Si no, revisá los logs: puede ser un abuso o un error de la app.',
        ],
        []
    );
}

/**
 * Anota una llamada a Google antes de hacerla. Si ya se pasó el tope de
 * hoy, tira GoogleQuotaExceededError y la llamada no se hace.
 */
export async function reserveGoogleCall(now = new Date()): Promise<void>
{
    const limit = dailyCallLimit();
    const day = argentinaDay(now);
    let calls: number;

    try
    {
        // Una sola sentencia (INSERT ... ON CONFLICT): sin carreras entre
        // búsquedas simultáneas.
        const row = await prisma.googleApiUsage.upsert({
            where: { day },
            create: { day, calls: 1 },
            update: { calls: { increment: 1 } },
            select: { calls: true },
        });

        calls = row.calls;
    }
    catch (error)
    {
        // Si falla la base, la búsqueda sale igual: mejor eso que dejar la
        // app sin búsquedas por un problema del contador.
        console.error('No se pudo anotar la llamada a Google:', error);
        return;
    }

    if (calls <= limit)
    {
        return;
    }

    notifyLimitReached(day, limit, now).catch((error) =>
    {
        console.error('No se pudo avisar del tope diario de Google:', error);
    });

    throw new GoogleQuotaExceededError();
}
