
import { describe, expect, it } from 'vitest';
import {
    cafeIntents,
    communitySaysYes,
    filterCafesByRecommendation,
    filterCafesByRating,
    filterGlutenFreeCafes,
    filterPetFriendlyCafes,
    filterVeggieCafes,
    foodOptionFlags,
} from './cafeRanking';

const createCafe = (overrides: Record<string, unknown> = {}) => ({
    distanceKm: 1,
    goodForWorkPercentage: null as number | null,
    goodForStudyPercentage: null as number | null,
    goodForDatePercentage: null as number | null,
    coffeeRating: null as number | null,
    foodRating: null as number | null,
    allowsDogs: null as boolean | null,
    ...overrides,
});

describe('cafeRanking', () => {
    it('recomienda cafeterías con al menos 70 % positivo y 5 respuestas', () => {
        const cafes = [
            createCafe({
                goodForWorkPercentage: 60,
                goodForWorkResponsesCount: 5,
            }),
            createCafe({
                goodForWorkPercentage: 70,
                goodForWorkResponsesCount: 10,
            }),
            createCafe({
                goodForWorkPercentage: null,
                goodForWorkResponsesCount: 0,
            }),
        ];

        const result = filterCafesByRecommendation(cafes, 'work');

        expect(result).toHaveLength(1);
        expect(result[0]?.goodForWorkPercentage).toBe(70);
    });

    it('ordena las cafeterías recomendadas por distancia', () => {
        const cafes = [
            createCafe({
                distanceKm: 3,
                goodForStudyPercentage: 80,
                goodForStudyResponsesCount: 5,
            }),
            createCafe({
                distanceKm: 1,
                goodForStudyPercentage: 90,
                goodForStudyResponsesCount: 10,
            }),
            createCafe({
                distanceKm: null,
                goodForStudyPercentage: 75,
                goodForStudyResponsesCount: 8,
            }),
        ];

        const result = filterCafesByRecommendation(cafes, 'study');

        expect(result.map(cafe => cafe.distanceKm)).toEqual([1, 3, null]);
    });

    it('exige una calificación mínima de 4 para buen café', () => {
        const cafes = [
            createCafe({ coffeeRating: 3.9, coffeeRatingsCount: 5 }),
            createCafe({ coffeeRating: 4, coffeeRatingsCount: 5 }),
            createCafe({ coffeeRating: 4.5, coffeeRatingsCount: 5 }),
        ];

        const result = filterCafesByRating(cafes, 'coffee');

        expect(result).toHaveLength(2);
        expect(result.map(cafe => cafe.coffeeRating)).toEqual([4, 4.5]);
    });

    it('solo incluye cafeterías que permiten perros', () => {
        const cafes = [
            createCafe({ allowsDogs: true }),
            createCafe({ allowsDogs: false }),
            createCafe({ allowsDogs: null }),
        ];

        const result = filterPetFriendlyCafes(cafes);

        expect(result).toHaveLength(1);
        expect(result[0]?.allowsDogs).toBe(true);
    });

    it('no recomienda cafeterías con menos de 5 respuestas para trabajar', () => {
        const cafes = [
            {
                ...createCafe({
                    goodForWorkPercentage: 100,
                }),
                goodForWorkResponsesCount: 3,
            },
            {
                ...createCafe({
                    goodForWorkPercentage: 80,
                }),
                goodForWorkResponsesCount: 5,
            },
        ];

        const result = filterCafesByRecommendation(cafes, 'work');

        expect(result).toHaveLength(1);
        expect(result[0]?.goodForWorkResponsesCount).toBe(5);
    });

    it('exige al menos 5 calificaciones específicas para café y comida', () => {
        const cafes = [
            {
                ...createCafe({
                    coffeeRating: 5,
                    foodRating: 5,
                }),
                coffeeRatingsCount: 3,
                foodRatingsCount: 3,
            },
            {
                ...createCafe({
                    coffeeRating: 4.2,
                    foodRating: 4.3,
                }),
                coffeeRatingsCount: 5,
                foodRatingsCount: 5,
            },
            {
                ...createCafe({
                    coffeeRating: 3.5,
                    foodRating: 3.8,
                }),
                coffeeRatingsCount: 10,
                foodRatingsCount: 10,
            },
        ];

        const coffeeResult = filterCafesByRating(cafes, 'coffee');
        const foodResult = filterCafesByRating(cafes, 'food');

        expect(coffeeResult).toHaveLength(1);
        expect(coffeeResult[0]?.coffeeRatingsCount).toBe(5);

        expect(foodResult).toHaveLength(1);
        expect(foodResult[0]?.foodRatingsCount).toBe(5);
    });
});

