import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { GooglePlace } from '../types/googlePlaces.js';

const google = vi.hoisted(() =>
{
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.VERIFICATION_CODE_SECRET = 'test-verification-code-secret';

    return {
        searchCafesNearby: vi.fn(),
        searchCafes: vi.fn(),
        getPlaceDetails: vi.fn(),
        getPlacePhoto: vi.fn(),
    };
});

const stats = vi.hoisted(() =>
{
    const getCafeStats = vi.fn();

    return {
        getCafeStats,
        // Las listas piden todas juntas: se apoya en el mock de getCafeStats.
        getCafeStatsForMany: async (ids: string[]) =>
            new Map(await Promise.all(ids.map(async (id) => [id, await getCafeStats(id)] as const))),
    };
});

vi.mock('dotenv/config', () => ({}));
vi.mock('../lib/prisma.js', async () => ({
    default: (await import('./fakePrisma.js')).fakePrisma,
}));
vi.mock('../lib/supabase.js', () => ({ supabase: {} }));
vi.mock('../services/email.js', () => ({
    sendVerificationEmail: vi.fn(),
    sendEmailChangeVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
}));
vi.mock('../services/googlePlaces.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../services/googlePlaces.js')>()),
    ...google,
    // Los tests devuelven una lista de lugares; si no dicen otra cosa, se
    // buscó en el radio completo.
    searchCafesNearby: async (...args: unknown[]) =>
    {
        const result = await google.searchCafesNearby(...args);
        return Array.isArray(result) ? { places: result, radiusMeters: 1000, canExpand: false } : result;
    },
}));
vi.mock('../services/cafeStats.js', () => stats);

import app from '../app.js';
import { GooglePlaceNotFoundError } from '../services/googlePlaces.js';
import { GoogleQuotaExceededError, QUOTA_EXCEEDED_MESSAGE } from '../services/googleQuota.js';

const OBELISCO = { latitude: -34.6037, longitude: -58.3816 };

const place = (
    id: string,
    location = OBELISCO,
    extra: Partial<GooglePlace> = {}
): GooglePlace => ({
    id,
    displayName: { text: `Café ${id}` },
    formattedAddress: 'Av. Corrientes 1234, CABA',
    location,
    ...extra,
} as GooglePlace);

const emptyStats = {
    rating: null,
    reviewsCount: 0,
    reviews: [],
    coffeeRating: null,
    foodRating: null,
    serviceRating: null,
    comfortRating: null,
    quietRating: null,
    goodForWorkPercentage: null,
    goodForStudyPercentage: null,
    goodForDatePercentage: null,
    goodForWorkCount: 0,
    goodForStudyCount: 0,
    goodForDateCount: 0,
    goodForWorkResponsesCount: 0,
    goodForStudyResponsesCount: 0,
    goodForDateResponsesCount: 0,
    coffeeRatingsCount: 0,
    foodRatingsCount: 0,
    serviceRatingsCount: 0,
    comfortRatingsCount: 0,
    quietRatingsCount: 0,
    wifi: { yesCount: 0, responsesCount: 0 },
    powerOutlets: { yesCount: 0, responsesCount: 0 },
};

const get = (path: string) => request(app).get(path);

