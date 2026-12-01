import { Response, Router } from 'express';
import {
    getPlaceDetails,
    getPlacePhoto,
    GooglePlaceNotFoundError,
    searchCafes,
    searchCafesNearby,
} from '../services/googlePlaces.js';
import { isValidGooglePlaceId } from '../services/cafes.js';
import { GoogleQuotaExceededError, QUOTA_EXCEEDED_MESSAGE } from '../services/googleQuota.js';
import { mapGooglePlaceToCafeSummary } from '../services/cafeMapper.js';
import { calculateDistanceKm } from '../utils/distance.js';
import { getCafeStats, getCafeStatsForMany, type CafeStats } from '../services/cafeStats.js';
import {
    filterCafesByRating,
    filterCafesByRecommendation,
    filterGlutenFreeCafes,
    filterPetFriendlyCafes,
    filterVeggieCafes,
    cafeIntents,
    foodOptionFlags,
} from '../services/cafeRanking.js';

const router = Router();

/*
 * Lo que dice la comunidad de un café, para las listas (cercanos y
 * búsqueda): puntaje, lo que usan los filtros por intención y las
 * etiquetas de comida.
 */
function communityStatsFor(
    cafe: { googlePlaceId: string; servesVegetarianFood: boolean | null; allowsDogs: boolean | null },
    stats: CafeStats
)
{
    const community = {
        buscafeRating: stats.rating,
        buscafeReviewsCount: stats.reviewsCount,

        coffeeRating: stats.coffeeRating,
        foodRating: stats.foodRating,

        goodForWorkPercentage: stats.goodForWorkPercentage,
        goodForStudyPercentage: stats.goodForStudyPercentage,
        goodForDatePercentage: stats.goodForDatePercentage,

        goodForWorkCount: stats.goodForWorkCount,
        goodForStudyCount: stats.goodForStudyCount,
        goodForDateCount: stats.goodForDateCount,

        goodForWorkResponsesCount: stats.goodForWorkResponsesCount,
        goodForStudyResponsesCount: stats.goodForStudyResponsesCount,
        goodForDateResponsesCount: stats.goodForDateResponsesCount,

        coffeeRatingsCount: stats.coffeeRatingsCount,
        foodRatingsCount: stats.foodRatingsCount,

        vegetarianOptions: stats.vegetarianOptions,
        veganOptions: stats.veganOptions,
        glutenFreeOptions: stats.glutenFreeOptions,

        ...foodOptionFlags({
            servesVegetarianFood: cafe.servesVegetarianFood,
            vegetarianOptions: stats.vegetarianOptions,
            veganOptions: stats.veganOptions,
            glutenFreeOptions: stats.glutenFreeOptions,
        }),
    };

    return {
        ...community,
        // Para qué sirve (mismas reglas que los filtros por intención): la
        // app filtra por categoría sin volver a buscar.
        intents: cafeIntents({ ...cafe, ...community, distanceKm: null }),
    };
}

/*
 * Tope diario de llamadas a Google alcanzado (services/googleQuota.ts):
 * 503 con un mensaje para mostrar tal cual. Devuelve true si respondió.
 */
function respondIfQuotaExceeded(error: unknown, res: Response): boolean
{
    if (!(error instanceof GoogleQuotaExceededError))
    {
        return false;
    }

    res.status(503).json({ error: QUOTA_EXCEEDED_MESSAGE, quotaExceeded: true });
    return true;
}

