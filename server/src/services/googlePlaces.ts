import 'dotenv/config';
import { reserveGoogleCall } from './googleQuota.js';
import {
    GooglePlace,
    GoogleTextSearchResponse,
} from '../types/googlePlaces.js';
import {
    calculateDistanceKm,
} from '../utils/distance.js';
import { loadPlaceOverrides, type PlaceOverrides } from './placeOverrides.js';


const GOOGLE_TEXT_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const GOOGLE_NEARBY_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchNearby';
const GOOGLE_PLACE_DETAILS_URL = 'https://places.googleapis.com/v1/places';

const SEARCH_RADIUS_KM = 1;
const METERS_PER_KM = 1000;
const PAGE_SIZE = 20;
const MAX_PAGES = 3;

const CAFE_TYPES = new Set([
    'coffee_shop',
    'cafe',
    'cafeteria',
]);

const EXCLUDED_PRIMARY_TYPES = new Set([
    'gas_station',
    'restaurant',
    'fast_food_restaurant',
    'pizza_restaurant',
    'hamburger_restaurant',
    'bar',
    'gastropub',
]);

const EXCLUDED_NAME_PATTERNS = [
    /\bestaci[oó]n\s+(de\s+)?servicio\b/i,
    /\bestaci[oó]n\s+gnc\b/i,
];

type GooglePlaceSearchPage = {
    places: GooglePlace[];
    nextPageToken: string | null;
};

export type CafeSearchResult = {
    places: GooglePlace[];
    nextPageToken: string | null;
    resolvedQuery: string;
};

/**
 * Si un lugar de Google se muestra en los listados: tiene que ser una
 * cafetería (isCafe), seguir abierto como negocio y tener al menos una
 * reseña en Google. Los lugares sin reseñas suelen ser cargas falsas o
 * comercios que no son cafeterías aunque estén marcados así.
 *
 * La lista de lugares escondidos/habilitados a mano (placeOverrides) manda
 * sobre todo lo demás, salvo que Google diga que cerró definitivamente.
 */
const NO_OVERRIDES: PlaceOverrides = { hidden: new Set(), allowed: new Set() };

export function shouldShowPlace(
    place: GooglePlace,
    overrides: PlaceOverrides = NO_OVERRIDES
): boolean {
    // Escondido a mano (reporte de la comunidad revisado por Oscar).
    if (overrides.hidden.has(place.id)) {
        return false;
    }

    if (place.businessStatus === 'CLOSED_PERMANENTLY') {
        return false;
    }

    // Habilitado a mano (sugerencia aprobada): saltea el resto del filtro.
    if (overrides.allowed.has(place.id)) {
        return true;
    }

    if (!place.userRatingCount || place.userRatingCount < 1) {
        return false;
    }

    return isCafe(place);
}

function isCafe(place: GooglePlace): boolean {
    const types = place.types ?? [];

    const hasCafeType =
        types.some(
            (type) => CAFE_TYPES.has(type)
        );

    if (!hasCafeType) {
        return false;
    }

    const primaryType =
        place.primaryType;

    if (primaryType === 'gas_station') {
        return false;
    }

    const primaryIsCafe =
        primaryType !== undefined &&
        CAFE_TYPES.has(primaryType);

    const hasCoffeeShopAndCafe =
        types.includes('coffee_shop') &&
        types.includes('cafe');

    if (
        primaryType &&
        EXCLUDED_PRIMARY_TYPES.has(primaryType) &&
        !primaryIsCafe &&
        !hasCoffeeShopAndCafe
    ) {
        return false;
    }

        const name =
            place.displayName?.text ?? '';

        if (
            EXCLUDED_NAME_PATTERNS.some(
                (pattern) => pattern.test(name)
            )
        ) {
            return false;
        }

        return true;
    }

interface NearbySearchPoint {
    latitude: number;
    longitude: number;
}

