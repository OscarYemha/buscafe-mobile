import { RequestHandler, Router } from "express";
import prisma from "../lib/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import bcrypt from 'bcrypt';
import { RENEWED_TOKEN_HEADER, signAuthToken } from '../lib/authToken.js';
import {
    AuthenticatedRequest,
    requireAuth
} from "../middleware/auth.js";
import {
    sendEmailChangeVerification,
    sendPasswordResetEmail,
    sendVerificationEmail
} from '../services/email.js';
import {
    consumeVerificationCode,
    issueVerificationCode,
    TOO_MANY_ATTEMPTS_MESSAGE,
} from '../services/verificationCodes.js';
import { createAuthRateLimiters } from '../middleware/rateLimit.js';
import multer from 'multer';
import { supabase } from '../lib/supabase.js';
import {
    getAvatarBucket,
    deleteAllUserAvatars,
    deletePreviousAvatar,
} from '../services/avatarStorage.js';
import { randomUUID } from 'node:crypto';
import { PROFANITY_NAME_MESSAGE, rejectsProfanity } from '../services/profanityFilter.js';
import { accountBlockMessage } from '../services/userModeration.js';

const router = Router();
const limits = createAuthRateLimiters();

const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
    },
    fileFilter: (
        _req,
        file,
        callback
    ) => {
        const allowedMimeTypes = [
            'image/jpeg',
            'image/png',
            'image/webp',
        ];

        if (
            !allowedMimeTypes.includes(
                file.mimetype
            )
        )
        {
            callback(new InvalidImageFormatError());

            return;
        }

        callback(null, true);
    },
});

class InvalidImageFormatError extends Error
{
    constructor()
    {
        super('Formato de imagen no permitido. Usá JPG, PNG o WebP.');
        this.name = 'InvalidImageFormatError';
    }
}

/*
 * Sube el archivo "avatar" a memoria. Un formato inválido o una imagen de
 * más de 5 MB responden 400 con un mensaje claro (antes caían en el
 * manejador genérico de Express como un 500).
 */
const receiveAvatar: RequestHandler = (req, res, next) =>
{
    avatarUpload.single('avatar')(req, res, (error: unknown) =>
    {
        if (!error)
        {
            next();
            return;
        }

        if (error instanceof InvalidImageFormatError)
        {
            res.status(400).json({ error: error.message });
            return;
        }

        if (
            error instanceof multer.MulterError &&
            error.code === 'LIMIT_FILE_SIZE'
        )
        {
            res.status(400).json({ error: 'La imagen supera los 5 MB.' });
            return;
        }

        next(error);
    });
};

router.get(
    '/me',
    requireAuth,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            const user = 
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        avatarUrl: true,
                        tokenVersion: true,
                    },
                });

            if (!user)
            {
                return res.status(401).json({
                    error: 'Usuario no encontrado',
                });
            }

            const { tokenVersion, ...profile } = user;

            // La app llama acá al abrirse: renovar la sesión (ver authToken.ts).
            // Va en un encabezado para que el cuerpo siga igual.
            res.set(RENEWED_TOKEN_HEADER, signAuthToken({ id: user.id, tokenVersion }));

            return res.json(profile);
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error: 'No se pudo obtener el usuario',
            });
        }
    }
);

/*
 * Reseñas del usuario, de la más nueva a la más vieja, con los datos del
 * café para mostrarlas en "Mis reseñas". Se arma la respuesta campo por
 * campo para no exponer datos internos de la reseña.
 */
router.get(
    '/me/reviews',
    requireAuth,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        const userId = req.userId;

        if (!userId)
        {
            return res.status(401).json({
                error: 'Autenticación requerida',
            });
        }

        const reviews = await prisma.review.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            include: {
                cafe: {
                    select: {
                        googlePlaceId: true,
                        name: true,
                        address: true,
                    },
                },
            },
        });

        return res.json({
            // Todo lo que se puede editar, para precargar el formulario.
            reviews: reviews.map((review) => ({
                id: review.id,
                rating: review.rating,
                comment: review.comment,
                createdAt: review.createdAt,
                editedAt: review.editedAt,
                // Oculta por denuncias: su autor la ve como "En revisión".
                hiddenAt: review.hiddenAt,
                coffeeRating: review.coffeeRating,
                foodRating: review.foodRating,
                serviceRating: review.serviceRating,
                comfortRating: review.comfortRating,
                quietRating: review.quietRating,
                goodForWork: review.goodForWork,
                goodForStudy: review.goodForStudy,
                goodForDate: review.goodForDate,
                hasWifi: review.hasWifi,
                hasPowerOutlets: review.hasPowerOutlets,
                hasVegetarianOptions: review.hasVegetarianOptions,
                hasVeganOptions: review.hasVeganOptions,
                hasGlutenFreeOptions: review.hasGlutenFreeOptions,
                cafe: review.cafe,
            })),
        });
    }
);

