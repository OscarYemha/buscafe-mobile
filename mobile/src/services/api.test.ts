import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import { searchErrorMessage } from './apiError';
import {
    changePassword,
    getCurrentUser,
    getNearbyCafes,
    InvalidSessionError,
    isInvalidSessionError,
    removeFavorite,
    setInvalidSessionHandler,
    updateProfile,
    uploadAvatar,
} from './api';

jest.mock('expo-secure-store', () => ({
    getItemAsync: jest.fn(),
}));

jest.mock('expo-file-system/legacy', () => ({
    uploadAsync: jest.fn(),
    FileSystemUploadType: { MULTIPART: 1 },
}));

jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const mockedSecureStore = SecureStore as jest.Mocked<typeof SecureStore>;
const mockedFileSystem = FileSystem as jest.Mocked<typeof FileSystem>;

const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });

const fetchMock = jest.fn();
const handler = jest.fn();

beforeEach(() =>
{
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    setInvalidSessionHandler(handler);
    mockedSecureStore.getItemAsync.mockResolvedValue('token-guardado');
});

afterEach(() =>
{
    setInvalidSessionHandler(null);
});

describe('401: sesión inválida', () =>
{
    it('avisa al handler con el token que usó el request y tira InvalidSessionError', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Sesión inválida o vencida' }));

        const error = await removeFavorite('ChIJ123').catch((e: unknown) => e);

        expect(isInvalidSessionError(error)).toBe(true);
        expect(handler).toHaveBeenCalledWith('token-guardado');
    });

    it('funciona igual en las funciones que reciben el token por parámetro', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(401, {}));

        await expect(updateProfile('token-viejo', 'Oscar')).rejects.toBeInstanceOf(InvalidSessionError);
        expect(handler).toHaveBeenCalledWith('token-viejo');
    });

    it('también en la subida de avatar, que no usa fetch', async () =>
    {
        mockedFileSystem.uploadAsync.mockResolvedValue({ status: 401, body: '{}', headers: {} } as never);

        await expect(uploadAvatar('token-viejo', 'file:///foto.jpg')).rejects.toBeInstanceOf(InvalidSessionError);
        expect(handler).toHaveBeenCalledWith('token-viejo');
    });

    it('si el handler falla, igual tira InvalidSessionError', async () =>
    {
        handler.mockRejectedValueOnce(new Error('SecureStore roto'));
        fetchMock.mockResolvedValue(jsonResponse(401, {}));
        jest.spyOn(console, 'error').mockImplementation(() => undefined);

        await expect(removeFavorite('ChIJ123')).rejects.toBeInstanceOf(InvalidSessionError);
    });

    it('sin handler registrado, igual tira InvalidSessionError', async () =>
    {
        setInvalidSessionHandler(null);
        fetchMock.mockResolvedValue(jsonResponse(401, {}));

        await expect(removeFavorite('ChIJ123')).rejects.toBeInstanceOf(InvalidSessionError);
    });
});

describe('otros errores no cierran la sesión', () =>
{
    // El server responde 403 (no 401) a la contraseña actual incorrecta:
    // si fuera 401, equivocarse de contraseña te desloguearía.
    it('403 por contraseña incorrecta muestra el mensaje del server sin tocar la sesión', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(403, { error: 'La contraseña actual es incorrecta' }));

        await expect(changePassword('token', 'mal', 'nueva-contraseña'))
            .rejects.toThrow('La contraseña actual es incorrecta');
        expect(handler).not.toHaveBeenCalled();
    });

    it('un 500 es un error común', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(500, {}));

        const error = await removeFavorite('ChIJ123').catch((e: unknown) => e);

        expect(isInvalidSessionError(error)).toBe(false);
        expect(handler).not.toHaveBeenCalled();
    });

    it('un request exitoso no llama al handler', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(200, { token: 'token-nuevo' }));

        await expect(changePassword('token', 'actual', 'nueva-contraseña')).resolves.toBe('token-nuevo');
        expect(handler).not.toHaveBeenCalled();
    });
});

describe('sin token guardado', () =>
{
    it('no hace el request y pide iniciar sesión', async () =>
    {
        mockedSecureStore.getItemAsync.mockResolvedValue(null);

        await expect(removeFavorite('ChIJ123')).rejects.toThrow('Tenés que iniciar sesión');
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('al abrir la app (getCurrentUser)', () =>
{
    const user = { id: 1, name: 'Ana', email: 'ana@example.com', avatarUrl: null };

    it('devuelve la sesión renovada que manda el server', async () =>
    {
        fetchMock.mockResolvedValue(new Response(JSON.stringify(user), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Auth-Token': 'token-nuevo' },
        }));

        await expect(getCurrentUser('token-guardado')).resolves.toEqual({ user, renewedToken: 'token-nuevo' });
    });

    it('con un server viejo (sin renovación) sigue andando', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(200, user));

        await expect(getCurrentUser('token-guardado')).resolves.toEqual({ user, renewedToken: null });
    });
});

describe('cafés cercanos (getNearbyCafes)', () =>
{
    const nearbyResponse = (headers: Record<string, string>) =>
        new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json', ...headers },
        });

    it('por defecto no pide la búsqueda completa y lee si hay más lejos', async () =>
    {
        fetchMock.mockResolvedValue(nearbyResponse({ 'X-Search-Radius-Meters': '160', 'X-Search-Can-Expand': 'true' }));

        const result = await getNearbyCafes(-34.6, -58.38);

        expect(fetchMock.mock.calls[0][0]).not.toContain('expanded');
        expect(result).toEqual({ cafes: [], radiusMeters: 160, canExpand: true });
    });

    it('"Buscar más lejos" manda expanded=true', async () =>
    {
        fetchMock.mockResolvedValue(nearbyResponse({ 'X-Search-Radius-Meters': '290', 'X-Search-Can-Expand': 'false' }));

        const result = await getNearbyCafes(-34.6, -58.38, 'work', { expanded: true });

        expect(fetchMock.mock.calls[0][0]).toContain('&intent=work&expanded=true');
        expect(result.canExpand).toBe(false);
    });

    it('con un server viejo (sin el encabezado) no ofrece buscar más lejos', async () =>
    {
        fetchMock.mockResolvedValue(nearbyResponse({}));

        expect((await getNearbyCafes(-34.6, -58.38)).canExpand).toBe(false);
    });
});

describe('tope diario de Google', () =>
{
    it('la búsqueda tira el mensaje del server (503) para mostrarlo tal cual', async () =>
    {
        const message = 'Por hoy se pausaron las búsquedas de cafeterías. Volvé a intentar mañana.';
        fetchMock.mockResolvedValue(jsonResponse(503, { error: message, quotaExceeded: true }));

        const error = await getNearbyCafes(-34.6, -58.38).catch((e: unknown) => e);

        expect(searchErrorMessage(error, 'genérico')).toBe(message);
    });

    it('otros errores muestran el mensaje genérico de la pantalla', async () =>
    {
        fetchMock.mockResolvedValue(jsonResponse(500, { error: 'detalle interno' }));

        const error = await getNearbyCafes(-34.6, -58.38).catch((e: unknown) => e);

        expect(searchErrorMessage(error, 'genérico')).toBe('genérico');
    });
});