async function searchNearbyAtPoint(
    point: NearbySearchPoint,
    radiusMeters: number
): Promise<GooglePlace[]> {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey) {
        throw new Error(
            'GOOGLE_PLACES_API_KEY no está configurada'
        );
    }

    // Cuenta para el tope diario (tira si ya se pasó).
    await reserveGoogleCall();

    const response = await fetch(
        GOOGLE_NEARBY_SEARCH_URL,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': [
                    'places.id',
                    'places.displayName',
                    'places.formattedAddress',
                    'places.addressComponents',
                    'places.location',
                    'places.types',
                    'places.primaryType',
                    'places.primaryTypeDisplayName',
                    'places.googleMapsTypeLabel',
                    'places.rating',
                    'places.userRatingCount',
                    'places.businessStatus',
                    'places.priceLevel',
                    'places.allowsDogs',
                    'places.servesVegetarianFood',
                    'places.currentOpeningHours.openNow',
                ].join(','),
            },
            body: JSON.stringify({
                includedTypes: [
                    'coffee_shop',
                    'cafe',
                    'cafeteria',
                ],
                maxResultCount: 20,
                rankPreference: 'DISTANCE',
                locationRestriction: {
                    circle: {
                        center: point,
                        radius: radiusMeters,
                    },
                },
                languageCode: 'es',
                regionCode: 'AR',
            }),
        }
    );

    if (!response.ok) {
        const errorBody = await response.text();

        throw new Error(
            `Google Places Nearby Search falló: ${response.status} ${errorBody}`
        );
    }

    const data =
        (await response.json()) as GoogleTextSearchResponse;

    return data.places ?? [];
}

/** Google devuelve como máximo esta cantidad por llamada, sin "página siguiente". */
export const NEARBY_MAX_RESULTS = 20;

const METERS_PER_DEGREE_LATITUDE = 111_320;

/** Un punto a `meters` del centro, en la dirección `angleDegrees` (0 = este). */
function offsetPoint(
    center: NearbySearchPoint,
    meters: number,
    angleDegrees: number
): NearbySearchPoint
{
    const angle = angleDegrees * Math.PI / 180;
    const metersPerDegreeLongitude =
        METERS_PER_DEGREE_LATITUDE * Math.cos(center.latitude * Math.PI / 180);

    return {
        latitude: center.latitude + (meters * Math.sin(angle)) / METERS_PER_DEGREE_LATITUDE,
        longitude: center.longitude + (meters * Math.cos(angle)) / metersPerDegreeLongitude,
    };
}

/*
 * Los 6 círculos de radio R/2 alrededor del centro, a R·√3/2 de distancia.
 * Junto con un círculo de radio R/2 en el centro cubren el círculo de
 * radio R entero, sin huecos (la forma clásica de cubrir un círculo con 7).
 */
export function ringCircles(center: NearbySearchPoint, radiusMeters: number)
{
    const distance = radiusMeters * Math.sqrt(3) / 2;

    return [0, 60, 120, 180, 240, 300].map((angle) => ({
        center: offsetPoint(center, distance, angle),
        radius: radiusMeters / 2,
    }));
}

/*
 * Radio adaptativo: cuánto más alto, más grandes los círculos chicos y más
 * probable que alguno se llene (y deje huecos). 1,8 veces la distancia del
 * café número 20 deja los círculos chicos (radio/2 = 0,9 de esa distancia)
 * con un poco menos de 20 en una densidad pareja.
 */
export const DENSE_RADIUS_FACTOR = 1.8;

type SearchCircle = { center: NearbySearchPoint; radius: number };

const distanceMeters = (a: NearbySearchPoint, b: NearbySearchPoint) =>
    calculateDistanceKm(a.latitude, a.longitude, b.latitude, b.longitude) * 1000;

/** Distancia del centro del círculo al más lejano de lo que devolvió Google. */
function farthestResultMeters(circle: SearchCircle, places: GooglePlace[]): number
{
    return Math.max(0, ...places.map((place) =>
        place.location ? distanceMeters(circle.center, place.location) : 0
    ));
}

