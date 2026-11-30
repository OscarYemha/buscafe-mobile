import { mapDeltaForRadius, searchRadiusNotice } from './searchRadius';

describe('searchRadiusNotice', () =>
{
    it('con el radio completo (o sin dato) no dice nada', () =>
    {
        expect(searchRadiusNotice(1000)).toBeNull();
        expect(searchRadiusNotice(null)).toBeNull();
        expect(searchRadiusNotice(undefined)).toBeNull();
    });

    it('con menos, aclara hasta dónde, redondeado a 50 m', () =>
    {
        expect(searchRadiusNotice(292)).toBe('Hay muchos cafés por acá: mostrando los que están a menos de 300 m.');
        expect(searchRadiusNotice(618)).toContain('a menos de 600 m');
        expect(searchRadiusNotice(10)).toContain('a menos de 50 m');
    });
});

describe('mapDeltaForRadius', () =>
{
    it('con 1 km o sin dato, el zoom de siempre', () =>
    {
        expect(mapDeltaForRadius(1000)).toBe(0.02);
        expect(mapDeltaForRadius(null)).toBe(0.02);
    });

    it('con un radio chico se acerca, sin pasarse del mínimo', () =>
    {
        expect(mapDeltaForRadius(292)).toBe(0.006);
        expect(mapDeltaForRadius(400)).toBeCloseTo(0.0079, 3);
        expect(mapDeltaForRadius(50)).toBe(0.006);
    });
});
