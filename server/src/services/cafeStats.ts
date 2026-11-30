import prisma from "../lib/prisma";

export type CafeReview = {
    id: number;
    rating: number;
    comment: string;
    createdAt: Date;
    editedAt: Date | null;

    coffeeRating: number | null;
    foodRating: number | null;
    serviceRating: number | null;
    comfortRating: number | null;
    quietRating: number | null;

    goodForWork: boolean | null;
    goodForStudy: boolean | null;
    goodForDate: boolean | null;

    hasWifi: boolean | null;
    hasPowerOutlets: boolean | null;

    hasVegetarianOptions: boolean | null;
    hasVeganOptions: boolean | null;
    hasGlutenFreeOptions: boolean | null;

    user: {
        id: number;
        name: string;
    } | null;
};

/** Respuestas de la comunidad a una pregunta de sí o no (Wi-Fi, enchufes). */
export type AmenityStats = {
    yesCount: number;
    responsesCount: number;
};

export type CafeStats = {
    rating: number | null;
    reviewsCount: number;

    coffeeRating: number | null;
    foodRating: number | null;
    serviceRating: number | null;
    comfortRating: number | null;
    quietRating: number | null;

    goodForWorkPercentage: number | null;
    goodForStudyPercentage: number | null;
    goodForDatePercentage: number | null;

    goodForWorkCount: number;
    goodForStudyCount: number;
    goodForDateCount: number;

    goodForWorkResponsesCount: number;
    goodForStudyResponsesCount: number;
    goodForDateResponsesCount: number;

    coffeeRatingsCount: number;
    foodRatingsCount: number;
    serviceRatingsCount: number;
    comfortRatingsCount: number;
    quietRatingsCount: number;

    wifi: AmenityStats;
    powerOutlets: AmenityStats;

    vegetarianOptions: AmenityStats;
    veganOptions: AmenityStats;
    glutenFreeOptions: AmenityStats;

    reviews: CafeReview[];
};

export const countAnswers = (values: Array<boolean | null>): AmenityStats => ({
    yesCount: values.filter((value) => value === true).length,
    responsesCount: values.filter((value) => value !== null).length,
});

/*
 * Qué reseñas cuentan y qué datos se traen de cada una. Las ocultas por
 * denuncias y las de cuentas dadas de baja no se muestran ni cuentan.
 */
const REVIEWS_QUERY = {
    // Las ocultas por denuncias y las de cuentas dadas de baja
    // no se muestran ni cuentan.
    where: {
        hiddenAt: null,
        NOT: {
            user: {
                bannedAt: { not: null },
            },
        },
    },
    orderBy: {
        createdAt: 'desc',
    },
    select: {
        id: true,
        rating: true,
        comment: true,
        createdAt: true,
        editedAt: true,

        coffeeRating: true,
        foodRating: true,
        serviceRating: true,
        comfortRating: true,
        quietRating: true,

        goodForWork: true,
        goodForStudy: true,
        goodForDate: true,

        hasWifi: true,
        hasPowerOutlets: true,

        hasVegetarianOptions: true,
        hasVeganOptions: true,
        hasGlutenFreeOptions: true,

        user: {
            select: {
                id: true,
                name: true,
            },
        },
    },
} as const;

export async function getCafeStats(
    googlePlaceId: string
): Promise<CafeStats> {
    const cafe = await prisma.cafe.findUnique({
        where: {
            googlePlaceId,
        },
        select: {
            reviews: REVIEWS_QUERY,
        },
    });

    return computeCafeStats(cafe?.reviews ?? []);
}

/*
 * Las estadísticas de varios cafés en una sola consulta (las listas de
 * cercanos y búsqueda). Los que no están en la base salen vacíos.
 */
export async function getCafeStatsForMany(
    googlePlaceIds: string[]
): Promise<Map<string, CafeStats>> {
    const cafes = googlePlaceIds.length === 0
        ? []
        : await prisma.cafe.findMany({
            where: {
                googlePlaceId: { in: googlePlaceIds },
            },
            select: {
                googlePlaceId: true,
                reviews: REVIEWS_QUERY,
            },
        });

    const reviewsByPlace = new Map(
        cafes.map((cafe) => [cafe.googlePlaceId, cafe.reviews])
    );

    return new Map(
        googlePlaceIds.map((id) => [id, computeCafeStats(reviewsByPlace.get(id) ?? [])])
    );
}

