import { Resend } from 'resend';

const resendApiKey =
    process.env.RESEND_API_KEY;

if (!resendApiKey)
{
    throw new Error(
        'RESEND_API_KEY no está configurado'
    );
}

const resend =
    new Resend(resendApiKey);

const BUSCAFE_LOGO_URL =
    'https://olhkkfjitcdldotxlahi.supabase.co/storage/v1/object/public/public-assets/buscafe-splash-transparent.png?v=2';

function createEmailTemplate(
    title: string,
    description: string,
    code: string,
    footer?: string
): string
{
    return `
        <!DOCTYPE html>
        <html lang="es">
            <body
                style="
                    margin: 0;
                    padding: 0;
                    background-color: #F8F1E7;
                    font-family: Arial, Helvetica, sans-serif;
                    color: #4A2416;
                "
            >
                <table
                    width="100%"
                    cellpadding="0"
                    cellspacing="0"
                    border="0"
                    style="
                        background-color: #F8F1E7;
                        padding: 20px 16px;
                    "
                >
                    <tr>
                        <td align="center">
                            <table
                                width="100%"
                                cellpadding="0"
                                cellspacing="0"
                                border="0"
                                style="
                                    max-width: 520px;
                                    background-color: #FFFFFF;
                                    border-radius: 18px;
                                    border: 1px solid #E8D9C7;
                                    padding: 24px 28px;
                                "
                            >
                                <tr>
                                    <td
                                        align="center"
                                        style="
                                            padding: 32px 28px;
                                        "
                                    >
                                        <img
                                            src="${BUSCAFE_LOGO_URL}"
                                            alt="BusCafé"
                                            width="230"
                                            style="
                                                display: block;
                                                width: 220px;
                                                max-width: 100%;
                                                height: auto;
                                                margin: 0 auto 18px auto;
                                            "
                                        />

                                        <h1
                                            style="
                                                margin: 0 0 16px 0;
                                                font-size: 24px;
                                                color: #4A2416;
                                            "
                                        >
                                            ${title}
                                        </h1>

                                        <p
                                            style="
                                                margin: 0 0 24px 0;
                                                font-size: 16px;
                                                line-height: 24px;
                                                color: #7A6254;
                                            "
                                        >
                                            ${description}
                                        </p>

                                        <div
                                            style="
                                                display: inline-block;
                                                padding: 16px 24px;
                                                background-color: #F3E4C8;
                                                border-radius: 14px;
                                                font-size: 30px;
                                                font-weight: bold;
                                                letter-spacing: 6px;
                                                color: #6B3A22;
                                            "
                                        >
                                            ${code}
                                        </div>

                                        <p
                                            style="
                                                margin: 18px 0 0 0;
                                                font-size: 14px;
                                                line-height: 21px;
                                                color: #7A6254;
                                            "
                                        >
                                            Este código vence en
                                            <strong>15 minutos</strong>.
                                        </p>

                                        ${
                                            footer
                                                ? `
                                                    <p
                                                        style="
                                                            margin: 18px 0 0 0;
                                                            font-size: 13px;
                                                            line-height: 20px;
                                                            color: #9A8578;
                                                        "
                                                    >
                                                        ${footer}
                                                    </p>
                                                `
                                                : ''
                                        }
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                </table>
            </body>
        </html>
    `;
}

export const sendVerificationEmail =
    async (
        email: string,
        code: string
    ) => {
        const { error } =
            await resend.emails.send({
                from: 'BusCafé <onboarding@resend.dev>',
                to: email,
                subject:
                    'Verificá tu email en BusCafé',
                html: createEmailTemplate(
                    'Verificá tu email',
                    'Usá este código para completar la creación de tu cuenta en BusCafé.',
                    code
                ),
            });

        if (error)
        {
            throw new Error(
                `No se pudo enviar el email: ${error.message}`
            );
        }
    };

export const sendEmailChangeVerification =
    async (
        email: string,
        code: string
    ) => {
        const { error } =
            await resend.emails.send({
                from: 'BusCafé <onboarding@resend.dev>',
                to: email,
                subject:
                    'Confirmá tu nuevo email en BusCafé',
                html: createEmailTemplate(
                    'Confirmá tu nuevo email',
                    'Recibimos una solicitud para usar este email en tu cuenta de BusCafé.',
                    code,
                    'Si no solicitaste este cambio, podés ignorar este mensaje.'
                ),
            });

        if (error)
        {
            throw new Error(
                `No se pudo enviar el email: ${error.message}`
            );
        }
    };

export const sendPasswordResetEmail =
    async (
        email: string,
        code: string
    ) => {
        const { error } =
            await resend.emails.send({
                from: 'BusCafé <onboarding@resend.dev>',
                to: email,
                subject:
                    'Restablecé tu contraseña de BusCafé',
                html: createEmailTemplate(
                    'Restablecé tu contraseña',
                    'Recibimos una solicitud para restablecer la contraseña de tu cuenta de BusCafé.',
                    code,
                    'Si no solicitaste este cambio, podés ignorar este mensaje.'
                ),
            });

        if (error)
        {
            throw new Error(
                `No se pudo enviar el email: ${error.message}`
            );
        }
    };
const escapeHtml = (text: string) =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

export type HiddenReviewNotice = {
    reviewId: number;
    cafeName: string;
    authorName: string | null;
    rating: number;
    comment: string;
    reasons: string[];
    /** Cuántas reseñas ocultas tiene el autor (contando esta). */
    authorHiddenReviews: number;
};

/*
 * Aviso a quien modera (MODERATION_EMAIL) cuando una reseña se oculta por
 * denuncias. Mail simple, sin plantilla: es solo para Oscar. El comentario
 * es texto de usuarios, por eso se escapa.
 */
