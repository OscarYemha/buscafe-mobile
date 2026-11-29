import prisma from '../lib/prisma.js';

/*
 * Lugares que Oscar escondió (HIDE) o habilitó (ALLOW) a mano, a partir
 * de reportes y sugerencias de la comunidad (scripts/moderation.ts).
 *
 * Se consulta en cada búsqueda con un caché corto: cambia muy poco y así
 * no se va a la base en cada pedido. Un cambio del script tarda como mucho
 * CACHE_MS en notarse.
 */
export type PlaceOverrides = {
    hidden: Set<string>;
    allowed: Set<string>;
};

const CACHE_MS = 60 * 1000;

let cached: { value: PlaceOverrides; loadedAt: number } | null = null;

export async function loadPlaceOverrides(now = Date.now()): Promise<PlaceOverrides>
{
    if (cached && now - cached.loadedAt < CACHE_MS)
    {
        return cached.value;
    }

    try
    {
        const rows = await prisma.placeOverride.findMany({
            select: { googlePlaceId: true, action: true },
        });

        const value: PlaceOverrides = {
            hidden: new Set(rows.filter((row) => row.action === 'HIDE').map((row) => row.googlePlaceId)),
            allowed: new Set(rows.filter((row) => row.action === 'ALLOW').map((row) => row.googlePlaceId)),
        };

        cached = { value, loadedAt: now };

        return value;
    }
    catch (error)
    {
        // Si falla la base, la búsqueda sale igual (sin la lista) en lugar
        // de fallar entera. Se reintenta en el próximo pedido.
        console.error('No se pudo cargar la lista de lugares escondidos/habilitados:', error);
        return cached?.value ?? { hidden: new Set(), allowed: new Set() };
    }
}

/** Para los tests. */
export function clearPlaceOverridesCache()
{
    cached = null;
}
