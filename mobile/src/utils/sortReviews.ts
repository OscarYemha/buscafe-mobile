export type ReviewOrder = 'recent' | 'best' | 'worst';

type SortableReview = {
    rating: number;
    createdAt: string;
};

const byDateDesc = (a: SortableReview, b: SortableReview) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();

/*
 * Ordena sin esconder ninguna:
 * - recent: la más nueva primero.
 * - best: 5 ★ primero; entre iguales, la más nueva.
 * - worst: 1 ★ primero; entre iguales, la más nueva.
 * Usa el puntaje general (no los específicos de café, comida...).
 */
export function sortReviews<T extends SortableReview>(reviews: T[], order: ReviewOrder): T[]
{
    return [...reviews].sort((a, b) =>
    {
        if (order === 'best' && a.rating !== b.rating)
        {
            return b.rating - a.rating;
        }

        if (order === 'worst' && a.rating !== b.rating)
        {
            return a.rating - b.rating;
        }

        return byDateDesc(a, b);
    });
}
