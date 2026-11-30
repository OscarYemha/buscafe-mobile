import { CafeIntent } from './CafeIntent';

export type CafeSummary = {
    googlePlaceId: string;
    name: string;
    address: string;
    shortAddress: string;
    neighborhood: string | null;
    city: string | null;
    latitude: number;
    longitude: number;

    googleRating: number | null;
    googleReviewsCount: number;

    buscafeRating: number | null;
    buscafeReviewsCount: number;

    coffeeRating: number | null;
    foodRating: number | null;

    goodForWorkPercentage: number | null;
    goodForStudyPercentage: number | null;
    goodForDatePercentage: number | null;

    goodForWorkCount: number;
    goodForStudyCount: number;
    goodForDateCount: number;

    distanceKm: number | null;
    priceLevel: number | null;
    isOpen: boolean | null;
    allowsDogs: boolean | null;
    servesVegetarianFood: boolean | null;

    /** Para qué sirve (lo decide el server); con esto la app filtra por categoría sin volver a buscar. */
    intents?: CafeIntent[];

    // Etiquetas de comida que decide el server (opcionales: el server viejo no las manda).
    hasVegetarianOption?: boolean;
    hasVeganOption?: boolean;
    hasGlutenFreeOption?: boolean;
};