router.get('/nearby', async (req, res) => {
    try
    {
        const latitude = Number(req.query.latitude);
        const longitude = Number(req.query.longitude);

        const intent =
            typeof req.query.intent === 'string'
                ? req.query.intent
                : undefined;

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
        {
            return res.status(400).json({
                error: 'Latitud y longitud son obligatorias',
            });
        }

        if (
            latitude < -90 || latitude > 90 ||
            longitude < -180 || longitude > 180
        )
        {
            return res.status(400).json({
                error: 'Latitud o longitud fuera de rango',
            });
        }

        // "Buscar más lejos": la búsqueda completa, que en zonas densas
        // hace de 7 a 17 llamadas a Google (ver searchCafesNearby).
        const expanded = req.query.expanded === 'true';

        const { places: googlePlaces, radiusMeters, canExpand } =
            await searchCafesNearby(
                latitude,
                longitude,
                { expanded }
            );

        // Hasta dónde están todos y si hay más lejos. Van en encabezados para
        // no cambiar el cuerpo: la app vieja sigue andando.
        res.set('X-Search-Radius-Meters', String(Math.round(radiusMeters)));
        res.set('X-Search-Can-Expand', String(canExpand));

        const mappedCafes =
            googlePlaces
                .map(mapGooglePlaceToCafeSummary)
                .filter((cafe) => cafe !== null);

        // Una sola consulta a la base para todos los cafés.
        const statsByPlace = await getCafeStatsForMany(
            mappedCafes.map((cafe) => cafe.googlePlaceId)
        );

        const cafes = mappedCafes.map((cafe) => ({
                ...cafe,
                ...communityStatsFor(cafe, statsByPlace.get(cafe.googlePlaceId)!),

                distanceKm: calculateDistanceKm(
                    latitude,
                    longitude,
                    cafe.latitude,
                    cafe.longitude
                ),
            }));

        if (
            intent === 'work' ||
            intent === 'study' ||
            intent === 'date'
        )
        {
            const filteredCafes =
                filterCafesByRecommendation(
                    cafes,
                    intent
                );

            return res.json(filteredCafes);
        }

        if (
            intent === 'coffee' ||
            intent === 'food'
        )
        {
            const filteredCafes =
                filterCafesByRating(
                    cafes,
                    intent
                );

            return res.json(filteredCafes);
        }

        if (intent === 'pet-friendly')
        {
            const filteredCafes =
                filterPetFriendlyCafes(cafes);

            return res.json(filteredCafes);
        }

        if (intent === 'veggie')
        {
            return res.json(filterVeggieCafes(cafes));
        }

        if (intent === 'gluten-free')
        {
            return res.json(filterGlutenFreeCafes(cafes));
        }

        cafes.sort((a, b) => {
            if (a.distanceKm === null)
            {
                return 1;
            }

            if (b.distanceKm === null)
            {
                return -1;
            }

            return a.distanceKm - b.distanceKm;
        });

        return res.json(cafes);
    }
    catch (error)
    {
        if (respondIfQuotaExceeded(error, res)) return;

        console.error(error);

        return res.status(500).json({
            error: 'No se pudieron obtener las cafeterías cercanas',
        });
    }
});

