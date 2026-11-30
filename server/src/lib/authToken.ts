import jwt from 'jsonwebtoken';

/*
 * Vence a los 30 días, pero la app la renueva cada vez que se abre
 * (GET /users/me devuelve una nueva en RENEWED_TOKEN_HEADER): solo se
 * cierra sola si pasan 30 días sin usarla. Cortarla antes no depende del
 * vencimiento: cada pedido revisa tokenVersion (cambio de contraseña,
 * suspensión, cerrar sesión en todos lados).
 */
export const AUTH_TOKEN_EXPIRES_IN = '30d';
export const RENEWED_TOKEN_HEADER = 'X-Auth-Token';

/*
 * tokenVersion es opcional porque los tokens emitidos antes de agregarlo
 * no lo traen: se toman como versión 0 para no desloguear a nadie.
 */
export type AuthTokenPayload = {
    userId: number;
    tokenVersion?: number;
};

export function getJwtSecret(): string
{
    const jwtSecret = process.env.JWT_SECRET;

    if (!jwtSecret)
    {
        throw new Error('JWT_SECRET no está configurado');
    }

    return jwtSecret;
}

export function signAuthToken(user: {
    id: number;
    tokenVersion: number;
}): string
{
    const payload: AuthTokenPayload = {
        userId: user.id,
        tokenVersion: user.tokenVersion,
    };

    return jwt.sign(payload, getJwtSecret(), {
        expiresIn: AUTH_TOKEN_EXPIRES_IN,
    });
}