router.patch(
    '/me',
    requireAuth,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;
            const { name } = req.body;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            if (
                typeof name !== 'string' ||
                !name.trim()
            )
            {
                return res.status(400).json({
                    error: 'El nombre es obligatorio',
                });
            }

            const normalizedName =
                name.trim();

            if (normalizedName.length > 100)
            {
                return res.status(400).json({
                    error: 'El nombre es demasiado largo',
                });
            }

            if (rejectsProfanity(normalizedName, 'nombre'))
            {
                return res.status(400).json({
                    error: PROFANITY_NAME_MESSAGE,
                });
            }

            const user =
                await prisma.user.update({
                    where: {
                        id: userId,
                    },
                    data: {
                        name: normalizedName,
                    },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        avatarUrl: true,
                    },
                });

            return res.json(user);
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error: 'No se pudo actualizar el perfil',
            });
        }
    }
);

router.patch(
    '/me/password',
    requireAuth,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;

            const {
                currentPassword,
                newPassword,
            } = req.body;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            if (
                typeof currentPassword !== 'string' ||
                currentPassword === '' ||
                typeof newPassword !== 'string'
            )
            {
                return res.status(400).json({
                    error:
                        'La contraseña actual y la nueva son obligatorias',
                });
            }

            if (newPassword.length < 8)
            {
                return res.status(400).json({
                    error:
                        'La nueva contraseña debe tener al menos 8 caracteres',
                });
            }

            if (currentPassword === newPassword)
            {
                return res.status(400).json({
                    error:
                        'La nueva contraseña debe ser diferente a la actual',
                });
            }

            const user =
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        passwordHash: true,
                    },
                });

            if (!user)
            {
                return res.status(404).json({
                    error: 'Usuario no encontrado',
                });
            }

            const currentPasswordIsValid =
                await bcrypt.compare(
                    currentPassword,
                    user.passwordHash
                );

            if (!currentPasswordIsValid)
            {
                return res.status(403).json({
                    error:
                        'La contraseña actual es incorrecta',
                });
            }

            const newPasswordHash =
                await bcrypt.hash(
                    newPassword,
                    10
                );

            const updatedUser =
                await prisma.user.update({
                    where: {
                        id: userId,
                    },
                    data: {
                        passwordHash:
                            newPasswordHash,
                        tokenVersion: { increment: 1 },
                    },
                    select: {
                        id: true,
                        tokenVersion: true,
                    },
                });

            return res.json({
                message:
                    'Contraseña actualizada correctamente',
                token: signAuthToken(updatedUser),
            });
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error:
                    'No se pudo actualizar la contraseña',
            });
        }
    }
);

router.delete(
    '/me',
    requireAuth,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;
            const { password } = req.body;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            if (
                typeof password !== 'string' ||
                password === ''
            )
            {
                return res.status(400).json({
                    error:
                        'La contraseña actual es obligatoria',
                });
            }

            const user =
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        passwordHash: true,
                        avatarUrl: true,
                    },
                });

            if (!user)
            {
                return res.status(404).json({
                    error: 'Usuario no encontrado',
                });
            }

            const passwordIsValid =
                await bcrypt.compare(
                    password,
                    user.passwordHash
                );

            if (!passwordIsValid)
            {
                return res.status(403).json({
                    error:
                        'La contraseña actual es incorrecta',
                });
            }

            await prisma.user.delete({
                where: {
                    id: userId,
                },
            });

            // Todas las fotos del usuario, no solo la actual: las subidas
            // desde "editar perfil" tienen nombres al azar.
            await deleteAllUserAvatars(userId);

            return res.json({
                message:
                    'Cuenta eliminada correctamente',
            });
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error:
                    'No se pudo eliminar la cuenta',
            });
        }
    }
);