export const sendReviewHiddenEmail =
    async (to: string, notice: HiddenReviewNotice) => {
        const reasons = notice.reasons.map(escapeHtml).join(', ');

        const { error } =
            await resend.emails.send({
                from: 'BusCafé <onboarding@resend.dev>',
                to,
                subject: `Reseña oculta por denuncias (#${notice.reviewId})`,
                html: `
                    <p>Se ocultó una reseña por denuncias de la comunidad.</p>
                    <p>
                        <b>Café:</b> ${escapeHtml(notice.cafeName)}<br>
                        <b>Autor:</b> ${escapeHtml(notice.authorName ?? 'Usuario eliminado')}<br>
                        <b>Puntaje:</b> ${notice.rating}/5<br>
                        <b>Motivos:</b> ${reasons}<br>
                        <b>Reseñas ocultas de este usuario:</b> ${notice.authorHiddenReviews}
                    </p>
                    <blockquote style="border-left: 3px solid #E8D9C7; margin: 0; padding-left: 12px;">
                        ${escapeHtml(notice.comment)}
                    </blockquote>
                    <p>
                        Para revisarla, desde server/:<br>
                        <code>npx tsx scripts/moderation.ts</code><br>
                        <code>npx tsx scripts/moderation.ts --restore ${notice.reviewId}</code> o
                        <code>--delete ${notice.reviewId}</code>
                    </p>
                `,
            });

        if (error)
        {
            throw new Error(
                `No se pudo enviar el email: ${error.message}`
            );
        }
    };

/** Mail simple para el usuario: título y párrafos, sin código. */
function createNoticeTemplate(title: string, paragraphs: string[]): string
{
    const body = paragraphs
        .map((text) => `<p style="margin: 0 0 14px; font-size: 15px; line-height: 22px; color: #5C4536;">${escapeHtml(text)}</p>`)
        .join('');

    return `
        <!DOCTYPE html>
        <html lang="es">
            <body style="margin: 0; padding: 20px 16px; background-color: #F8F1E7; font-family: Arial, Helvetica, sans-serif;">
                <div style="max-width: 520px; margin: 0 auto; background-color: #FFFFFF; border-radius: 18px; border: 1px solid #E8D9C7; padding: 24px 28px;">
                    <h1 style="margin: 0 0 16px; font-size: 20px; color: #4A2416;">${escapeHtml(title)}</h1>
                    ${body}
                </div>
            </body>
        </html>
    `;
}

async function sendOrThrow(message: Parameters<typeof resend.emails.send>[0])
{
    const { error } = await resend.emails.send(message);

    if (error)
    {
        throw new Error(`No se pudo enviar el email: ${error.message}`);
    }
}

export const sendAccountSuspendedEmail =
    async (email: string, name: string, untilText: string) =>
        sendOrThrow({
            from: 'BusCafé <onboarding@resend.dev>',
            to: email,
            subject: 'Tu cuenta de BusCafé está suspendida por 24 horas',
            html: createNoticeTemplate('Tu cuenta está suspendida', [
                `Hola, ${name}.`,
                'Varias personas de la comunidad denunciaron tus reseñas por incumplir las normas de BusCafé, así que suspendimos tu cuenta por 24 horas.',
                `Vas a poder volver a entrar el ${untilText} (hora de Argentina).`,
                'Si vuelve a pasar, tu cuenta se dará de baja definitivamente.',
            ]),
        });

export const sendAccountBannedEmail =
    async (email: string, name: string) =>
        sendOrThrow({
            from: 'BusCafé <onboarding@resend.dev>',
            to: email,
            subject: 'Tu cuenta de BusCafé fue dada de baja',
            html: createNoticeTemplate('Tu cuenta fue dada de baja', [
                `Hola, ${name}.`,
                'Después de una suspensión anterior, tus reseñas volvieron a recibir denuncias de la comunidad por incumplir las normas de BusCafé.',
                'Por eso dimos de baja tu cuenta de forma definitiva: ya no vas a poder entrar y tus reseñas dejaron de mostrarse.',
            ]),
        });

export type ModerationNotice = {
    subject: string;
    intro: string;
    reviews: { id: number; cafe: string; comment: string; hidden: boolean; reports: number }[];
    commands: string[];
};

/** Aviso a quien modera sobre un perfil: resumen de sus reseñas denunciadas. */
export const sendModerationNotice =
    async (to: string, notice: ModerationNotice) =>
    {
        const reviews = notice.reviews
            .map((review) => `
                <li style="margin-bottom: 10px;">
                    <b>#${review.id}</b> · ${escapeHtml(review.cafe)} · ${review.reports} denuncia(s)${review.hidden ? ' · OCULTA' : ''}<br>
                    <i>${escapeHtml(review.comment)}</i>
                </li>`)
            .join('');

        const commands = notice.commands
            .map((command) => `<code>${escapeHtml(command)}</code>`)
            .join('<br>');

        await sendOrThrow({
            from: 'BusCafé <onboarding@resend.dev>',
            to,
            subject: notice.subject,
            html: `
                <p>${escapeHtml(notice.intro)}</p>
                <p><b>Reseñas denunciadas:</b></p>
                <ul>${reviews || '<li>(ninguna)</li>'}</ul>
                <p>Desde server/:<br>${commands}</p>
            `,
        });
    };

/** Aviso simple a quien modera: líneas de texto y comandos para resolver. */
export const sendAdminNotice =
    async (to: string, subject: string, lines: string[], commands: string[]) =>
        sendOrThrow({
            from: 'BusCafé <onboarding@resend.dev>',
            to,
            subject,
            html: `
                ${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}
                <p>Desde server/:<br>${commands.map((command) => `<code>${escapeHtml(command)}</code>`).join('<br>')}</p>
            `,
        });