router.get('/search', async (req, res) => {
    try
    {
        const query =
            typeof req.query.query === 'string'
                ? req.query.query.trim()
                : '';

        const pageToken =
            typeof req.query.pageToken === 'string'
                ? req.query.pageToken.trim()
                : undefined;

        const resolvedQuery =
            typeof req.query.resolvedQuery === 'string'
                ? req.query.resolvedQuery.trim()
                : undefined;

        const hasLatitude = 
            req.query.latitude !== undefined;

        const hasLongitude =
            req.query.longitude !== undefined;

        const latitude = 
            hasLatitude
                ? Number(req.query.latitude)
                : null;

        const longitude =
            hasLongitude
                ? Number(req.query.longitude)
                : null;

        if (query.length < 3)
        {
            return res.status(400).json({
                error: 'La búsqueda debe tener al menos 3 caracteres',
            });
        }

        if (
            (pageToken && !resolvedQuery) ||
            (!pageToken && resolvedQuery)
        )
        {
            return res.status(400).json({
                error:
                    'pageToken y resolvedQuery deben enviarse juntos',
            });
        }

        if (hasLatitude !== hasLongitude)
        {
            return res.status(400).json({
                error: 'Latitud y longitud deben enviarse juntas',
            });
        }

        if (
            hasLatitude &&
            (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude)
            )
        )
        {
            return res.status(400).json({
                error: 'Latitud o longitud inválidas',
            });
        }

        const searchResult =
            await searchCafes(
                query,
                pageToken,
                resolvedQuery
            );

        const foundCafes = searchResult.places
            .map(mapGooglePlaceToCafeSummary)
            .filter((cafe) => cafe !== null);

        // Una sola consulta a la base para todos los cafés.
        const statsByPlace = await getCafeStatsForMany(
            foundCafes.map((cafe) => cafe.googlePlaceId)
        );

        const cafes = foundCafes.map((cafe) => ({
                    ...cafe,
                    ...communityStatsFor(cafe, statsByPlace.get(cafe.googlePlaceId)!),

                    distanceKm:
                        latitude !== null &&
                        longitude !== null
                            ? calculateDistanceKm(
                                latitude,
                                longitude,
                                cafe.latitude,
                                cafe.longitude
                            )
                            : null,
                }));

        return res.json({
            cafes,
            nextPageToken:
                searchResult.nextPageToken,
            resolvedQuery:
                searchResult.resolvedQuery,
        });
    }
    catch (error)
    {
        if (respondIfQuotaExceeded(error, res)) return;

        console.error(error);

        return res.status(500).json({
            error: 'No se pudieron buscar cafeterías',
        });
    }
});

router.get('/place/:googlePlaceId/photo/:index', async (req, res) => {
    try {
        const { googlePlaceId, index } = req.params;

        if (
            !isValidGooglePlaceId(googlePlaceId) ||
            typeof index !== 'string' ||
            !/^[0-4]$/.test(index)
        ) {
            return res.status(400).json({
                error: 'Parámetros de fotografía inválidos',
            });
        }

        const googlePlace = await getPlaceDetails(googlePlaceId);
        const photos = (googlePlace.photos ?? []).slice(0, 5);
        const photo = photos[Number(index)];

        if (!photo) {
            return res.status(404).json({
                error: 'Fotografía no disponible',
            });
        }

        const photoUrl = await getPlacePhoto(photo.name);

        return res.json({
            url: photoUrl,
            authorAttributions: photo.authorAttributions ?? [],
        });
    }
    catch (error) {
        if (error instanceof GooglePlaceNotFoundError)
        {
            return res.status(404).json({
                error: 'Fotografía no disponible',
            });
        }

        if (respondIfQuotaExceeded(error, res)) return;

        console.error('ERROR OBTENIENDO FOTOGRAFÍA:', error);

        return res.status(502).json({
            error: 'No se pudo obtener la fotografía',
        });
    }
});