beforeEach(() =>
{
    vi.clearAllMocks();
    stats.getCafeStats.mockResolvedValue(emptyStats);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /cafes/nearby', () =>
{
    it('400 sin coordenadas o con coordenadas fuera de rango, sin consultar a Google', async () =>
    {
        expect((await get('/cafes/nearby')).status).toBe(400);
        expect((await get('/cafes/nearby?latitude=abc&longitude=-58')).status).toBe(400);
        expect((await get('/cafes/nearby?latitude=95&longitude=-58')).status).toBe(400);
        expect((await get('/cafes/nearby?latitude=-34&longitude=200')).status).toBe(400);
        expect(google.searchCafesNearby).not.toHaveBeenCalled();
    });

    it('ordena por distancia y calcula la distancia desde el punto pedido', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('lejos', { latitude: -34.5780, longitude: -58.4265 }),
            place('cerca', { latitude: -34.6040, longitude: -58.3820 }),
        ]);

        const res = await get(`/cafes/nearby?latitude=${OBELISCO.latitude}&longitude=${OBELISCO.longitude}`);

        expect(res.status).toBe(200);
        expect(res.body.map((cafe: { googlePlaceId: string }) => cafe.googlePlaceId)).toEqual(['cerca', 'lejos']);
        expect(res.body[0].distanceKm).toBeLessThan(0.1);
        expect(res.body[1].distanceKm).toBeCloseTo(5, 0);
        expect(google.searchCafesNearby).toHaveBeenCalledWith(OBELISCO.latitude, OBELISCO.longitude, { expanded: false });
    });

    it('descarta los lugares de Google sin nombre, dirección o ubicación', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('bien'),
            { id: 'incompleto', displayName: { text: 'Sin dirección' } } as GooglePlace,
        ]);

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');

        expect(res.body).toHaveLength(1);
        expect(res.body[0].googlePlaceId).toBe('bien');
    });

    it('suma las estadísticas de BusCafé a cada café', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([place('con-resenas')]);
        stats.getCafeStats.mockResolvedValue({ ...emptyStats, rating: 4.5, reviewsCount: 12 });

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');

        expect(res.body[0]).toMatchObject({ buscafeRating: 4.5, buscafeReviewsCount: 12 });
    });

    it('con intent "study" devuelve solo los recomendados por la comunidad', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([place('recomendado'), place('sin-datos')]);
        stats.getCafeStats.mockImplementation(async (id: string) =>
            id === 'recomendado'
                ? { ...emptyStats, goodForStudyPercentage: 90, goodForStudyResponsesCount: 10 }
                : emptyStats
        );

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38&intent=study');

        expect(res.body.map((cafe: { googlePlaceId: string }) => cafe.googlePlaceId)).toEqual(['recomendado']);
    });

    it('con intent "pet-friendly" devuelve solo los que aceptan perros', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('perros', OBELISCO, { allowsDogs: true }),
            place('sin-perros', OBELISCO, { allowsDogs: false }),
        ]);

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38&intent=pet-friendly');

        expect(res.body.map((cafe: { googlePlaceId: string }) => cafe.googlePlaceId)).toEqual(['perros']);
    });

    it('incluye si Google dice que hay opción vegetariana (null si no lo sabe)', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('veggie', OBELISCO, { servesVegetarianFood: true }),
            place('sin-dato', OBELISCO),
        ]);

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');

        const byId = Object.fromEntries(
            res.body.map((cafe: { googlePlaceId: string; servesVegetarianFood: boolean | null }) =>
                [cafe.googlePlaceId, cafe.servesVegetarianFood])
        );

        expect(byId).toEqual({ veggie: true, 'sin-dato': null });
    });

    it('con intent "veggie" devuelve los que tienen opción vegetariana según Google o la comunidad', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('google-veggie', OBELISCO, { servesVegetarianFood: true }),
            place('comunidad-vegana', OBELISCO),
            place('nada', OBELISCO),
        ]);
        stats.getCafeStats.mockImplementation(async (id: string) =>
            id === 'comunidad-vegana'
                ? { ...emptyStats, veganOptions: { yesCount: 2, responsesCount: 2 } }
                : emptyStats
        );

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38&intent=veggie');

        expect(res.body.map((cafe: { googlePlaceId: string }) => cafe.googlePlaceId).sort())
            .toEqual(['comunidad-vegana', 'google-veggie']);
    });

    it('con intent "gluten-free" devuelve solo los que la comunidad marca sin TACC', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('sin-tacc', OBELISCO),
            place('veggie', OBELISCO, { servesVegetarianFood: true }),
        ]);
        stats.getCafeStats.mockImplementation(async (id: string) =>
            id === 'sin-tacc'
                ? { ...emptyStats, glutenFreeOptions: { yesCount: 3, responsesCount: 3 } }
                : emptyStats
        );

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38&intent=gluten-free');

        expect(res.body.map((cafe: { googlePlaceId: string }) => cafe.googlePlaceId)).toEqual(['sin-tacc']);
        expect(res.body[0].glutenFreeOptions).toEqual({ yesCount: 3, responsesCount: 3 });
    });

    it('devuelve para qué sirve cada café (intents), para filtrar sin volver a buscar', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('perros-veggie', OBELISCO, { allowsDogs: true, servesVegetarianFood: true }),
            place('nada', OBELISCO),
        ]);
        stats.getCafeStats.mockResolvedValue(emptyStats);

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');
        const byId = Object.fromEntries(
            res.body.map((cafe: { googlePlaceId: string; intents: string[] }) => [cafe.googlePlaceId, cafe.intents])
        );

        expect(byId).toEqual({ 'perros-veggie': ['pet-friendly', 'veggie'], nada: [] });
    });

    it('devuelve las etiquetas de comida de cada café', async () =>
    {
        google.searchCafesNearby.mockResolvedValue([
            place('todo', OBELISCO, { servesVegetarianFood: true }),
            place('nada', OBELISCO),
        ]);
        stats.getCafeStats.mockImplementation(async (id: string) =>
            id === 'todo'
                ? {
                    ...emptyStats,
                    veganOptions: { yesCount: 2, responsesCount: 2 },
                    glutenFreeOptions: { yesCount: 3, responsesCount: 4 },
                }
                : emptyStats
        );

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');
        const byId = Object.fromEntries(
            res.body.map((cafe: Record<string, unknown>) => [cafe.googlePlaceId, cafe])
        );

        expect(byId.todo).toMatchObject({
            hasVegetarianOption: true,
            hasVeganOption: true,
            hasGlutenFreeOption: true,
        });
        expect(byId.nada).toMatchObject({
            hasVegetarianOption: false,
            hasVeganOption: false,
            hasGlutenFreeOption: false,
        });
    });

    it('dice hasta dónde buscó en el encabezado X-Search-Radius-Meters', async () =>
    {
        google.searchCafesNearby.mockResolvedValue({ places: [place('uno', OBELISCO)], radiusMeters: 291.6, canExpand: true });

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');

        expect(res.headers['x-search-radius-meters']).toBe('292');
        expect(res.headers['x-search-can-expand']).toBe('true');
        expect(res.body).toHaveLength(1);
    });

    it('con expanded=true pide la búsqueda completa', async () =>
    {
        google.searchCafesNearby.mockResolvedValue({ places: [], radiusMeters: 360, canExpand: false });

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38&expanded=true');

        expect(google.searchCafesNearby).toHaveBeenCalledWith(-34.6, -58.38, { expanded: true });
        expect(res.headers['x-search-can-expand']).toBe('false');
    });

    it('500 si falla Google', async () =>
    {
        google.searchCafesNearby.mockRejectedValue(new Error('Google caído'));

        expect((await get('/cafes/nearby?latitude=-34.6&longitude=-58.38')).status).toBe(500);
    });

    it('503 con el mensaje para mostrar si se llegó al tope diario de Google', async () =>
    {
        google.searchCafesNearby.mockRejectedValue(new GoogleQuotaExceededError());

        const res = await get('/cafes/nearby?latitude=-34.6&longitude=-58.38');

        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: QUOTA_EXCEEDED_MESSAGE, quotaExceeded: true });
    });
});

