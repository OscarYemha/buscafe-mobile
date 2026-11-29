import type { IconName } from '../components/InlineIcon';

/*
 * Un ícono por concepto, para que se repita igual en el detalle, el
 * formulario de reseña y las etiquetas. (Las tarjetas del inicio siguen
 * con emoji a propósito.)
 */
export const ICONS = {
    // Valoraciones específicas
    coffee: 'coffee',
    food: 'food-croissant',
    service: 'room-service-outline',
    comfort: 'sofa-outline',
    quiet: 'volume-off',

    // Ideal para
    work: 'laptop',
    study: 'book-open-variant',
    date: 'heart-outline',
    people: 'account-multiple',

    // Para trabajar
    wifi: 'wifi',
    powerOutlets: 'power-plug-outline',

    // Opciones de comida
    vegetarian: 'leaf',
    vegan: 'sprout',
    glutenFree: 'barley-off',

    // Datos del café
    hours: 'clock-outline',
    distance: 'map-marker-distance',
    address: 'map-marker-outline',
    dogs: 'dog',
    noDogs: 'dog-side-off',
    phone: 'phone-outline',
    writeReview: 'pencil-outline',
} as const satisfies Record<string, IconName>;