describe('opciones de comida', () => {
    const answers = (yesCount: number, responsesCount: number) => ({ yesCount, responsesCount });

    it('la comunidad dice que sí con al menos 2 respuestas y 70 % de sí', () => {
        expect(communitySaysYes(answers(2, 2))).toBe(true);
        expect(communitySaysYes(answers(7, 10))).toBe(true);
        expect(communitySaysYes(answers(1, 1))).toBe(false);
        expect(communitySaysYes(answers(6, 10))).toBe(false);
        expect(communitySaysYes(answers(0, 0))).toBe(false);
        expect(communitySaysYes(undefined)).toBe(false);
    });

    it('veggie: Google o la comunidad (vegetariana o vegana), ordenados por distancia', () => {
        const cafes = [
            createCafe({ distanceKm: 3, servesVegetarianFood: true }),
            createCafe({ distanceKm: 1, veganOptions: answers(2, 2) }),
            createCafe({ distanceKm: 2, vegetarianOptions: answers(3, 4) }),
            createCafe({ distanceKm: 0.5, vegetarianOptions: answers(1, 1) }),
            createCafe({ distanceKm: 0.2, servesVegetarianFood: false }),
        ];

        expect(filterVeggieCafes(cafes).map((cafe) => cafe.distanceKm)).toEqual([1, 2, 3]);
    });

    it('sin TACC: solo la comunidad', () => {
        const cafes = [
            createCafe({ distanceKm: 2, glutenFreeOptions: answers(2, 2) }),
            createCafe({ distanceKm: 1, glutenFreeOptions: answers(1, 3) }),
            createCafe({ distanceKm: 0.5, servesVegetarianFood: true }),
        ];

        expect(filterGlutenFreeCafes(cafes).map((cafe) => cafe.distanceKm)).toEqual([2]);
    });

    it('etiquetas: vegetariano por Google o comunidad; vegano y sin TACC solo comunidad; una no implica otra', () => {
        expect(foodOptionFlags({ servesVegetarianFood: true })).toEqual({
            hasVegetarianOption: true,
            hasVeganOption: false,
            hasGlutenFreeOption: false,
        });
        expect(foodOptionFlags({ servesVegetarianFood: null, veganOptions: answers(2, 2) })).toEqual({
            hasVegetarianOption: false,
            hasVeganOption: true,
            hasGlutenFreeOption: false,
        });
        expect(foodOptionFlags({
            servesVegetarianFood: false,
            vegetarianOptions: answers(3, 3),
            glutenFreeOptions: answers(2, 2),
        })).toEqual({
            hasVegetarianOption: true,
            hasVeganOption: false,
            hasGlutenFreeOption: true,
        });
    });
});

describe('cafeIntents', () => {
    it('lista las categorías que cumple, con las mismas reglas que los filtros', () => {
        const cafe = createCafe({
            goodForWorkPercentage: 80,
            goodForWorkResponsesCount: 5,
            goodForStudyPercentage: 90,
            goodForStudyResponsesCount: 2,
            coffeeRating: 4.5,
            coffeeRatingsCount: 6,
            allowsDogs: true,
            servesVegetarianFood: true,
            glutenFreeOptions: { yesCount: 2, responsesCount: 2 },
        });

        // study no: pocas respuestas.
        expect(cafeIntents(cafe)).toEqual(['work', 'coffee', 'pet-friendly', 'veggie', 'gluten-free']);
    });

    it('un café sin datos no cumple ninguna', () => {
        expect(cafeIntents(createCafe())).toEqual([]);
    });
});