describe('GET /cafes/search', () =>
{
    it('400 con menos de 3 caracteres', async () =>
    {
        expect((await get('/cafes/search?query=ab')).status).toBe(400);
        expect(google.searchCafes).not.toHaveBeenCalled();
    });

    it('400 si pageToken y resolvedQuery no vienen juntos', async () =>
    {
        expect((await get('/cafes/search?query=palermo&pageToken=abc')).status).toBe(400);
        expect((await get('/cafes/search?query=palermo&resolvedQuery=x')).status).toBe(400);
    });

    it('400 si latitud y longitud no vienen juntas o son inválidas', async () =>
    {
        expect((await get('/cafes/search?query=palermo&latitude=-34')).status).toBe(400);
        expect((await get('/cafes/search?query=palermo&latitude=abc&longitude=-58')).status).toBe(400);
    });

    it('devuelve los cafés con la página siguiente; con ubicación calcula la distancia', async () =>
    {
        google.searchCafes.mockResolvedValue({
            places: [place('uno')],
            nextPageToken: 'pagina-2',
            resolvedQuery: 'cafés en Palermo',
        });

        const res = await get(`/cafes/search?query=palermo&latitude=${OBELISCO.latitude}&longitude=${OBELISCO.longitude}`);

        expect(res.status).toBe(200);
        expect(res.body.nextPageToken).toBe('pagina-2');
        expect(res.body.resolvedQuery).toBe('cafés en Palermo');
        expect(res.body.cafes[0].distanceKm).toBeCloseTo(0, 3);
        expect(google.searchCafes).toHaveBeenCalledWith('palermo', undefined, undefined);
    });

    it('suma lo que dice la comunidad: puntaje y etiquetas de comida', async () =>
    {
        google.searchCafes.mockResolvedValue({ places: [place('uno')], nextPageToken: null, resolvedQuery: 'x' });
        stats.getCafeStats.mockResolvedValue({
            ...emptyStats,
            rating: 4.5,
            reviewsCount: 3,
            vegetarianOptions: { yesCount: 2, responsesCount: 2 },
        });

        const res = await get('/cafes/search?query=palermo');

        expect(res.body.cafes[0]).toMatchObject({
            buscafeRating: 4.5,
            buscafeReviewsCount: 3,
            hasVegetarianOption: true,
            hasVeganOption: false,
        });
    });

    it('sin ubicación la distancia es null', async () =>
    {
        google.searchCafes.mockResolvedValue({ places: [place('uno')], nextPageToken: null, resolvedQuery: 'x' });

        const res = await get('/cafes/search?query=palermo');

        expect(res.body.cafes[0].distanceKm).toBeNull();
    });
});

