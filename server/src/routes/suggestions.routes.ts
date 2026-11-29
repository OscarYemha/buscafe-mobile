import { Router } from 'express';
import prisma from '../lib/prisma.js';
import { Prisma } from '../generated/prisma/client.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { createResourceRateLimiters } from '../middleware/rateLimit.js';
import { isValidGooglePlaceId } from '../services/cafes.js';
import { sendAdminNotice } from '../services/email.js';
import { PROFANITY_MESSAGE, rejectsProfanity } from '../services/profanityFilter.js';

/*
 * Reportes y sugerencias de cafeterías. Nada tiene efecto hasta que Oscar
 * lo revisa con scripts/moderation.ts (esconder o habilitar el lugar).
 *
 * cafeReportRouter se monta en /cafes (POST /cafes/place/:id/report) y
 * suggestionsRouter en /suggestions.
 */
export const cafeReportRouter = Router();
export const suggestionsRouter = Router();

const limits = createResourceRateLimiters();

const CAFE_REPORT_REASONS = ['CLOSED', 'NOT_A_CAFE', 'WRONG_INFO', 'OTHER'] as const;
type CafeReportReasonValue = typeof CAFE_REPORT_REASONS[number];

const CAFE_REPORT_LABELS: Record<CafeReportReasonValue, string> = {
    CLOSED: 'Cerró definitivamente',
    NOT_A_CAFE: 'No es una cafetería',
    WRONG_INFO: 'La ubicación o los datos están mal',
    OTHER: 'Otro',
};

const MAX_COMMENT = 500;

/** Texto opcional: undefined/null/"" → null; si no es texto o es muy largo → false. */
function optionalText(value: unknown, max: number): string | null | false
{
    if (value === undefined || value === null)
    {
        return null;
    }

    if (typeof value !== 'string')
    {
        return false;
    }

    const trimmed = value.trim();

    if (trimmed.length > max)
    {
        return false;
    }

    return trimmed === '' ? null : trimmed;
}

function requiredText(value: unknown, max: number): string | false
{
    const text = optionalText(value, max);
    return text ? text : false;
}

function notifyModeration(subject: string, lines: string[], commands: string[])
{
    const to = process.env.MODERATION_EMAIL?.trim();

    if (!to)
    {
        console.warn(`${subject}, pero falta MODERATION_EMAIL para avisar.`);
        return;
    }

    // El mail no demora ni hace fallar la respuesta.
    sendAdminNotice(to, subject, lines, commands).catch((error) =>
    {
        console.error(`No se pudo enviar "${subject}":`, error);
    });
}

cafeReportRouter.post(
    '/place/:googlePlaceId/report',
    requireAuth,
    limits.cafeReportsByUser,
    async (req: AuthenticatedRequest, res) =>
    {
        try
        {
            const userId = req.userId;

            if (!userId)
            {
                return res.status(401).json({ error: 'Autenticación requerida' });
            }

            const googlePlaceId = String(req.params.googlePlaceId ?? '').trim();
            const reason = req.body?.reason;
            const comment = optionalText(req.body?.comment, MAX_COMMENT);
            const clientCafeName = optionalText(req.body?.cafeName, 150);

            if (
                !isValidGooglePlaceId(googlePlaceId) ||
                !(CAFE_REPORT_REASONS as readonly string[]).includes(reason) ||
                comment === false ||
                clientCafeName === false
            )
            {
                return res.status(400).json({ error: 'Datos del reporte inválidos' });
            }

            if (comment && rejectsProfanity(comment, 'reporte de cafetería'))
            {
                return res.status(400).json({ error: PROFANITY_MESSAGE });
            }

            // Si el café está en la base, su nombre real; si no, el que manda
            // la app (solo se usa para mostrarlo en la revisión).
            const knownCafe = await prisma.cafe.findUnique({ where: { googlePlaceId } });
            const cafeName = knownCafe?.name ?? clientCafeName ?? googlePlaceId;

            let report;

            try
            {
                report = await prisma.cafeReport.create({
                    data: {
                        googlePlaceId,
                        cafeName,
                        reason: reason as CafeReportReasonValue,
                        comment,
                        reporterId: userId,
                    },
                });
            }
            catch (error)
            {
                // Ya lo había reportado: el resultado es el mismo.
                if (
                    error instanceof Prisma.PrismaClientKnownRequestError &&
                    error.code === 'P2002'
                )
                {
                    return res.status(200).json({ reported: true });
                }

                throw error;
            }

            const openReports = await prisma.cafeReport.count({
                where: { googlePlaceId, resolvedAt: null },
            });

            notifyModeration(
                `Reporte de cafetería: ${cafeName}`,
                [
                    `Motivo: ${CAFE_REPORT_LABELS[reason as CafeReportReasonValue]}`,
                    `Comentario: ${comment ?? '(sin comentario)'}`,
                    `Reportes abiertos de este lugar: ${openReports}`,
                    `Lugar en Google: ${googlePlaceId}`,
                ],
                [
                    `npx tsx scripts/moderation.ts --hide-cafe ${googlePlaceId}   (esconderlo)`,
                    `npx tsx scripts/moderation.ts --dismiss-cafe-report ${report.id}   (descartar)`,
                ]
            );

            return res.status(201).json({ reported: true });
        }
        catch (error)
        {
            console.error('Error al reportar la cafetería:', error);

            return res.status(500).json({ error: 'No se pudo enviar el reporte' });
        }
    }
);

suggestionsRouter.post(
    '/',
    requireAuth,
    limits.suggestionsByUser,
    async (req: AuthenticatedRequest, res) =>
    {
        try
        {
            const userId = req.userId;

            if (!userId)
            {
                return res.status(401).json({ error: 'Autenticación requerida' });
            }

            const name = requiredText(req.body?.name, 100);
            const address = requiredText(req.body?.address, 200);
            const comment = optionalText(req.body?.comment, MAX_COMMENT);

            if (name === false || address === false || comment === false)
            {
                return res.status(400).json({
                    error: 'Completá el nombre y la dirección o el barrio de la cafetería.',
                });
            }

            const text = [name, address, comment ?? ''].join(' ');

            if (rejectsProfanity(text, 'sugerencia de cafetería'))
            {
                return res.status(400).json({ error: PROFANITY_MESSAGE });
            }

            const suggestion = await prisma.cafeSuggestion.create({
                data: { name, address, comment, userId },
            });

            notifyModeration(
                `Sugerencia de cafetería: ${name}`,
                [
                    `Nombre: ${name}`,
                    `Dirección o barrio: ${address}`,
                    `Comentario: ${comment ?? '(sin comentario)'}`,
                ],
                [
                    `npx tsx scripts/moderation.ts --find-place "${name}, ${address}"   (buscarlo en Google)`,
                    `npx tsx scripts/moderation.ts --allow-cafe <id de Google> --suggestion ${suggestion.id}   (habilitarlo)`,
                    `npx tsx scripts/moderation.ts --dismiss-suggestion ${suggestion.id}   (descartar)`,
                ]
            );

            return res.status(201).json({ suggested: true });
        }
        catch (error)
        {
            console.error('Error al guardar la sugerencia:', error);

            return res.status(500).json({ error: 'No se pudo enviar la sugerencia' });
        }
    }
);
