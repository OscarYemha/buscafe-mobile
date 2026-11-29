import 'dotenv/config';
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

async function searchCafesByText(
    latitude: number,
    longitude: number,
    pageToken?: string
): Promise<GoogleTextSearchResponse> {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey) {
        throw new Error(
            'GOOGLE_PLACES_API_KEY no está definida'
        );
    }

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
                textQuery: 'cafeterías',
                pageSize: PAGE_SIZE,
                rankPreference: 'DISTANCE',
                locationBias: {
                    circle: {
                        center: {
                            latitude,
                            longitude,
                        },
                        radius:
                            SEARCH_RADIUS_KM *
                            METERS_PER_KM,
                    },
                },
                languageCode: 'es',
                regionCode: 'AR',
                ...(pageToken && {
                    pageToken,
                }),
            }),
        }
    );

    if (!response.ok) {
        const errorBody =
            await response.text();

        throw new Error(
            `Error de Google Text Search: ` +
            `${response.status} ${errorBody}`
        );
    }

    const data: GoogleTextSearchResponse =
        await response.json();

    return data;
}

export async function searchAllCafesByText(
    latitude: number,
    longitude: number
): Promise<GooglePlace[]> {
    const overrides = await loadPlaceOverrides();

    const places: GooglePlace[] = [];

    let pageToken: string | undefined;
    let pageCount = 0;

    do {
        pageCount++;
        const response =
            await searchCafesByText(
                latitude,
                longitude,
                pageToken
            );

        places.push(
            ...(response.places ?? [])
        );

        pageToken =
            response.nextPageToken;
    }
    while (
        pageToken &&
        pageCount < MAX_PAGES
    );

    const uniquePlaces =
        Array.from(
            new Map(
                places.map((place) => [
                    place.id,
                    place,
                ])
            ).values()
        );

    const nearbyPlaces =
        uniquePlaces.filter((place) => {
            if (
                !place.location ||
                !shouldShowPlace(place, overrides)
            ) {
                return false;
            }

            const distanceKm =
                calculateDistanceKm(
                    latitude,
                    longitude,
                    place.location.latitude,
                    place.location.longitude
                );

            return distanceKm <= SEARCH_RADIUS_KM;
        });

    return nearbyPlaces;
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

export async function searchCafesNearby(
    latitude: number,
    longitude: number
): Promise<GooglePlace[]> {
    const overrides = await loadPlaceOverrides();

    const offsetLatitude = 0.0045;

    const offsetLongitude =
        0.0045 /
        Math.cos(latitude * Math.PI / 180);

    const searchPoints: NearbySearchPoint[] = [
        {
            latitude,
            longitude,
        },
        {
            latitude: latitude + offsetLatitude,
            longitude,
        },
        {
            latitude: latitude - offsetLatitude,
            longitude,
        },
        {
            latitude,
            longitude: longitude + offsetLongitude,
        },
        {
            latitude,
            longitude: longitude - offsetLongitude,
        },
    ];

    const results = await Promise.all(
        searchPoints.map((point) =>
            searchNearbyAtPoint(
                point,
                600
            )
        )
    );

    const uniquePlaces = new Map<string, GooglePlace>();

    for (const places of results) {
        for (const place of places) {
            if (place.id) {
                uniquePlaces.set(
                    place.id,
                    place
                );
            }
        }
    }

    const nearbyPlaces =
        Array.from(uniquePlaces.values())
            .filter((place) => {
                if (!place.location) {
                    return false;
                }

                const distanceKm =
                    calculateDistanceKm(
                        latitude,
                        longitude,
                        place.location.latitude,
                        place.location.longitude
                    );

                return (
                    distanceKm <= SEARCH_RADIUS_KM
                );
            });

    return nearbyPlaces.filter((place) => shouldShowPlace(place, overrides));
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