describe('GET /cafes/place/:googlePlaceId', () =>
{
    it('devuelve el detalle con estadísticas, horarios y fotos', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJdetalle', OBELISCO, {
            regularOpeningHours: { weekdayDescriptions: ['lunes: 8–20'] },
            photos: [{ name: 'places/x/photos/1', widthPx: 800, heightPx: 600 }],
        } as Partial<GooglePlace>));
        google.getPlacePhoto.mockResolvedValue('https://foto/1.jpg');
        stats.getCafeStats.mockResolvedValue({ ...emptyStats, rating: 4 });

        const res = await get('/cafes/place/ChIJdetalle');

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            googlePlaceId: 'ChIJdetalle',
            buscafeRating: 4,
            regularOpeningHours: ['lunes: 8–20'],
            photos: [{ url: 'https://foto/1.jpg', widthPx: 800, heightPx: 600 }],
        });
    });

    it('devuelve cuántas personas votaron cada valoración', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJdetalle'));
        stats.getCafeStats.mockResolvedValue({
            ...emptyStats,
            coffeeRating: 4.2,
            coffeeRatingsCount: 12,
            quietRating: 3,
            quietRatingsCount: 5,
        });

        const res = await get('/cafes/place/ChIJdetalle');

        expect(res.body).toMatchObject({
            coffeeRating: 4.2,
            coffeeRatingsCount: 12,
            quietRating: 3,
            quietRatingsCount: 5,
            foodRatingsCount: 0,
        });
    });

    it('devuelve lo que dice la comunidad sobre Wi-Fi y enchufes', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJdetalle'));
        stats.getCafeStats.mockResolvedValue({
            ...emptyStats,
            wifi: { yesCount: 8, responsesCount: 10 },
            powerOutlets: { yesCount: 2, responsesCount: 6 },
        });

        const res = await get('/cafes/place/ChIJdetalle');

        expect(res.body.wifi).toEqual({ yesCount: 8, responsesCount: 10 });
        expect(res.body.powerOutlets).toEqual({ yesCount: 2, responsesCount: 6 });
    });

    it('devuelve lo que dice la comunidad sobre las opciones de comida', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJdetalle'));
        stats.getCafeStats.mockResolvedValue({
            ...emptyStats,
            vegetarianOptions: { yesCount: 3, responsesCount: 4 },
            veganOptions: { yesCount: 0, responsesCount: 1 },
            glutenFreeOptions: { yesCount: 2, responsesCount: 2 },
        });

        const res = await get('/cafes/place/ChIJdetalle');

        expect(res.body.vegetarianOptions).toEqual({ yesCount: 3, responsesCount: 4 });
        expect(res.body.veganOptions).toEqual({ yesCount: 0, responsesCount: 1 });
        expect(res.body.glutenFreeOptions).toEqual({ yesCount: 2, responsesCount: 2 });
    });

    it('si falla una foto, el detalle sale igual sin esa foto', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJdetalle', OBELISCO, {
            photos: [{ name: 'rota' }, { name: 'bien' }],
        } as Partial<GooglePlace>));
        google.getPlacePhoto.mockImplementation(async (name: string) =>
        {
            if (name === 'rota') throw new Error('sin foto');
            return 'https://foto/bien.jpg';
        });

        const res = await get('/cafes/place/ChIJdetalle');

        expect(res.status).toBe(200);
        expect(res.body.photos).toHaveLength(1);
    });

    it('400 con un ID inválido, sin consultar a Google', async () =>
    {
        expect((await get('/cafes/place/no%20valido')).status).toBe(400);
        expect(google.getPlaceDetails).not.toHaveBeenCalled();
    });

    it('404 si Google no conoce el lugar', async () =>
    {
        google.getPlaceDetails.mockRejectedValue(new GooglePlaceNotFoundError('ChIJx'));

        expect((await get('/cafes/place/ChIJx')).status).toBe(404);
    });

    it('500 si falla Google por otro motivo', async () =>
    {
        google.getPlaceDetails.mockRejectedValue(new Error('cuota agotada'));

        expect((await get('/cafes/place/ChIJx')).status).toBe(500);
    });

    it('503 si se llegó al tope diario de Google', async () =>
    {
        google.getPlaceDetails.mockRejectedValue(new GoogleQuotaExceededError());

        expect((await get('/cafes/place/ChIJx')).status).toBe(503);
    });
});