/*
 * Los círculos que faltan pedir para completar un círculo que se llenó
 * (Google devolvió 20 de un círculo con más). Como vienen ordenados por
 * distancia, lo que está a menos de `farthestMeters` del centro ya vino:
 * si eso cubre la mitad del radio, el círculo chico del centro no hace
 * falta. Se descartan los que quedan enteros fuera del área de búsqueda.
 */
function circlesToComplete(
    circle: SearchCircle,
    farthestMeters: number,
    searchArea: SearchCircle
): SearchCircle[]
{
    const centerCircle = { center: circle.center, radius: circle.radius / 2 };

    return [
        ...(farthestMeters >= circle.radius / 2 ? [] : [centerCircle]),
        ...ringCircles(circle.center, circle.radius),
    ].filter((sub) => distanceMeters(sub.center, searchArea.center) - sub.radius < searchArea.radius);
}

export type NearbySearchResult = {
    places: GooglePlace[];
    /** Hasta dónde están todos: SEARCH_RADIUS_KM o menos en zonas densas. */
    radiusMeters: number;
    /** Hay más cafés más lejos: se pueden pedir con `expanded`. */
    canExpand: boolean;
};

/*
 * Cafés cercanos, completos hasta un radio que se adapta a la densidad.
 *
 * Cada llamada a Google cuesta (USD 0,04 pasados los 1.000 gratis del mes,
 * nov 2026), así que por defecto se hace una sola:
 *
 * 1. Una llamada con el círculo de SEARCH_RADIUS_KM, ordenada por
 *    distancia. Si Google devuelve menos de NEARBY_MAX_RESULTS, están
 *    todos: listo, radio completo. Si devuelve el máximo, esos 20 son
 *    todos los que hay hasta la distancia del más lejano: ese es el radio,
 *    y canExpand avisa que hay más.
 *
 * Con `expanded` (la persona tocó "Buscar más lejos"), en zona densa sigue:
 *
 * 2. Cubrir el radio completo
 *    pediría decenas de llamadas (en el Obelisco, los 20 más cercanos están
 *    a menos de 200 m). Se achica el radio a DENSE_RADIUS_FACTOR veces la
 *    distancia del café número 20 (con SEARCH_RADIUS_KM de máximo) y se
 *    cubre con 7 círculos (ringCircles + el del centro), del tamaño justo
 *    para que casi nunca se llenen. El del centro casi siempre ya vino en
 *    la primera llamada.
 * 3. Si la densidad es despareja, algún círculo chico del lado denso se
 *    llena igual. Ese se completa una vez más de la misma forma (hasta 7
 *    llamadas más cada uno). Un solo nivel, para que el costo tenga techo:
 *    lo que se llene en ese nivel queda como está.
 *
 * Mejor completo hasta 300 m que con manchas hasta 1 km.
 */