router.post(
    '/me/email-change',
    limits.emailChangeByIp,
    requireAuth,
    limits.emailChangeByUser,
    limits.emailChangeByTargetEmail,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;
            const { email } = req.body;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            if (
                typeof email !== 'string' ||
                !email.trim()
            )
            {
                return res.status(400).json({
                    error: 'El nuevo email es obligatorio',
                });
            }

            const normalizedEmail =
                email.trim().toLowerCase();

            const currentUser =
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        email: true,
                    },
                });

            if (!currentUser)
            {
                return res.status(404).json({
                    error: 'Usuario no encontrado',
                });
            }

            if (
                currentUser.email.toLowerCase() ===
                normalizedEmail
            )
            {
                return res.status(400).json({
                    error:
                        'El nuevo email debe ser diferente al actual',
                });
            }

            const existingUser =
                await prisma.user.findUnique({
                    where: {
                        email: normalizedEmail,
                    },
                    select: {
                        id: true,
                    },
                });

            if (existingUser)
            {
                return res.status(409).json({
                    error:
                        'Ese email ya está asociado a otra cuenta',
                });
            }

            const code =
                await issueVerificationCode(
                    'email-change',
                    userId,
                    {
                        pendingEmail:
                            normalizedEmail,
                    }
                );

            await sendEmailChangeVerification(
                normalizedEmail,
                code
            );

            return res.json({
                message:
                    'Código de verificación enviado',
            });
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error:
                    'No se pudo iniciar el cambio de email',
            });
        }
    }
);

router.post(
    '/me/email-change/verify',
    limits.emailChangeVerifyByIp,
    requireAuth,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;
            const { code } = req.body;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            if (
                typeof code !== 'string' ||
                !/^\d{6}$/.test(code)
            )
            {
                return res.status(400).json({
                    error:
                        'El código debe tener 6 dígitos',
                });
            }

            const user =
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        pendingEmail: true,
                    },
                });

            if (!user || !user.pendingEmail)
            {
                return res.status(400).json({
                    error:
                        'No hay un cambio de email pendiente',
                });
            }

            const existingUser =
                await prisma.user.findUnique({
                    where: {
                        email: user.pendingEmail,
                    },
                    select: {
                        id: true,
                    },
                });

            if (
                existingUser &&
                existingUser.id !== userId
            )
            {
                return res.status(409).json({
                    error:
                        'Ese email ya está asociado a otra cuenta',
                });
            }

            const result =
                await consumeVerificationCode(
                    'email-change',
                    userId,
                    code,
                    (pendingEmail) => ({
                        ...(pendingEmail
                            ? { email: pendingEmail }
                            : {}),
                        pendingEmail: null,
                    })
                );

            switch (result.status)
            {
                case 'ok':
                    break;
                case 'locked':
                    return res.status(429).json({
                        error: TOO_MANY_ATTEMPTS_MESSAGE,
                    });
                case 'expired':
                    return res.status(400).json({
                        error:
                            'El código de verificación venció',
                    });
                case 'invalid':
                    return res.status(400).json({
                        error:
                            'El código de verificación es incorrecto',
                    });
                case 'missing':
                    return res.status(400).json({
                        error:
                            'No hay un cambio de email pendiente',
                    });
            }

            const updatedUser =
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        avatarUrl: true,
                    },
                });

            return res.json(updatedUser);
        }
        catch (error)
        {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            )
            {
                return res.status(409).json({
                    error:
                        'Ese email ya está asociado a otra cuenta',
                });
            }

            console.error(error);

            return res.status(500).json({
                error:
                    'No se pudo confirmar el cambio de email',
            });
        }
    }
);

