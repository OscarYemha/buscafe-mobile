/*
 * Fake en memoria del cliente de Prisma para los tests de integración.
 * Implementa solo las operaciones que usan las rutas probadas, con la
 * semántica que importa: unicidad (P2002), updateMany condicional,
 * increment, select e include. Nunca abre una conexión a la base.
 */
import { Prisma } from '../generated/prisma/client.js';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
type Data = Record<string, unknown>;

const uniqueError = (target: string) =>
    new Prisma.PrismaClientKnownRequestError(
        `Unique constraint failed on the fields: (\`${target}\`)`,
        { code: 'P2002', clientVersion: 'fake', meta: { target: [target] } }
    );

const notFoundError = () =>
    new Prisma.PrismaClientKnownRequestError(
        'Record to update not found.',
        { code: 'P2025', clientVersion: 'fake' }
    );

const matches = (row: Row, where: Where): boolean =>
    Object.entries(where).every(([key, condition]) =>
    {
        const value = row[key];

        if (
            condition !== null &&
            typeof condition === 'object' &&
            !(condition instanceof Date)
        )
        {
            const c = condition as { not?: unknown; lt?: number; gte?: Date | number; gt?: Date | number };

            if ('not' in c && value === c.not)
            {
                return false;
            }

            if (c.lt !== undefined && !((value as number) < c.lt))
            {
                return false;
            }

            if (c.gte !== undefined && !(value !== null && value !== undefined && (value as number) >= (c.gte as number)))
            {
                return false;
            }

            if (c.gt !== undefined && !(value !== null && value !== undefined && (value as number) > (c.gt as number)))
            {
                return false;
            }

            return true;
        }

        return value === condition;
    });

const applyData = (row: Row, data: Data) =>
{
    for (const [key, value] of Object.entries(data))
    {
        // Prisma ignora los campos undefined.
        if (value === undefined)
        {
            continue;
        }

        if (
            value !== null &&
            typeof value === 'object' &&
            'increment' in value
        )
        {
            row[key] =
                (row[key] as number) +
                (value as { increment: number }).increment;
        }
        else
        {
            row[key] = value;
        }
    }
};

const pick = (row: Row, select?: Record<string, unknown>): Row =>
{
    if (!select)
    {
        return { ...row };
    }

    return Object.fromEntries(
        Object.entries(select)
            .filter(([, enabled]) => enabled)
            .map(([key]) => [key, row[key]])
    );
};

class Table
{
    rows: Row[] = [];
    private nextId = 1;

    constructor(
        private readonly uniqueFields: string[],
        private readonly defaults: () => Row
    )
    {}

    /*
     * Los IDs no se reinician: los rate limiters por usuario guardan
     * estado durante todo el archivo, y reusar IDs mezclaría usuarios
     * de tests distintos.
     */
    reset()
    {
        this.rows = [];
    }

    find(where: Where): Row | undefined
    {
        return this.rows.find((row) => matches(row, where));
    }

    private checkUnique(candidate: Row, self?: Row)
    {
        for (const field of this.uniqueFields)
        {
            const value = candidate[field];

            if (value === null || value === undefined)
            {
                continue;
            }

            if (this.rows.some((row) => row !== self && row[field] === value))
            {
                throw uniqueError(field);
            }
        }
    }

    insert(data: Data): Row
    {
        const row: Row = {
            id: this.nextId,
            createdAt: new Date(),
            ...this.defaults(),
        };

        applyData(row, data);
        this.checkUnique(row);
        this.nextId++;
        this.rows.push(row);

        return row;
    }

    patch(row: Row, data: Data)
    {
        const next = { ...row };
        applyData(next, data);
        this.checkUnique(next, row);
        Object.assign(row, next);
    }
}

export const db = {
    users: new Table(['email'], () => ({
        emailVerified: false,
        emailVerificationCodeHash: null,
        emailVerificationExpires: null,
        emailVerificationAttempts: 0,
        pendingEmail: null,
        emailChangeCodeHash: null,
        emailChangeCodeExpires: null,
        emailChangeAttempts: 0,
        avatarUrl: null,
        passwordResetCodeHash: null,
        passwordResetCodeExpires: null,
        passwordResetAttempts: 0,
        tokenVersion: 0,
        suspendedUntil: null,
        suspensionCount: 0,
        bannedAt: null,
        reportsCountedSince: null,
        banReviewRequestedAt: null,
    })),
    cafes: new Table(['googlePlaceId'], () => ({})),
    reviews: new Table(['idempotencyKey'], () => ({
        editedAt: null,
        hiddenAt: null,
        coffeeRating: null,
        foodRating: null,
        serviceRating: null,
        comfortRating: null,
        quietRating: null,
        goodForWork: null,
        goodForStudy: null,
        goodForDate: null,
        hasWifi: null,
        hasPowerOutlets: null,
        hasVegetarianOptions: null,
        hasVeganOptions: null,
        hasGlutenFreeOptions: null,
        idempotencyKey: null,
        userId: null,
    })),
    favorites: new Table([], () => ({})),
    reviewReports: new Table([], () => ({})),
    cafeReports: new Table([], () => ({ comment: null, resolvedAt: null, resolution: null })),
    cafeSuggestions: new Table([], () => ({ comment: null, resolvedAt: null, resolution: null, googlePlaceId: null })),
    placeOverrides: new Table([], () => ({ note: null })),
    googleApiUsage: new Table([], () => ({ calls: 0, limitNotifiedAt: null })),

    reset()
    {
        this.users.reset();
        this.cafes.reset();
        this.reviews.reset();
        this.favorites.reset();
        this.reviewReports.reset();
        this.cafeReports.reset();
        this.cafeSuggestions.reset();
        this.placeOverrides.reset();
        this.googleApiUsage.reset();
    },
};