export async function searchCafesNearby(
    latitude: number,
    longitude: number,
    { expanded = false }: { expanded?: boolean } = {}
): Promise<NearbySearchResult> {
    const overrides = await loadPlaceOverrides();
    const center = { latitude, longitude };
    const maxRadiusMeters = SEARCH_RADIUS_KM * 1000;
    let radiusMeters = maxRadiusMeters;

    const first = await searchNearbyAtPoint(center, maxRadiusMeters);
    const results = [first];
    const isDense = first.length >= NEARBY_MAX_RESULTS;

    if (isDense && !expanded)
    {
        radiusMeters = farthestResultMeters({ center, radius: maxRadiusMeters }, first) || maxRadiusMeters;
    }

    if (isDense && expanded)
    {
        const farthestMeters =
            farthestResultMeters({ center, radius: maxRadiusMeters }, first) || maxRadiusMeters;

        radiusMeters = Math.min(maxRadiusMeters, DENSE_RADIUS_FACTOR * farthestMeters);

        const searchArea = { center, radius: radiusMeters };
        const circles = circlesToComplete(searchArea, farthestMeters, searchArea);

        const circleResults = await Promise.all(
            circles.map((circle) => searchNearbyAtPoint(circle.center, circle.radius))
        );
        results.push(...circleResults);

        // Segundo y último nivel: completar los círculos chicos que se llenaron.
        const subCircles = circles.flatMap((circle, i) =>
        {
            const places = circleResults[i]!;
            return places.length >= NEARBY_MAX_RESULTS
                ? circlesToComplete(circle, farthestResultMeters(circle, places), searchArea)
                : [];
        });

        results.push(...await Promise.all(
            subCircles.map((circle) => searchNearbyAtPoint(circle.center, circle.radius))
        ));
    }

    const uniquePlaces = new Map<string, GooglePlace>();

    for (const places of results) {
        for (const place of places) {
            if (place.id) {
                uniquePlaces.set(place.id, place);
            }
        }
    }

    const places = Array.from(uniquePlaces.values()).filter((place) =>
        place.location !== undefined &&
        calculateDistanceKm(
            latitude,
            longitude,
            place.location.latitude,
            place.location.longitude
        ) * 1000 <= radiusMeters &&
        shouldShowPlace(place, overrides)
    );

    return {
        places,
        radiusMeters,
        canExpand: isDense && !expanded && radiusMeters < maxRadiusMeters,
    };
}

async function searchPlacesByQuery(
    query: string,
    pageToken?: string
): Promise<GooglePlaceSearchPage> {
    const apiKey =
        process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey)
    {
        throw new Error(
            'GOOGLE_PLACES_API_KEY no está definida'
        );
    }

    // Cuenta para el tope diario (tira si ya se pasó).
    await reserveGoogleCall();

    const response = await fetch(
        GOOGLE_TEXT_SEARCH_URL,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': [
                    'places.id',
                    'places.displayName',
                    'places.formattedAddress',
                    'places.addressComponents',
                    'places.location',
                    'places.types',
                    'places.primaryType',
                    'places.primaryTypeDisplayName',
                    'places.googleMapsTypeLabel',
                    'places.rating',
                    'places.userRatingCount',
                    'places.businessStatus',
                    'places.priceLevel',
                    'places.allowsDogs',
                    'places.servesVegetarianFood',
                    'places.currentOpeningHours.openNow',
                    'nextPageToken',
                ].join(','),
            },
            body: JSON.stringify({
                textQuery: query,
                pageSize: 20,
                languageCode: 'es',
                regionCode: 'AR',
                ...(pageToken && {
                    pageToken,
                }),
            }),
        }
    );

    if (!response.ok)
    {
        const errorBody =
            await response.text();

        throw new Error(
            `Error de Google Text Search: ` +
            `${response.status} ${errorBody}`
        );
    }

    const data: GoogleTextSearchResponse =
        await response.json();

    return {
        places: data.places ?? [],
        nextPageToken: data.nextPageToken ?? null,
    };
}

export async function searchCafes(
    query: string,
    pageToken?: string,
    resolvedQuery?: string
): Promise<CafeSearchResult> {
    const overrides = await loadPlaceOverrides();

    const normalizedQuery =
        query.trim();

    if (pageToken && resolvedQuery)
    {
        const page =
            await searchPlacesByQuery(
                resolvedQuery,
                pageToken
            );

        return {
            places: page.places.filter((place) =>
                place.location &&
                shouldShowPlace(place, overrides)
            ),
            nextPageToken:
                page.nextPageToken ?? null,
            resolvedQuery,
        };
    }

    const directPage =
        await searchPlacesByQuery(
            normalizedQuery
        );

    const directCafes =
        directPage.places.filter((place) =>
            place.location &&
            shouldShowPlace(place, overrides)
        );

    if (directCafes.length > 0)
    {
        return {
            places: directCafes,
            nextPageToken:
                directPage.nextPageToken ?? null,
            resolvedQuery: normalizedQuery,
        };
    }

    const areaQuery =
        `cafeterías en ${normalizedQuery}`;

    const areaPage =
        await searchPlacesByQuery(
            areaQuery
        );

    return {
        places: areaPage.places.filter((place) =>
            place.location &&
            shouldShowPlace(place, overrides)
        ),
        nextPageToken:
            areaPage.nextPageToken ?? null,
        resolvedQuery: areaQuery,
    };
}