router.patch(
    '/me/profile',
    requireAuth,
    receiveAvatar,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        const userId = req.userId;
        const file = req.file;
        let newAvatarPath: string | null = null;

        try
        {
            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            const { name } = req.body;

            if (
                typeof name !== 'string' ||
                !name.trim()
            )
            {
                return res.status(400).json({
                    error: 'El nombre es obligatorio',
                });
            }

            const normalizedName = name.trim();

            if (normalizedName.length > 100)
            {
                return res.status(400).json({
                    error: 'El nombre es demasiado largo',
                });
            }

            if (rejectsProfanity(normalizedName, 'nombre'))
            {
                return res.status(400).json({
                    error: PROFANITY_NAME_MESSAGE,
                });
            }

            const previousUser =
                await prisma.user.findUnique({
                    where: {
                        id: userId,
                    },
                    select: {
                        avatarUrl: true,
                    },
                });

            if (!previousUser)
            {
                return res.status(404).json({
                    error: 'Usuario no encontrado',
                });
            }

            let newAvatarUrl: string | undefined;

            if (file)
            {
                const extension =
                    file.mimetype === 'image/png'
                        ? 'png'
                        : file.mimetype === 'image/webp'
                            ? 'webp'
                            : 'jpg';

                newAvatarPath =
                    `users/${userId}/${randomUUID()}.${extension}`;

                const {
                    error: uploadError,
                } = await supabase.storage
                    .from(getAvatarBucket())
                    .upload(
                        newAvatarPath,
                        file.buffer,
                        {
                            contentType: file.mimetype,
                            upsert: false,
                        }
                    );

                if (uploadError)
                {
                    console.error(uploadError);

                    return res.status(500).json({
                        error: 'No se pudo subir la imagen',
                    });
                }

                const {
                    data: publicUrlData,
                } = supabase.storage
                    .from(getAvatarBucket())
                    .getPublicUrl(newAvatarPath);

                newAvatarUrl = publicUrlData.publicUrl;
            }

            const updatedUser =
                await prisma.user.update({
                    where: {
                        id: userId,
                    },
                    data: {
                        name: normalizedName,
                        ...(newAvatarUrl
                            ? { avatarUrl: newAvatarUrl }
                            : {}),
                    },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        avatarUrl: true,
                    },
                });

            if (newAvatarPath)
            {
                await deletePreviousAvatar(
                    userId,
                    previousUser.avatarUrl,
                    newAvatarPath
                );
            }

            newAvatarPath = null;

            return res.json(updatedUser);
        }
        catch (error)
        {
            console.error(error);

            if (newAvatarPath)
            {
                const {
                    error: cleanupError,
                } = await supabase.storage
                    .from(getAvatarBucket())
                    .remove([newAvatarPath]);

                if (cleanupError)
                {
                    console.error(
                        'No se pudo limpiar la imagen nueva:',
                        cleanupError
                    );
                }
            }

            return res.status(500).json({
                error: 'No se pudo actualizar el perfil',
            });
        }
    }
);

router.patch(
    '/me/avatar',
    requireAuth,
    receiveAvatar,
    async (
        req: AuthenticatedRequest,
        res
    ) => {
        try
        {
            const userId = req.userId;
            const file = req.file;

            if (!userId)
            {
                return res.status(401).json({
                    error: 'Autenticación requerida',
                });
            }

            if (!file)
            {
                return res.status(400).json({
                    error: 'No se recibió ninguna imagen',
                });
            }

            const extension =
                file.mimetype === 'image/png'
                    ? 'png'
                    : file.mimetype === 'image/webp'
                        ? 'webp'
                        : 'jpg';

            const filePath =
                `users/${userId}/avatar.${extension}`;

            const previousUser =
                await prisma.user.findUnique({
                    where: { id: userId },
                    select: { avatarUrl: true },
                });

            const {
                error: uploadError,
            } = await supabase.storage
                .from(getAvatarBucket())
                .upload(
                    filePath,
                    file.buffer,
                    {
                        contentType: file.mimetype,
                        upsert: true,
                    }
                );

            if (uploadError)
            {
                console.error(uploadError);

                return res.status(500).json({
                    error: 'No se pudo subir la imagen',
                });
            }

            const {
                data: publicUrlData,
            } = supabase.storage
                .from(getAvatarBucket())
                .getPublicUrl(filePath);

            const avatarUrl =
                `${publicUrlData.publicUrl}?v=${Date.now()}`;

            const user =
                await prisma.user.update({
                    where: {
                        id: userId,
                    },
                    data: {
                        avatarUrl,
                    },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        avatarUrl: true,
                    },
                });

            // Si antes era avatar.jpg y ahora avatar.png, no dejar la vieja.
            await deletePreviousAvatar(
                userId,
                previousUser?.avatarUrl,
                filePath
            );

            return res.json(user);
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error: 'No se pudo actualizar la foto de perfil',
            });
        }
    }
);


const isValidEmail = (email: string): boolean => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

