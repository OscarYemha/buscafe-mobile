/** "29/11/2026, 15:30" en hora de Argentina (para mensajes al usuario). */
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
