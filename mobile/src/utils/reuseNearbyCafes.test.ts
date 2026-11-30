import { reuseNearbyCafes } from './reuseNearbyCafes';
import { CafeIntent } from '../types/CafeIntent';

const HERE = { latitude: -34.6037, longitude: -58.3816 };
const cafes = [
    { id: 'a', intents: ['work' as const, 'veggie' as const] },
    { id: 'b', intents: ['veggie' as const] },
    { id: 'c', intents: [] },
];

describe('reuseNearbyCafes', () =>
{
    it('mismo lugar y sin categoría: devuelve todos', () =>
    {
        expect(reuseNearbyCafes({ cafes, location: HERE }, HERE, undefined)).toEqual(cafes);
    });

    it('mismo lugar con categoría: filtra por lo que dice cada café', () =>
    {
        expect(reuseNearbyCafes({ cafes, location: HERE }, HERE, 'veggie')?.map((c) => c.id)).toEqual(['a', 'b']);
        expect(reuseNearbyCafes({ cafes, location: HERE }, HERE, 'gluten-free')).toEqual([]);
    });

    it('a pocos metros cuenta como el mismo lugar; lejos, hay que buscar', () =>
    {
        const near = { latitude: HERE.latitude + 0.0002, longitude: HERE.longitude }; // ~22 m
        const far = { latitude: HERE.latitude + 0.002, longitude: HERE.longitude }; // ~220 m

        expect(reuseNearbyCafes({ cafes, location: HERE }, near, undefined)).not.toBeNull();
        expect(reuseNearbyCafes({ cafes, location: HERE }, far, undefined)).toBeNull();
    });

    it('sin cafés cargados o sin ubicación: hay que buscar', () =>
    {
        expect(reuseNearbyCafes({ cafes: [], location: HERE }, HERE, undefined)).toBeNull();
        expect(reuseNearbyCafes({ cafes, location: null }, HERE, undefined)).toBeNull();
    });

    it('server viejo (cafés sin intents) con categoría: hay que buscar', () =>
    {
        const old: { id: string; intents?: CafeIntent[] }[] = [{ id: 'x' }, { id: 'y' }];

        expect(reuseNearbyCafes({ cafes: old, location: HERE }, HERE, 'work')).toBeNull();
        expect(reuseNearbyCafes({ cafes: old, location: HERE }, HERE, undefined)).toEqual(old);
    });
});