router.post('/', limits.registerByIp, async (req, res) => {
    try 
    {
        const {
            name,
            email,
            password,
        } = req.body;

        if (
            typeof name !== 'string' ||
            name.trim() === '' ||
            typeof email !== 'string' ||
            email.trim() === '' ||
            !isValidEmail(email.trim()) ||
            typeof password !== 'string' ||
            password.trim().length < 8
        ) {
            return res.status(400).json({
                error: 'Los datos del usuario son inválidos',
            });
        }

        if (rejectsProfanity(name, 'nombre'))
        {
            return res.status(400).json({
                error: PROFANITY_NAME_MESSAGE,
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);

        const user = await prisma.user.create({
            data: {
                name: name.trim(),
                email: email.trim().toLowerCase(),
                passwordHash,
            },
            select: {
                id: true,
                name: true,
                email: true,
                createdAt: true,
            },
        });

        try
        {
            /*
             * El hash del código incluye el id del usuario,
             * así que se emite después de crearlo.
             */
            const verificationCode =
                await issueVerificationCode(
                    'email-verification',
                    user.id
                );

            await sendVerificationEmail(
                user.email,
                verificationCode
            );
        }
        catch (error)
        {
            await prisma.user.delete({
                where: {
                    id: user.id,
                },
            });

            throw error;
        }

        return res.status(201).json({
            requiresEmailVerification: true,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
            },
        });
    } 
    catch (error) 
    {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
        ) {
            return res.status(409).json({
                error: 'Ya existe un usuario con ese email',
            });
        }

        console.error(error);

        return res.status(500).json({
            error: 'No se pudo crear el usuario',
        });
    }
});

router.post(
    '/resend-verification',
    limits.resendVerificationByIp,
    limits.resendVerificationByEmail,
    async (req, res) => {
    try
    {
        const {
            email,
        } = req.body;

        if (
            typeof email !== 'string' ||
            email.trim() === '' ||
            !isValidEmail(email.trim())
        )
        {
            return res.status(400).json({
                error: 'Email inválido',
            });
        }

        const user =
            await prisma.user.findUnique({
                where: {
                    email:
                        email.trim().toLowerCase(),
                },
            });

        if (!user)
        {
            return res.status(404).json({
                error: 'Usuario no encontrado',
            });
        }

        if (user.emailVerified)
        {
            return res.status(400).json({
                error: 'El email ya está verificado',
            });
        }

        const verificationCode =
            await issueVerificationCode(
                'email-verification',
                user.id
            );

        await sendVerificationEmail(
            user.email,
            verificationCode
        );

        return res.json({
            message:
                'Código de verificación reenviado',
        });
    }
    catch (error)
    {
        console.error(error);

        return res.status(500).json({
            error:
                'No se pudo reenviar el código de verificación',
        });
    }
});

router.post('/verify-email', limits.verifyEmailByIp, async (req, res) => {
    try
    {
        const {
            email,
            code,
        } = req.body;

        if (
            typeof email !== 'string' ||
            email.trim() === '' ||
            typeof code !== 'string' ||
            !/^\d{6}$/.test(code)
        )
        {
            return res.status(400).json({
                error: 'Email o código de verificación inválido',
            });
        }

        const user =
            await prisma.user.findUnique({
                where: {
                    email:
                        email.trim().toLowerCase(),
                },
            });

        if (!user)
        {
            return res.status(400).json({
                error: 'Código de verificación inválido',
            });
        }

        const result =
            await consumeVerificationCode(
                'email-verification',
                user.id,
                code,
                () => ({
                    emailVerified: true,
                })
            );

        if (result.status === 'locked')
        {
            return res.status(429).json({
                error: TOO_MANY_ATTEMPTS_MESSAGE,
            });
        }

        if (result.status !== 'ok')
        {
            return res.status(400).json({
                error: 'El código de verificación es inválido o venció',
            });
        }

        const verifiedUser = {
            id: user.id,
            name: user.name,
            email: user.email,
        };

        const token = signAuthToken(user);

        return res.json({
            token,
            user: verifiedUser,
        });
    }
    catch (error)
    {
        console.error(error);

        return res.status(500).json({
            error: 'No se pudo verificar el email',
        });
    }
});

