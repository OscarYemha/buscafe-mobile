import prisma from '../lib/prisma.js';
import {
    sendAccountSuspendedEmail,
    sendModerationNotice,
} from './email.js';

/*
 * Moderación de perfiles.
 *
 * Un perfil acumula las denuncias de todas sus reseñas. Cuenta la cantidad
 * de PERSONAS distintas que denunciaron alguna, desde reportsCountedSince.
 * Al llegar a PROFILE_REPORTS_TO_SUSPEND:
 * - Primera vez: suspensión automática de 24 h (se cierra su sesión, no
 *   puede entrar) y el conteo arranca de cero.
 * - Si vuelve a llegar: no se da de baja sola. Se le avisa a quien modera
 *   (MODERATION_EMAIL), que la confirma con scripts/moderation.ts --ban-user.
 *
 * La baja definitiva es manual a propósito: unas pocas personas de acuerdo
 * no deberían poder echar a alguien para siempre.
 */
export const PROFILE_REPORTS_TO_SUSPEND = 5;
export const SUSPENSION_MS = 24 * 60 * 60 * 1000;

export const BANNED_MESSAGE =
    'Tu cuenta fue dada de baja por incumplir las normas de la comunidad.';

/** "29/11/2026, 15:30" en hora de Argentina. */
export function formatArgentinaDateTime(date: Date): string
{
    return date.toLocaleString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

export function suspendedMessage(until: Date): string
{
    return `Tu cuenta está suspendida hasta el ${formatArgentinaDateTime(until)} por incumplir las normas de la comunidad. Si vuelve a pasar, se dará de baja definitivamente.`;
}

type AccountState = {
    bannedAt: Date | null;
    suspendedUntil: Date | null;
};

/** Por qué no puede entrar, o null si puede. */
export function accountBlockMessage(user: AccountState, now = new Date()): string | null
{
    if (user.bannedAt)
    {
        return BANNED_MESSAGE;
    }

    if (user.suspendedUntil && user.suspendedUntil > now)
    {
        return suspendedMessage(user.suspendedUntil);
    }

    return null;
}

const moderationEmail = () => process.env.MODERATION_EMAIL?.trim() || null;

/** El mail no demora ni hace fallar la denuncia. */
function sendInBackground(description: string, send: () => Promise<void>)
{
    send().catch((error) =>
    {
        console.error(`No se pudo enviar ${description}:`, error);
    });
}

async function reportedReviewsSummary(userId: number, since: Date | null)
{
    const reviews = await prisma.review.findMany({
        where: { userId },
        include: {
            cafe: { select: { name: true } },
            reports: { select: { createdAt: true } },
        },
    });

    return reviews
        .map((review) => ({
            id: review.id,
            cafe: review.cafe?.name ?? '',
            comment: review.comment,
            hidden: review.hiddenAt !== null,
            reports: review.reports.filter(
                (report) => !since || report.createdAt >= since
            ).length,
        }))
        .filter((review) => review.reports > 0);
}

/**
 * Después de cada denuncia: revisa si el autor de la reseña llegó al límite
 * y aplica el paso que corresponde. Devuelve qué hizo (para los tests).
 */
export async function reviewProfileAfterReport(
    authorId: number | null,
    now = new Date()
): Promise<'none' | 'suspended' | 'ban-requested'>
{
    if (authorId === null)
    {
        return 'none';
    }

    const author = await prisma.user.findUnique({
        where: { id: authorId },
        select: {
            id: true,
            name: true,
            email: true,
            bannedAt: true,
            suspendedUntil: true,
            suspensionCount: true,
            reportsCountedSince: true,
            banReviewRequestedAt: true,
        },
    });

    // Dado de baja o suspendido ahora: no hay nada más que hacer.
    if (!author || accountBlockMessage(author, now) !== null)
    {
        return 'none';
    }

    const reporters = await prisma.reviewReport.findMany({
        where: {
            review: { userId: author.id },
            ...(author.reportsCountedSince
                ? { createdAt: { gte: author.reportsCountedSince } }
                : {}),
        },
        select: { reporterId: true },
        distinct: ['reporterId'],
    });

    if (reporters.length < PROFILE_REPORTS_TO_SUSPEND)
    {
        return 'none';
    }

    if (author.suspensionCount === 0)
    {
        const until = new Date(now.getTime() + SUSPENSION_MS);

        // Condicional: si dos denuncias llegan juntas, suspende una sola.
        const { count } = await prisma.user.updateMany({
            where: { id: author.id, suspensionCount: 0 },
            data: {
                suspendedUntil: until,
                suspensionCount: { increment: 1 },
                reportsCountedSince: now,
                // Cierra la sesión en todos sus teléfonos.
                tokenVersion: { increment: 1 },
            },
        });

        if (count !== 1)
        {
            return 'none';
        }

        const summary = await reportedReviewsSummary(author.id, author.reportsCountedSince);
        const untilText = formatArgentinaDateTime(until);

        sendInBackground('el aviso de suspensión al usuario', () =>
            sendAccountSuspendedEmail(author.email, author.name, untilText)
        );

        const to = moderationEmail();

        if (to)
        {
            sendInBackground('el aviso de suspensión a moderación', () =>
                sendModerationNotice(to, {
                    subject: `Usuario suspendido 24 h (#${author.id})`,
                    intro: `Se suspendió por 24 h a ${author.name} (#${author.id}): ${reporters.length} personas denunciaron sus reseñas. Puede volver a entrar el ${untilText}. Si vuelve a pasar, te voy a pedir que confirmes la baja.`,
                    reviews: summary,
                    commands: [
                        `npx tsx scripts/moderation.ts --unsuspend-user ${author.id}   (si fue un error)`,
                    ],
                })
            );
        }

        return 'suspended';
    }

    // Ya tuvo una suspensión: avisar (una vez) para que Oscar decida la baja.
    const { count } = await prisma.user.updateMany({
        where: { id: author.id, banReviewRequestedAt: null },
        data: { banReviewRequestedAt: now },
    });

    if (count !== 1)
    {
        return 'none';
    }

    const to = moderationEmail();

    if (to)
    {
        const summary = await reportedReviewsSummary(author.id, author.reportsCountedSince);

        sendInBackground('el pedido de baja a moderación', () =>
            sendModerationNotice(to, {
                subject: `Confirmá la baja de un usuario (#${author.id})`,
                intro: `${author.name} (#${author.id}) volvió a recibir denuncias de ${reporters.length} personas después de su suspensión. La baja definitiva no se aplica sola: revisá sus reseñas y decidí.`,
                reviews: summary,
                commands: [
                    `npx tsx scripts/moderation.ts --ban-user ${author.id}   (dar de baja)`,
                    `npx tsx scripts/moderation.ts --unsuspend-user ${author.id}   (descartar y empezar de cero)`,
                ],
            })
        );
    }
    else
    {
        console.warn(`El usuario ${author.id} necesita revisión de baja, pero falta MODERATION_EMAIL.`);
    }

    return 'ban-requested';
}
