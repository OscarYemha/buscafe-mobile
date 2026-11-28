import { foodBadgesFor } from './FoodBadges';

const labels = (cafe: Parameters<typeof foodBadgesFor>[0]) =>
    foodBadgesFor(cafe).map((badge) => badge.label);

describe('foodBadgesFor', () =>
{
    it('muestra las que dice el server, en orden', () =>
    {
        expect(labels({
            servesVegetarianFood: null,
            hasVegetarianOption: true,
            hasVeganOption: true,
            hasGlutenFreeOption: true,
        })).toEqual(['🌱 Vegetariano', '🥑 Vegano', '🌾 Sin TACC']);
    });

    it('una no implica otra', () =>
    {
        expect(labels({
            servesVegetarianFood: null,
            hasVegetarianOption: false,
            hasVeganOption: true,
            hasGlutenFreeOption: false,
        })).toEqual(['🥑 Vegano']);
    });

    it('el server manda false aunque Google diga que sí: manda el server', () =>
    {
        expect(labels({
            servesVegetarianFood: true,
            hasVegetarianOption: false,
        })).toEqual([]);
    });

    it('con el server viejo (sin etiquetas) usa el dato de Google', () =>
    {
        expect(labels({ servesVegetarianFood: true })).toEqual(['🌱 Vegetariano']);
        expect(labels({ servesVegetarianFood: null })).toEqual([]);
    });
});