describe('GET /cafes/place/:googlePlaceId/photo/:index', () =>
{
    it('devuelve la URL y los autores de la foto', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJfoto', OBELISCO, {
            photos: [{ name: 'places/x/photos/1', authorAttributions: [{ displayName: 'Ana' }] }],
        } as Partial<GooglePlace>));
        google.getPlacePhoto.mockResolvedValue('https://foto/1.jpg');

        const res = await get('/cafes/place/ChIJfoto/photo/0');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            url: 'https://foto/1.jpg',
            authorAttributions: [{ displayName: 'Ana' }],
        });
    });

    it('400 con un índice fuera de 0–4 o un ID inválido, sin consultar a Google', async () =>
    {
        expect((await get('/cafes/place/ChIJfoto/photo/5')).status).toBe(400);
        expect((await get('/cafes/place/no%20valido/photo/0')).status).toBe(400);
        expect(google.getPlaceDetails).not.toHaveBeenCalled();
    });

    it('404 si el lugar no tiene esa foto o no existe', async () =>
    {
        google.getPlaceDetails.mockResolvedValue(place('ChIJfoto', OBELISCO, { photos: [] }));
        expect((await get('/cafes/place/ChIJfoto/photo/0')).status).toBe(404);

        google.getPlaceDetails.mockRejectedValue(new GooglePlaceNotFoundError('ChIJx'));
        expect((await get('/cafes/place/ChIJx/photo/0')).status).toBe(404);
    });

    it('502 si falla Google por otro motivo', async () =>
    {
        google.getPlaceDetails.mockRejectedValue(new Error('cuota agotada'));

        expect((await get('/cafes/place/ChIJx/photo/0')).status).toBe(502);
    });
});
