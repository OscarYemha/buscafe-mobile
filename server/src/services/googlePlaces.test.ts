import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// googlePlaces importa la lista de lugares escondidos/habilitados, que usa
// Prisma: sin este mock pediría DATABASE_URL de server/.env (y fallaría en
// el CI).
vi.mock('../lib/prisma.js', async () => ({
    default: (await import('../test/fakePrisma.js')).fakePrisma,
}));
import {
    getPlaceDetails,
    GooglePlaceNotFoundError,
    DENSE_RADIUS_FACTOR,
    NEARBY_MAX_RESULTS,
    ringCircles,
    searchCafesNearby,
    shouldShowPlace,
} from './googlePlaces.js';
import { clearPlaceOverridesCache } from './placeOverrides.js';
import { calculateDistanceKm } from '../utils/distance.js';
import type { GooglePlace } from '../types/googlePlaces.js';

const googleError = (code: number, status: string, message: string, reason?: string) =>
    JSON.stringify({
        error: {
            code,
            message,
            status,
            ...(reason
                ? { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason }] }
                : {}),
        },
    });

const respond = (status: number, body: string) =>
    vi.fn().mockResolvedValue(new Response(body, { status }));

describe('getPlaceDetails: errores de Google', () =>
{
    beforeEach(() =>
    {
        process.env.GOOGLE_PLACES_API_KEY = 'test-key';
    });

    afterEach(() =>
    {
        vi.unstubAllGlobals();
    });

    it('API key inválida (400 INVALID_ARGUMENT + API_KEY_INVALID) es un error genérico', async () =>
    {
        vi.stubGlobal('fetch', respond(400, googleError(
            400,
            'INVALID_ARGUMENT',
            'API key not valid. Please pass a valid API key.',
            'API_KEY_INVALID'
        )));

        const error = await getPlaceDetails('ChIJ_ok').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(GooglePlaceNotFoundError);
    });

    it('ID mal formado (400 INVALID_ARGUMENT sin API_KEY) es "no encontrado"', async () =>
    {
        vi.stubGlobal('fetch', respond(400, googleError(
            400,
            'INVALID_ARGUMENT',
            'Not a valid Place ID: ChIJ_bad'
        )));

        await expect(getPlaceDetails('ChIJ_bad'))
            .rejects.toBeInstanceOf(GooglePlaceNotFoundError);
    });

    it('404 NOT_FOUND es "no encontrado"', async () =>
    {
        vi.stubGlobal('fetch', respond(404, googleError(404, 'NOT_FOUND', 'Place not found')));

        await expect(getPlaceDetails('ChIJ_missing'))
            .rejects.toBeInstanceOf(GooglePlaceNotFoundError);
    });

    it.each([
        [403, 'PERMISSION_DENIED', 'API_KEY_SERVICE_BLOCKED'],
        [429, 'RESOURCE_EXHAUSTED', undefined],
        [503, 'UNAVAILABLE', undefined],
    ])('%i %s es un error genérico', async (code, status, reason) =>
    {
        vi.stubGlobal('fetch', respond(code, googleError(code, status, 'fallo', reason)));

        const error = await getPlaceDetails('ChIJ_ok').catch((e: unknown) => e);

        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(GooglePlaceNotFoundError);
    });
});

describe('shouldShowPlace: qué lugares de Google se listan', () =>
{
    const cafe = (extra: Partial<GooglePlace> = {}): GooglePlace => ({
        id: 'x',
        displayName: { text: 'Café de la esquina' },
        types: ['cafe', 'food', 'point_of_interest'],
        primaryType: 'cafe',
        userRatingCount: 25,
        businessStatus: 'OPERATIONAL',
        ...extra,
    } as GooglePlace);

    it('muestra una cafetería abierta como negocio y con reseñas', () =>
    {
        expect(shouldShowPlace(cafe())).toBe(true);
        expect(shouldShowPlace(cafe({ userRatingCount: 1 }))).toBe(true);
    });

    it('oculta los lugares sin reseñas en Google (suelen ser cargas falsas)', () =>
    {
        expect(shouldShowPlace(cafe({ userRatingCount: 0 }))).toBe(false);
        expect(shouldShowPlace(cafe({ userRatingCount: undefined }))).toBe(false);
    });

    it('oculta los cerrados permanentemente, pero no los cerrados temporalmente', () =>
    {
        expect(shouldShowPlace(cafe({ businessStatus: 'CLOSED_PERMANENTLY' }))).toBe(false);
        expect(shouldShowPlace(cafe({ businessStatus: 'CLOSED_TEMPORARILY' }))).toBe(true);
        expect(shouldShowPlace(cafe({ businessStatus: undefined }))).toBe(true);
    });

    it('sigue ocultando lo que no es cafetería', () =>
    {
        expect(shouldShowPlace(cafe({ types: ['restaurant'], primaryType: 'restaurant' }))).toBe(false);
        expect(shouldShowPlace(cafe({ primaryType: 'gas_station' }))).toBe(false);
        expect(shouldShowPlace(cafe({ displayName: { text: 'Estación de servicio YPF' } }))).toBe(false);
    });
});