router.post(
    '/password-reset/request',
    limits.passwordResetRequestByIp,
    limits.passwordResetRequestByEmail,
    async (req, res) => {
        try
        {
            const { email } = req.body;

            if (
                typeof email !== 'string' ||
                email.trim() === '' ||
                !isValidEmail(email.trim())
            )
            {
                return res.status(400).json({
                    error: 'Email inválido',
                });
            }

            const normalizedEmail =
                email.trim().toLowerCase();

            const user =
                await prisma.user.findUnique({
                    where: {
                        email: normalizedEmail,
                    },
                });

            /*
             * Respondemos igual aunque el usuario
             * no exista para no revelar qué emails
             * están registrados.
             */
            if (!user)
            {
                return res.json({
                    message:
                        'Si existe una cuenta asociada a ese email, recibirás un código para restablecer tu contraseña.',
                });
            }

            const code =
                await issueVerificationCode(
                    'password-reset',
                    user.id
                );

            await sendPasswordResetEmail(
                user.email,
                code
            );

            return res.json({
                message:
                    'Si existe una cuenta asociada a ese email, recibirás un código para restablecer tu contraseña.',
            });
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error:
                    'No se pudo iniciar la recuperación de contraseña',
            });
        }
    }
);

router.post(
    '/password-reset/confirm',
    limits.passwordResetConfirmByIp,
    async (req, res) => {
        try
        {
            const {
                email,
                code,
                newPassword,
            } = req.body;

            if (
                typeof email !== 'string' ||
                email.trim() === '' ||
                !isValidEmail(email.trim()) ||
                typeof code !== 'string' ||
                !/^\d{6}$/.test(code) ||
                typeof newPassword !== 'string' ||
                newPassword.length < 8
            )
            {
                return res.status(400).json({
                    error:
                        'Los datos para restablecer la contraseña son inválidos',
                });
            }

            const normalizedEmail =
                email.trim().toLowerCase();

            const user =
                await prisma.user.findUnique({
                    where: {
                        email: normalizedEmail,
                    },
                });

            if (!user)
            {
                return res.status(400).json({
                    error:
                        'El código es inválido o venció',
                });
            }

            const result =
                await consumeVerificationCode(
                    'password-reset',
                    user.id,
                    code,
                    async () => ({
                        passwordHash:
                            await bcrypt.hash(
                                newPassword,
                                10
                            ),
                        tokenVersion: { increment: 1 },
                    })
                );

            if (result.status === 'locked')
            {
                return res.status(429).json({
                    error: TOO_MANY_ATTEMPTS_MESSAGE,
                });
            }

            if (result.status !== 'ok')
            {
                return res.status(400).json({
                    error:
                        'El código es inválido o venció',
                });
            }

            return res.json({
                message:
                    'Contraseña restablecida correctamente',
            });
        }
        catch (error)
        {
            console.error(error);

            return res.status(500).json({
                error:
                    'No se pudo restablecer la contraseña',
            });
        }
    }
);

router.post(
    '/login',
    limits.loginByIp,
    limits.loginByEmail,
    async (req, res) => {
    try
    {
        const {
            email,
            password
        } = req.body;

        if (
            typeof email !== 'string' ||
            email.trim() === '' ||
            typeof password !== 'string' ||
            password === ''
        )
        {
            return res.status(400).json({
                error: 'Email y contraseña son obligatorios',
            });
        }

        const user = await prisma.user.findUnique({
            where: {
                email: email.trim().toLowerCase(),
            },
        });

        if (!user)
        {
            return res.status(401).json({
                error: 'Email o contraseña incorrectos',
            });
        }

        const passwordIsValid = await bcrypt.compare(
            password,
            user.passwordHash
        );

        if (!passwordIsValid)
        {
            return res.status(401).json({
                error: 'Email o contraseña incorrectos',
            });
        }

        // Después de validar la contraseña: no revela el estado de cuentas ajenas.
        const blockMessage = accountBlockMessage(user);

        if (blockMessage)
        {
            return res.status(403).json({
                error: blockMessage,
                accountSuspended: true,
            });
        }

        if (!user.emailVerified)
        {
            return res.status(403).json({
                error: 'Tenés que verificar tu email antes de iniciar sesión',
                requiresEmailVerification: true,
            });
        }

        const token = signAuthToken(user);

        return res.json({
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                avatarUrl: user.avatarUrl,
            },
        });
    }
    catch (error)
    {
        console.error(error);

        return res.status(500).json({
            error: 'No se pudo iniciar sesión',
        });
    }
});

export default router;