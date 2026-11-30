/** Radio completo de "Cerca de vos". En zonas muy densas el server busca menos. */
export const FULL_SEARCH_RADIUS_METERS = 1000;

const METERS_PER_DEGREE = 111_320;

/** Zoom del mapa como antes (0,02 ≈ 2 km de ancho) y el más cercano permitido. */
const MAX_DELTA = 0.02;
const MIN_DELTA = 0.006;

/*
 * Línea que aclara hasta dónde se buscó, solo si fue menos que el radio
 * completo. Redondea a 50 m: "a menos de 300 m".
 */
export function searchRadiusNotice(radiusMeters: number | null | undefined): string | null
{
    if (!radiusMeters || radiusMeters >= FULL_SEARCH_RADIUS_METERS)
    {
        return null;
    }

    const rounded = Math.max(50, Math.round(radiusMeters / 50) * 50);

    return `Hay muchos cafés por acá: mostrando los que están a menos de ${rounded} m.`;
}

/*
 * Zoom del mapa para que entre el radio buscado con un poco de margen: con
 * 1 km queda como siempre; en zonas densas se acerca.
 */
export function mapDeltaForRadius(radiusMeters: number | null | undefined): number
{
    // Radio completo (o sin dato): exactamente el zoom de siempre.
    if (!radiusMeters || radiusMeters >= FULL_SEARCH_RADIUS_METERS)
    {
        return MAX_DELTA;
    }

    const delta = (2.2 * radiusMeters) / METERS_PER_DEGREE;

    return Math.min(MAX_DELTA, Math.max(MIN_DELTA, delta));
}