type Args = {
    where?: Where;
    data?: Data;
    select?: Record<string, unknown>;
    include?: Record<string, unknown>;
    create?: Data;
    update?: Data;
};

const withCafe = (row: Row, include?: Record<string, unknown>): Row =>
{
    const cafeInclude = include?.cafe;

    if (!cafeInclude)
    {
        return { ...row };
    }

    const cafe = db.cafes.find({ id: row.cafeId });
    const select =
        typeof cafeInclude === 'object'
            ? (cafeInclude as { select?: Record<string, unknown> }).select
            : undefined;

    return { ...row, cafe: cafe ? pick(cafe, select) : null };
};

// include de reseñas: cafe (con select), user y reports (los que usa el mail de moderación).
const withReviewIncludes = (row: Row, include?: Record<string, unknown>): Row =>
{
    const result = withCafe(row, include);

    if (include?.user)
    {
        const user = row.userId === null ? undefined : db.users.find({ id: row.userId });
        result.user = user ? { name: user.name } : null;
    }

    if (include?.reports)
    {
        result.reports = db.reviewReports.rows
            .filter((report) => report.reviewId === row.id)
            .map((report) => ({ reason: report.reason, createdAt: report.createdAt }));
    }

    return result;
};

export const fakePrisma = {
    // Solo lo usa GET /health (SELECT 1).
    $queryRaw: async () => [{ '?column?': 1 }],
    user: {
        findUnique: async ({ where = {}, select }: Args) =>
        {
            const row = db.users.find(where);
            return row ? pick(row, select) : null;
        },
        create: async ({ data = {}, select }: Args) =>
            pick(db.users.insert(data), select),
        update: async ({ where = {}, data = {}, select }: Args) =>
        {
            const row = db.users.find(where);
            if (!row) throw notFoundError();
            db.users.patch(row, data);
            return pick(row, select);
        },
        updateMany: async ({ where = {}, data = {} }: Args) =>
        {
            const rows = db.users.rows.filter((row) => matches(row, where));
            for (const row of rows) db.users.patch(row, data);
            return { count: rows.length };
        },
        delete: async ({ where = {} }: Args) =>
        {
            const row = db.users.find(where);
            if (!row) throw notFoundError();
            db.users.rows = db.users.rows.filter((r) => r !== row);
            return row;
        },
    },
    cafe: {
        findUnique: async ({ where = {}, select }: Args) =>
        {
            const row = db.cafes.find(where);

            if (!row)
            {
                return null;
            }

            // Solo la forma que usa getCafeStats: select.reviews con where.
            const reviewsSelect = select?.reviews as { where?: Where } | undefined;

            if (reviewsSelect)
            {
                // where de getCafeStats: campos de la reseña más NOT.user.bannedAt.
                const { NOT: notWhere, ...reviewWhere } = (reviewsSelect.where ?? {}) as { NOT?: unknown } & Where;
                const excludesBanned = Boolean(notWhere);

                return {
                    reviews: db.reviews.rows
                        .filter((review) =>
                        {
                            if (review.cafeId !== row.id || !matches(review, reviewWhere))
                            {
                                return false;
                            }

                            const author = review.userId === null
                                ? undefined
                                : db.users.find({ id: review.userId });

                            return !(excludesBanned && author?.bannedAt);
                        })
                        .map((review) => ({ ...review, user: null })),
                };
            }

            return { ...row };
        },
        create: async ({ data = {} }: Args) => ({ ...db.cafes.insert(data) }),
    },
    review: {
        findUnique: async ({ where = {}, include }: Args) =>
        {
            const row = db.reviews.find(where);
            return row ? withReviewIncludes(row, include) : null;
        },
        updateMany: async ({ where = {}, data = {} }: Args) =>
        {
            const rows = db.reviews.rows.filter((row) => matches(row, where));
            for (const row of rows) db.reviews.patch(row, data);
            return { count: rows.length };
        },
        create: async ({ data = {} }: Args) => ({ ...db.reviews.insert(data) }),
        update: async ({ where = {}, data = {} }: Args) =>
        {
            const row = db.reviews.find(where);
            if (!row) throw notFoundError();
            db.reviews.patch(row, data);
            return { ...row };
        },
        delete: async ({ where = {} }: Args) =>
        {
            const row = db.reviews.find(where);
            if (!row) throw notFoundError();
            db.reviews.rows = db.reviews.rows.filter((r) => r !== row);
            db.reviewReports.rows = db.reviewReports.rows.filter((r) => r.reviewId !== row.id);
            return row;
        },
        // Solo orderBy por createdAt (lo que usa GET /users/me/reviews).
        findMany: async ({ where = {}, include, orderBy }: Args & { orderBy?: { createdAt?: 'asc' | 'desc' } }) =>
        {
            const direction = orderBy?.createdAt === 'asc' ? 1 : -1;

            return db.reviews.rows
                .filter((row) => matches(row, where))
                .sort((a, b) =>
                    direction * (
                        (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime() ||
                        (a.id as number) - (b.id as number)
                    )
                )
                .map((row) => withReviewIncludes(row, include));
        },
        count: async ({ where = {} }: Args) =>
            db.reviews.rows.filter((row) => matches(row, where)).length,
        // Solo lo que usa el control de 24 h: filtro por cafe.googlePlaceId,
        // orden por createdAt desc.
        findFirst: async ({ where = {} }: Args) =>
        {
            const { cafe: cafeWhere, ...rest } = where as { cafe?: Where } & Where;

            const rows = db.reviews.rows
                .filter((row) =>
                {
                    if (!matches(row, rest))
                    {
                        return false;
                    }

                    if (!cafeWhere)
                    {
                        return true;
                    }

                    const cafe = db.cafes.find({ id: row.cafeId });
                    return cafe !== undefined && matches(cafe, cafeWhere);
                })
                .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());

            return rows[0] ? { ...rows[0] } : null;
        },
    },
    reviewReport: {
        create: async ({ data = {} }: Args) =>
        {
            // Unicidad compuesta (reviewId, reporterId).
            if (db.reviewReports.find({ reviewId: data.reviewId, reporterId: data.reporterId }))
            {
                throw uniqueError('reviewId,reporterId');
            }

            return { ...db.reviewReports.insert(data) };
        },
        count: async ({ where = {} }: Args) =>
            db.reviewReports.rows.filter((row) => matches(row, where)).length,
        // Solo lo que usa la moderación de perfiles: review.userId, createdAt
        // y distinct por reporterId.
        findMany: async ({ where = {}, distinct }: Args & { distinct?: string[] }) =>
        {
            const { review: reviewWhere, ...rest } = where as { review?: Where } & Where;

            const rows = db.reviewReports.rows.filter((report) =>
            {
                if (!matches(report, rest))
                {
                    return false;
                }

                if (!reviewWhere)
                {
                    return true;
                }

                const review = db.reviews.find({ id: report.reviewId });
                return review !== undefined && matches(review, reviewWhere);
            });

            if (!distinct?.length)
            {
                return rows.map((row) => ({ ...row }));
            }

            const seen = new Set<string>();

            return rows.filter((row) =>
            {
                const key = distinct.map((field) => String(row[field])).join('|');
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            }).map((row) => ({ ...row }));
        },
    },
    cafeReport: {
        create: async ({ data = {} }: Args) =>
        {
            // Unicidad compuesta (googlePlaceId, reporterId).
            if (db.cafeReports.find({ googlePlaceId: data.googlePlaceId, reporterId: data.reporterId }))
            {
                throw uniqueError('googlePlaceId,reporterId');
            }

            return { ...db.cafeReports.insert(data) };
        },
        count: async ({ where = {} }: Args) =>
            db.cafeReports.rows.filter((row) => matches(row, where)).length,
    },
    cafeSuggestion: {
        create: async ({ data = {} }: Args) => ({ ...db.cafeSuggestions.insert(data) }),
    },
    placeOverride: {
        findMany: async () => db.placeOverrides.rows.map((row) => ({ ...row })),
    },
    // Tope diario de Google: `day` es un Date, se compara por valor.
    googleApiUsage: {
        upsert: async ({ where = {}, create = {}, update = {} }: Args) =>
        {
            const day = (where.day as Date).getTime();
            let row = db.googleApiUsage.rows.find((r) => (r.day as Date).getTime() === day);

            if (row)
            {
                db.googleApiUsage.patch(row, update);
            }
            else
            {
                row = db.googleApiUsage.insert(create);
            }

            return { ...row };
        },
        updateMany: async ({ where = {}, data = {} }: Args) =>
        {
            const { day, ...rest } = where as { day: Date } & Where;
            const rows = db.googleApiUsage.rows.filter((r) =>
                (r.day as Date).getTime() === day.getTime() && matches(r, rest)
            );

            rows.forEach((row) => db.googleApiUsage.patch(row, data));

            return { count: rows.length };
        },
    },
    favorite: {
        upsert: async ({ where = {}, create = {}, update = {}, include }: Args) =>
        {
            const key = where.userId_cafeId as { userId: number; cafeId: number };
            let row = db.favorites.find(key);

            if (row)
            {
                db.favorites.patch(row, update);
            }
            else
            {
                row = db.favorites.insert(create);
            }

            return withCafe(row, include);
        },
    },
};