export function computeCafeStats(reviews: CafeReview[]): CafeStats
{
    const cafe = { reviews };

    if (cafe.reviews.length === 0)
    {
        return {
            rating: null,
            reviewsCount: 0,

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
            vegetarianOptions: { yesCount: 0, responsesCount: 0 },
            veganOptions: { yesCount: 0, responsesCount: 0 },
            glutenFreeOptions: { yesCount: 0, responsesCount: 0 },

            reviews: [],
        };
    }

    const totalRating = cafe.reviews.reduce(
        (total, review) =>
            total + review.rating,
        0
    );

    const calculateAverage = (
        values: Array<number | null>
    ): number | null => {
        const validValues = values.filter(
            (value): value is number =>
                value !== null
        );

        if (validValues.length === 0)
        {
            return null;
        }

        const total = validValues.reduce(
            (sum, value) =>
                sum + value,
            0
        );

        return total / validValues.length;
    };

    const calculateRecommendationPercentage = (
        values: Array<boolean | null>
    ): number | null => {
        const answeredValues = values.filter(
            (value): value is boolean =>
                value !== null
        );

        if (answeredValues.length === 0)
        {
            return null;
        }

        const positiveAnswers = answeredValues.filter(
            value => value
        ).length;

        return (
            positiveAnswers /
            answeredValues.length
        ) * 100;
    };

    return {
        rating:
            totalRating /
            cafe.reviews.length,

        reviewsCount:
            cafe.reviews.length,

        coffeeRating: calculateAverage(
            cafe.reviews.map(
                review => review.coffeeRating
            )
        ),

        foodRating: calculateAverage(
            cafe.reviews.map(
                review => review.foodRating
            )
        ),

        serviceRating: calculateAverage(
            cafe.reviews.map(
                review => review.serviceRating
            )
        ),

        comfortRating: calculateAverage(
            cafe.reviews.map(
                review => review.comfortRating
            )
        ),

        quietRating: calculateAverage(
            cafe.reviews.map(
                review => review.quietRating
            )
        ),

        goodForWorkPercentage:
            calculateRecommendationPercentage(
                cafe.reviews.map(
                    review => review.goodForWork
                )
            ),

        goodForStudyPercentage:
            calculateRecommendationPercentage(
                cafe.reviews.map(
                    review => review.goodForStudy
                )
            ),

        goodForDatePercentage:
            calculateRecommendationPercentage(
                cafe.reviews.map(
                    review => review.goodForDate
                )
            ),

        goodForWorkCount:
            cafe.reviews.filter(
                review => review.goodForWork === true
            ).length,

        goodForStudyCount:
            cafe.reviews.filter(
                review => review.goodForStudy === true
            ).length,

        goodForDateCount:
            cafe.reviews.filter(
                review => review.goodForDate === true
            ).length,

        goodForWorkResponsesCount:
            cafe.reviews.filter(
                review => review.goodForWork !== null
            ).length,

        goodForStudyResponsesCount:
            cafe.reviews.filter(
                review => review.goodForStudy !== null
            ).length,

        goodForDateResponsesCount:
            cafe.reviews.filter(
                review => review.goodForDate !== null
            ).length,

        coffeeRatingsCount:
            cafe.reviews.filter(
                review => review.coffeeRating !== null
            ).length,

        foodRatingsCount:
            cafe.reviews.filter(
                review => review.foodRating !== null
            ).length,

        serviceRatingsCount:
            cafe.reviews.filter(
                review => review.serviceRating !== null
            ).length,

        comfortRatingsCount:
            cafe.reviews.filter(
                review => review.comfortRating !== null
            ).length,

        quietRatingsCount:
            cafe.reviews.filter(
                review => review.quietRating !== null
            ).length,

        wifi: countAnswers(
            cafe.reviews.map((review) => review.hasWifi)
        ),

        powerOutlets: countAnswers(
            cafe.reviews.map((review) => review.hasPowerOutlets)
        ),

        vegetarianOptions: countAnswers(
            cafe.reviews.map((review) => review.hasVegetarianOptions)
        ),

        veganOptions: countAnswers(
            cafe.reviews.map((review) => review.hasVeganOptions)
        ),

        glutenFreeOptions: countAnswers(
            cafe.reviews.map((review) => review.hasGlutenFreeOptions)
        ),

        reviews:
            cafe.reviews,
    };
}