type RankableCafe = {
    distanceKm: number | null;

    goodForWorkPercentage: number | null;
    goodForStudyPercentage: number | null;
    goodForDatePercentage: number | null;
    goodForWorkResponsesCount?: number;
    goodForStudyResponsesCount?: number;
    goodForDateResponsesCount?: number;
    coffeeRating: number | null;
    foodRating: number | null;
    coffeeRatingsCount?: number;
    foodRatingsCount?: number;
    allowsDogs: boolean | null;

    servesVegetarianFood?: boolean | null;
    vegetarianOptions?: AmenityAnswers;
    veganOptions?: AmenityAnswers;
    glutenFreeOptions?: AmenityAnswers;
};

type AmenityAnswers = {
    yesCount: number;
    responsesCount: number;
};

/*
 * Opciones de comida según la comunidad: es un dato, no una opinión, así
 * que alcanza con menos respuestas que para "trabajar" o "estudiar", pero
 * con una mayoría clara.
 */
export const MIN_FOOD_RESPONSES = 2;
export const MIN_FOOD_YES_RATIO = 0.7;

export function communitySaysYes(answers: AmenityAnswers | undefined): boolean
{
    return (
        answers !== undefined &&
        answers.responsesCount >= MIN_FOOD_RESPONSES &&
        answers.yesCount / answers.responsesCount >= MIN_FOOD_YES_RATIO
    );
}

type RecommendationIntent =
    | 'work'
    | 'study'
    | 'date';

function getRecommendationPercentage(
    cafe: RankableCafe,
    intent: RecommendationIntent
): number | null
{
    switch (intent)
    {
        case 'work':
            return cafe.goodForWorkPercentage;

        case 'study':
            return cafe.goodForStudyPercentage;

        case 'date':
            return cafe.goodForDatePercentage;
    }
}

function getRecommendationResponsesCount(
    cafe: RankableCafe,
    intent: RecommendationIntent
): number {
    switch (intent) {
        case 'work':
            return cafe.goodForWorkResponsesCount ?? 0;

        case 'study':
            return cafe.goodForStudyResponsesCount ?? 0;

        case 'date':
            return cafe.goodForDateResponsesCount ?? 0;
    }
}

export function filterCafesByRecommendation<
    T extends RankableCafe
>(
    cafes: T[],
    intent: RecommendationIntent
): T[]
{
    return cafes
        .filter((cafe) => {
            const percentage =
                getRecommendationPercentage(
                    cafe,
                    intent
                );

            return (
                percentage !== null &&
                Number.isFinite(percentage) &&
                percentage >= 70 &&
                getRecommendationResponsesCount(cafe, intent) >= 5
            );
        })
        .sort((a, b) => {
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
}

type RatingIntent =
    | 'coffee'
    | 'food';

function getIntentRating(
    cafe: RankableCafe,
    intent: RatingIntent
): number | null
{
    switch (intent)
    {
        case 'coffee':
            return cafe.coffeeRating;

        case 'food':
            return cafe.foodRating;
    }
}

function getIntentRatingsCount(
    cafe: RankableCafe,
    intent: RatingIntent
): number {
    switch (intent) {
        case 'coffee':
            return cafe.coffeeRatingsCount ?? 0;

        case 'food':
            return cafe.foodRatingsCount ?? 0;
    }
}

export function filterCafesByRating<
    T extends RankableCafe
>(
    cafes: T[],
    intent: RatingIntent
): T[]
{
    return cafes
        .filter((cafe) => {
            const rating =
                getIntentRating(
                    cafe,
                    intent
                );

            return (
                rating !== null &&
                Number.isFinite(rating) &&
                rating >= 4 &&
                getIntentRatingsCount(cafe, intent) >= 5
            );
        })
        .sort((a, b) => {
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
}

export function filterPetFriendlyCafes<
    T extends RankableCafe
>(
    cafes: T[]
): T[]
{
    return cafes
        .filter(
            cafe => cafe.allowsDogs === true
        )
        .sort((a, b) => {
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
}

const byDistance = <T extends RankableCafe>(a: T, b: T) =>
{
    if (a.distanceKm === null)
    {
        return 1;
    }

    if (b.distanceKm === null)
    {
        return -1;
    }

    return a.distanceKm - b.distanceKm;
};

type FoodOptionsSource = Pick<
    RankableCafe,
    'servesVegetarianFood' | 'vegetarianOptions' | 'veganOptions' | 'glutenFreeOptions'
>;

/*
 * Las etiquetas de comida de cada café (tarjetas y mapa). Una no se
 * deduce de otra: "vegano" sin respuestas de "vegetariano" no marca
 * vegetariano.
 */
export function foodOptionFlags(cafe: FoodOptionsSource)
{
    return {
        // Google, o la comunidad.
        hasVegetarianOption:
            cafe.servesVegetarianFood === true ||
            communitySaysYes(cafe.vegetarianOptions),
        // Google no tiene estos dos: solo la comunidad.
        hasVeganOption: communitySaysYes(cafe.veganOptions),
        hasGlutenFreeOption: communitySaysYes(cafe.glutenFreeOptions),
    };
}

/** Veggie (tarjeta del inicio): vegetariano o vegano. */
export function filterVeggieCafes<T extends RankableCafe>(cafes: T[]): T[]
{
    return cafes
        .filter((cafe) =>
        {
            const flags = foodOptionFlags(cafe);
            return flags.hasVegetarianOption || flags.hasVeganOption;
        })
        .sort(byDistance);
}

/** Sin TACC: solo la comunidad (Google no tiene el dato). */
export function filterGlutenFreeCafes<T extends RankableCafe>(cafes: T[]): T[]
{
    return cafes
        .filter((cafe) => foodOptionFlags(cafe).hasGlutenFreeOption)
        .sort(byDistance);
}

export type CafeIntent =
    | 'work'
    | 'study'
    | 'date'
    | 'coffee'
    | 'food'
    | 'pet-friendly'
    | 'veggie'
    | 'gluten-free';

/*
 * Para qué sirve cada café, con las mismas reglas que los filtros de
 * arriba (los reusa, así no se pueden desincronizar). La app lo usa para
 * filtrar por categoría los cafés que ya tiene, sin volver a consultar a
 * Google.
 */
export function cafeIntents<T extends RankableCafe>(cafe: T): CafeIntent[]
{
    const one = [cafe];

    const checks: [CafeIntent, boolean][] = [
        ['work', filterCafesByRecommendation(one, 'work').length > 0],
        ['study', filterCafesByRecommendation(one, 'study').length > 0],
        ['date', filterCafesByRecommendation(one, 'date').length > 0],
        ['coffee', filterCafesByRating(one, 'coffee').length > 0],
        ['food', filterCafesByRating(one, 'food').length > 0],
        ['pet-friendly', filterPetFriendlyCafes(one).length > 0],
        ['veggie', filterVeggieCafes(one).length > 0],
        ['gluten-free', filterGlutenFreeCafes(one).length > 0],
    ];

    return checks.filter(([, matches]) => matches).map(([intent]) => intent);
}