describe('shouldShowPlace con lugares escondidos o habilitados a mano', () =>
{
    const base = {
        id: 'ChIJ_lugar',
        displayName: { text: 'Lugar' },
        formattedAddress: 'Calle 1',
        location: { latitude: 0, longitude: 0 },
    } as GooglePlace;
    const overrides = (hidden: string[], allowed: string[]) => ({
        hidden: new Set(hidden),
        allowed: new Set(allowed),
    });

    it('un lugar escondido no se muestra aunque sea una cafetería válida', () =>
    {
        const cafe = { ...base, types: ['cafe'], primaryType: 'cafe', userRatingCount: 50 } as GooglePlace;

        expect(shouldShowPlace(cafe, overrides(['ChIJ_lugar'], []))).toBe(false);
    });

    it('un lugar habilitado se muestra aunque no tenga reseñas ni tipo de cafetería', () =>
    {
        const bakery = { ...base, types: ['bakery'], primaryType: 'bakery', userRatingCount: 0 } as GooglePlace;

        expect(shouldShowPlace(bakery)).toBe(false);
        expect(shouldShowPlace(bakery, overrides([], ['ChIJ_lugar']))).toBe(true);
    });

    it('habilitado pero cerrado definitivamente según Google: no se muestra', () =>
    {
        const closed = { ...base, businessStatus: 'CLOSED_PERMANENTLY' } as GooglePlace;

        expect(shouldShowPlace(closed, overrides([], ['ChIJ_lugar']))).toBe(false);
    });
});

