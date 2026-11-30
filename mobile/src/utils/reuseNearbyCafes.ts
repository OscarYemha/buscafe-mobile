import { CafeIntent } from '../types/CafeIntent';
import { calculateDistanceMeters } from './distance';

/** A menos de esto, se considera el mismo lugar que la búsqueda ya cargada. */
export const SAME_PLACE_METERS = 50;

type Point = { latitude: number; longitude: number };

type ReusableCafe = { intents?: CafeIntent[] };

/*
 * Si se pueden reusar los cafés ya cargados (los de "Cerca de vos") en
 * lugar de volver a consultar a Google: mismo lugar y, si hay categoría,
 * que cada café diga para qué sirve. Devuelve la lista (filtrada por la
 * categoría) o null si hay que buscar.
 */
export function reuseNearbyCafes<T extends ReusableCafe>(
    loaded: { cafes: T[]; location: Point | null },
    target: Point,
    intent: CafeIntent | undefined
): T[] | null
{
    if (!loaded.location || loaded.cafes.length === 0)
    {
        return null;
    }

    const distance = calculateDistanceMeters(loaded.location, target);

    if (distance > SAME_PLACE_METERS)
    {
        return null;
    }

    if (!intent)
    {
        return loaded.cafes;
    }

    // Server viejo (sin intents): no se puede filtrar acá.
    if (loaded.cafes.some((cafe) => !Array.isArray(cafe.intents)))
    {
        return null;
    }

    return loaded.cafes.filter((cafe) => cafe.intents!.includes(intent));
}
