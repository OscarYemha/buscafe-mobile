import type { IconName } from '../components/InlineIcon';

/*
 * Íconos de las etiquetas de comida (tarjetas y mapa). El detalle y el
 * formulario de reseña usan emoji a propósito: les dan más color.
 */
export const ICONS = {
    vegetarian: 'leaf',
    vegan: 'sprout',
    glutenFree: 'barley-off',
} as const satisfies Record<string, IconName>;