router.get('/place/:googlePlaceId', async (req, res) => {
    try
    {
        const googlePlaceId = req.params.googlePlaceId;

        // Validar el formato antes de consultar (y pagar) a Google.
        if (!isValidGooglePlaceId(googlePlaceId))
        {
            return res.status(400).json({
                error: 'El ID de Google Places es inválido',
            });
        }

        const googlePlace = await getPlaceDetails(googlePlaceId);

        const cafe = mapGooglePlaceToCafeSummary(googlePlace);

        if (!cafe)
        {
            return res.status(404).json({
                error: 'No se pudo obtener la cafetería',
            });
        }

        const stats = await getCafeStats(googlePlaceId);

        const photoReferences = (googlePlace.photos ?? []).slice(0, 5);

        const photos = await Promise.all(
            photoReferences.map(async (photo) => {
                try {
                    const url = await getPlacePhoto(photo.name);

                    return {
                        name: photo.name,
                        url,
                        widthPx: photo.widthPx ?? null,
                        heightPx: photo.heightPx ?? null,
                        authorAttributions:
                            photo.authorAttributions ?? [],
                    };
                }
                catch (error) {
                    console.error(
                        'ERROR OBTENIENDO URL DE FOTOGRAFÍA:',
                        error
                    );

                    return null;
                }
            })
        );

        return res.json({
            ...cafe,

            buscafeRating:
                stats.rating,

            buscafeReviewsCount:
                stats.reviewsCount,

            buscafeReviews:
                stats.reviews,

            coffeeRating:
                stats.coffeeRating,

            foodRating:
                stats.foodRating,

            serviceRating:
                stats.serviceRating,

            comfortRating:
                stats.comfortRating,

            quietRating:
                stats.quietRating,

            goodForWorkPercentage:
                stats.goodForWorkPercentage,

            goodForStudyPercentage:
                stats.goodForStudyPercentage,

            goodForDatePercentage:
                stats.goodForDatePercentage,

            goodForWorkCount:
                stats.goodForWorkCount,

            goodForStudyCount:
                stats.goodForStudyCount,

            goodForDateCount:
                stats.goodForDateCount,

            // Cuántas personas votaron cada valoración específica.
            coffeeRatingsCount: stats.coffeeRatingsCount,
            foodRatingsCount: stats.foodRatingsCount,
            serviceRatingsCount: stats.serviceRatingsCount,
            comfortRatingsCount: stats.comfortRatingsCount,
            quietRatingsCount: stats.quietRatingsCount,

            // Wi-Fi y enchufes: Google no los da, salen de las reseñas.
            wifi: stats.wifi,
            powerOutlets: stats.powerOutlets,
            vegetarianOptions: stats.vegetarianOptions,
            veganOptions: stats.veganOptions,
            glutenFreeOptions: stats.glutenFreeOptions,

            currentOpeningHours:
                googlePlace.currentOpeningHours
                    ?.weekdayDescriptions ?? [],

            regularOpeningHours:
                googlePlace.regularOpeningHours
                    ?.weekdayDescriptions ?? [],

            website:
                googlePlace.websiteUri ?? null,

            phone:
                googlePlace.nationalPhoneNumber ?? null,

            googleMapsUrl:
                googlePlace.googleMapsUri ?? null,

            // Servicios y modalidades de atención
            delivery: googlePlace.delivery ?? null,
            takeout: googlePlace.takeout ?? null,
            dineIn: googlePlace.dineIn ?? null,
            curbsidePickup: googlePlace.curbsidePickup ?? null,
            outdoorSeating: googlePlace.outdoorSeating ?? null,
            reservable: googlePlace.reservable ?? null,

            // Comidas y bebidas
            servesBreakfast: googlePlace.servesBreakfast ?? null,
            servesBrunch: googlePlace.servesBrunch ?? null,
            servesLunch: googlePlace.servesLunch ?? null,
            servesDinner: googlePlace.servesDinner ?? null,
            servesCoffee: googlePlace.servesCoffee ?? null,
            servesDessert: googlePlace.servesDessert ?? null,
            servesVegetarianFood: googlePlace.servesVegetarianFood ?? null,

            // Instalaciones y ambiente
            restroom: googlePlace.restroom ?? null,
            liveMusic: googlePlace.liveMusic ?? null,
            goodForChildren: googlePlace.goodForChildren ?? null,
            menuForChildren: googlePlace.menuForChildren ?? null,

            // Accesibilidad
            accessibilityOptions:
                googlePlace.accessibilityOptions ?? null,

            // Estacionamiento
            parkingOptions:
                googlePlace.parkingOptions ?? null,

            // Medios de pago
            paymentOptions:
                googlePlace.paymentOptions ?? null,

            photos: photos.filter(
                (photo) => photo !== null
            ),
        });
    }
    catch (error)
    {
        if (error instanceof GooglePlaceNotFoundError)
        {
            return res.status(404).json({
                error: 'No se pudo obtener la cafetería',
            });
        }

        if (respondIfQuotaExceeded(error, res)) return;

        console.error(error);

        return res.status(500).json({
            error: 'No se pudo obtener el detalle de la cafetería',
        });
    }
});

export default router;