export class GooglePlaceNotFoundError extends Error {
    constructor(googlePlaceId: string) {
        super(`Google Places no encontró el lugar ${googlePlaceId}`);
        this.name = 'GooglePlaceNotFoundError';
    }
}

export async function getPlaceDetails(
    googlePlaceId: string
): Promise<GooglePlace> {
    const apiKey =
        process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey) {
        throw new Error(
            'GOOGLE_PLACES_API_KEY no está definida'
        );
    }

    // Cuenta para el tope diario (tira si ya se pasó).
    await reserveGoogleCall();

    const response = await fetch(
        `${GOOGLE_PLACE_DETAILS_URL}/${encodeURIComponent(googlePlaceId)}` +
        `?languageCode=es&regionCode=AR`,
        {
            method: 'GET',
            headers: {
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': [
                    'id',
                    'displayName',
                    'formattedAddress',
                    'addressComponents',
                    'location',
                    'types',
                    'primaryType',
                    'primaryTypeDisplayName',
                    'googleMapsTypeLabel',
                    'rating',
                    'userRatingCount',
                    'priceLevel',
                    'allowsDogs',
                    'currentOpeningHours',
                    'regularOpeningHours',
                    'websiteUri',
                    'nationalPhoneNumber',
                    'googleMapsUri',

                    // Servicios y modalidades de atención
                    'delivery',
                    'takeout',
                    'dineIn',
                    'curbsidePickup',
                    'outdoorSeating',
                    'reservable',

                    // Comidas y bebidas
                    'servesBreakfast',
                    'servesBrunch',
                    'servesLunch',
                    'servesDinner',
                    'servesCoffee',
                    'servesDessert',
                    'servesVegetarianFood',

                    // Instalaciones y ambiente
                    'restroom',
                    'liveMusic',
                    'goodForChildren',
                    'menuForChildren',

                    // Accesibilidad
                    'accessibilityOptions',

                    // Estacionamiento
                    'parkingOptions',

                    // Medios de pago
                    'paymentOptions',

                    'photos',
                ].join(','),
            },
        }
    );

    if (!response.ok) {
        const errorBody =
            await response.text();

        /*
         * 404: el lugar no existe. 400 INVALID_ARGUMENT: el ID está mal
         * formado, salvo que mencione la API key (API_KEY_INVALID usa el
         * mismo status): eso es un problema de configuración. Cualquier
         * otro error (key, cuota, caída de Google) sigue siendo un Error
         * genérico.
         */
        if (
            response.status === 404 ||
            (
                response.status === 400 &&
                errorBody.includes('INVALID_ARGUMENT') &&
                !errorBody.includes('API_KEY')
            )
        ) {
            throw new GooglePlaceNotFoundError(googlePlaceId);
        }

        throw new Error(
            `Error de Google Place Details: ` +
            `${response.status} ${errorBody}`
        );
    }

    const place: GooglePlace =
        await response.json();

    return place;
}

export async function getPlacePhoto(
    photoName: string
): Promise<string> {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey) {
        throw new Error(
            'GOOGLE_PLACES_API_KEY no está definida'
        );
    }

    const response = await fetch(
        `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=1000&skipHttpRedirect=true`,
        {
            headers: {
                'X-Goog-Api-Key': apiKey,
            },
        }
    );

    if (!response.ok) {
        throw new Error(
            `Error al obtener fotografía: ${response.status}`
        );
    }

    const data = await response.json() as {
        name?: string;
        photoUri?: string;
    };

    if (!data.photoUri) {
        throw new Error(
            'Google Places no devolvió la URL de la fotografía'
        );
    }

    return data.photoUri;
}