describe('searchCafesNearby: búsqueda adaptativa', () =>
{
    const CENTER = { latitude: -34.6037, longitude: -58.3816 };

    /** Un café a `meters` del centro hacia el este (válido para shouldShowPlace). */
    const cafeAt = (id: string, metersEast: number): GooglePlace => ({
        id,
        displayName: { text: id },
        formattedAddress: 'Calle 1',
        location: {
            latitude: CENTER.latitude,
            longitude: CENTER.longitude + metersEast / (111_320 * Math.cos(CENTER.latitude * Math.PI / 180)),
        },
        types: ['cafe', 'food', 'point_of_interest'],
        primaryType: 'cafe',
        userRatingCount: 10,
        businessStatus: 'OPERATIONAL',
    } as GooglePlace);

    /** Responde a cada llamada con lo que devuelva `placesFor` según el radio pedido. */
    const mockGoogle = (placesFor: (radius: number, call: number) => GooglePlace[]) =>
    {
        let call = 0;
        const fetchMock = vi.fn(async (_url: string, init: { body: string }) =>
        {
            const body = JSON.parse(init.body);
            const places = placesFor(body.locationRestriction.circle.radius, call++);
            return new Response(JSON.stringify({ places }), { status: 200 });
        });
        vi.stubGlobal('fetch', fetchMock);
        return fetchMock;
    };

    beforeEach(() =>
    {
        process.env.GOOGLE_PLACES_API_KEY = 'test-key';
        clearPlaceOverridesCache();
    });

    afterEach(() =>
    {
        vi.unstubAllGlobals();
    });

    it('el centro y los 6 círculos de alrededor cubren todo el círculo de 1 km, sin huecos', () =>
    {
        const radius = 1000;
        const circles = [{ center: CENTER, radius: radius / 2 }, ...ringCircles(CENTER, radius)];
        const metersPerDegreeLongitude = 111_320 * Math.cos(CENTER.latitude * Math.PI / 180);

        // Recorre el círculo cada 20 m y verifica que cada punto quede en alguno.
        for (let x = -radius; x <= radius; x += 20)
        {
            for (let y = -radius; y <= radius; y += 20)
            {
                if (Math.hypot(x, y) > radius) continue;

                const point = {
                    latitude: CENTER.latitude + y / 111_320,
                    longitude: CENTER.longitude + x / metersPerDegreeLongitude,
                };
                const covered = circles.some((circle) =>
                    calculateDistanceKm(point.latitude, point.longitude, circle.center.latitude, circle.center.longitude) * 1000
                        <= circle.radius + 2
                );

                expect(covered, `punto sin cubrir a (${x}, ${y}) m`).toBe(true);
            }
        }
    });

    it('zona con pocos cafés: una sola llamada a Google', async () =>
    {
        const fetchMock = mockGoogle(() => [cafeAt('a', 100), cafeAt('b', 400), cafeAt('c', 900)]);

        const { places, radiusMeters, canExpand } = await searchCafesNearby(CENTER.latitude, CENTER.longitude);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(places.map((place) => place.id).sort()).toEqual(['a', 'b', 'c']);
        expect(radiusMeters).toBe(1000);
        // Ya está todo el kilómetro: no hay "Buscar más lejos".
        expect(canExpand).toBe(false);
    });

    it('zona densa, por defecto: una sola llamada, radio hasta el café 20 y avisa que hay más', async () =>
    {
        const fetchMock = mockGoogle(() =>
            Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => cafeAt(`p${i}`, 10 * (i + 1)))
        );

        const { places, radiusMeters, canExpand } = await searchCafesNearby(CENTER.latitude, CENTER.longitude);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(radiusMeters).toBeCloseTo(200, 0);
        expect(places).toHaveLength(NEARBY_MAX_RESULTS);
        expect(canExpand).toBe(true);
    });

    it('zona densa, expandida: achica el radio a 1,8 veces la distancia del café 20 y suma los 6 de alrededor', async () =>
    {
        // Los 20 más cercanos llegan hasta 200 m: radio 360 m, círculos chicos de 180 m.
        const fetchMock = mockGoogle((radius, call) =>
            radius === 1000
                ? Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => cafeAt(`p${i}`, 10 * (i + 1)))
                : [cafeAt(`extra${call}`, 300), cafeAt(`lejos${call}`, 600)]
        );

        const { places, radiusMeters } = await searchCafesNearby(CENTER.latitude, CENTER.longitude, { expanded: true });

        expect(radiusMeters).toBeCloseTo(DENSE_RADIUS_FACTOR * 200, 0);
        // El del centro ya vino en la primera (200 m >= 360/2): 1 + 6.
        expect(fetchMock).toHaveBeenCalledTimes(1 + 6);
        // Los círculos chicos tienen la mitad del radio nuevo.
        expect(fetchMock.mock.calls.slice(1).every(([, init]) =>
            Math.abs(JSON.parse(init.body).locationRestriction.circle.radius - radiusMeters / 2) < 1
        )).toBe(true);
        // Solo los que quedan dentro del radio nuevo (los de 600 m, no).
        expect(places.map((place) => place.id).some((id) => id.startsWith('lejos'))).toBe(false);
    });

    it('un círculo chico que se llena se completa una vez más, sin pedir lo que cae fuera del radio', async () =>
    {
        // Radio 360 m; el círculo chico del este (call 1, centro a 312 m) se
        // llena con 20 cafés en su propio centro.
        const R = DENSE_RADIUS_FACTOR * 200;
        const eastCenter = R * Math.sqrt(3) / 2;
        const fetchMock = mockGoogle((radius, call) =>
        {
            if (radius === 1000)
                return Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => cafeAt(`p${i}`, 10 * (i + 1)));
            if (call === 1)
                return Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => cafeAt(`este${i}`, eastCenter));
            return [];
        });

        const { places } = await searchCafesNearby(CENTER.latitude, CENTER.longitude, { expanded: true });

        const radii = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).locationRestriction.circle.radius);
        // 1 + 6 círculos chicos + 6 del segundo nivel (radio R/4): el del
        // centro del círculo lleno (los 20 estaban todos ahí) y 5 de sus 6
        // de alrededor; el que queda más al este cae entero fuera del radio.
        expect(fetchMock).toHaveBeenCalledTimes(1 + 6 + 6);
        expect(radii.slice(7).every((radius) => Math.abs(radius - R / 4) < 1)).toBe(true);
        expect(places.some((place) => place.id === 'este0')).toBe(true);
    });

    it('un solo nivel de subdivisión: lo que se llena en el segundo nivel queda como está', async () =>
    {
        // Todos los círculos se llenan siempre: 1 + 6 + 6 × (hasta 7), nunca un tercer nivel.
        const fetchMock = mockGoogle((_radius, call) =>
            Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => cafeAt(`c${call}-${i}`, 10 * (i + 1)))
        );

        await searchCafesNearby(CENTER.latitude, CENTER.longitude, { expanded: true });

        const radii = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).locationRestriction.circle.radius);
        expect(Math.min(...radii)).toBeGreaterThan((DENSE_RADIUS_FACTOR * 200) / 4 - 1);
        expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1 + 6 + 6 * 7);
    });

    it('densidad media, expandida: el radio se queda en 1 km (máximo)', async () =>
    {
        // Los 20 más cercanos llegan hasta 700 m: 1,8 × 700 > 1000.
        mockGoogle((radius) =>
            radius === 1000
                ? Array.from({ length: NEARBY_MAX_RESULTS }, (_, i) => cafeAt(`p${i}`, 35 * (i + 1)))
                : []
        );

        const { radiusMeters } = await searchCafesNearby(CENTER.latitude, CENTER.longitude, { expanded: true });

        expect(radiusMeters).toBe(1000);
    });

    it('descarta repetidos y los que quedan a más de 1 km', async () =>
    {
        mockGoogle(() => [cafeAt('cerca', 200), cafeAt('cerca', 200), cafeAt('lejos', 1500)]);

        const { places } = await searchCafesNearby(CENTER.latitude, CENTER.longitude);

        expect(places.map((place) => place.id)).toEqual(['cerca']);
    });
});
