import { sortReviews } from './sortReviews';

const reviews = [
    { id: 1, rating: 3, createdAt: '2026-11-01T10:00:00Z' },
    { id: 2, rating: 5, createdAt: '2026-10-01T10:00:00Z' },
    { id: 3, rating: 1, createdAt: '2026-11-20T10:00:00Z' },
    { id: 4, rating: 5, createdAt: '2026-11-25T10:00:00Z' },
];

const ids = (list: { id: number }[]) => list.map((review) => review.id);

describe('sortReviews', () =>
{
    it('más recientes: por fecha, sin mirar el puntaje', () =>
    {
        expect(ids(sortReviews(reviews, 'recent'))).toEqual([4, 3, 1, 2]);
    });

    it('mejor puntuadas: 5 ★ primero y, entre iguales, la más nueva', () =>
    {
        expect(ids(sortReviews(reviews, 'best'))).toEqual([4, 2, 1, 3]);
    });

    it('peor puntuadas: 1 ★ primero y, entre iguales, la más nueva', () =>
    {
        expect(ids(sortReviews(reviews, 'worst'))).toEqual([3, 1, 4, 2]);
    });

    it('no modifica la lista original', () =>
    {
        const copy = [...reviews];
        sortReviews(reviews, 'best');
        expect(reviews).toEqual(copy);
    });
});
