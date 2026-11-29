/*
 * Filtro de lenguaje ofensivo para reseñas y nombres de usuario.
 *
 * Primera barrera, no la única: frena insultos y términos discriminatorios
 * evidentes. Lo que se escape lo cubren las denuncias de la comunidad.
 *
 * Cómo compara:
 * - Normaliza: minúsculas, sin tildes, números y símbolos típicos pasados
 *   a letras ("p3lotud0" → "pelotudo") y letras repetidas colapsadas
 *   ("boludooo" → "boludo").
 * - Compara palabras enteras, separadas por espacios: "computadora" no
 *   coincide con "puta". Los signos dentro de una palabra se ignoran,
 *   así "b.o.l.u.d.o" también se detecta.
 *
 * Al agregar palabras: evitar las que tengan un uso inocente frecuente en
 * una reseña de café ("retrasado" = el pedido llegó tarde, "bolita" de
 * helado, "paragua"). Agregar un test por cada caso nuevo.
 */

/** Palabras que terminan en o/a y se usan en los cuatro géneros y números. */
const GENDERED_STEMS = [
    'boludo',
    'pelotudo',
    'forro',
    'conchudo',
    'culiado',
    'culiao',
    'mogolico',
    'trolo',
    'puto',
    'idiota',
    'estupido',
    'tarado',
];

/** Palabras sueltas, tal cual (más sus plurales con -s / -es). */
const WORDS = [
    'puta',
    'putita',
    'putito',
    'mierda',
    'garcha',
    'chota',
    'pija',
    'verga',
    'orto',
    'imbecil',
    'maricon',
    'marica',
    'sudaca',
    'conchetumadre',
    'conchatumadre',
    // Abreviaturas
    'hdp',
    'lpm',
    'ctm',
    'ptm',
    'lpqtp',
    'lpmqtp',
    // Inglés
    'fuck',
    'fucking',
    'shit',
    'bitch',
];

/** Frases de varias palabras (ya normalizadas). */
const PHRASES = [
    'concha de tu madre',
    'concha tu madre',
    'hijo de puta',
];

const LEET: Record<string, string> = {
    '0': 'o',
    '1': 'i',
    '3': 'e',
    '4': 'a',
    '5': 's',
    '7': 't',
    '@': 'a',
    '$': 's',
};

const collapseRepeats = (word: string) => word.replace(/(.)\1+/g, '$1');

function normalizeToken(token: string): string
{
    const replaced = [...token]
        .map((char) => LEET[char] ?? char)
        .join('');

    return collapseRepeats(
        replaced
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/[^a-zñ]/g, '')
    );
}

export function normalizeText(text: string): string[]
{
    return text
        .toLowerCase()
        .split(/\s+/)
        .map(normalizeToken)
        .filter(Boolean);
}

const genderedVariants = (stem: string) =>
{
    const base = stem.slice(0, -1);
    return ['o', 'a', 'os', 'as'].map((ending) => base + ending);
};

const BLOCKED = new Set(
    [
        ...GENDERED_STEMS.flatMap(genderedVariants),
        ...WORDS.flatMap((word) => [word, `${word}s`, `${word}es`]),
    ].map(collapseRepeats)
);

const BLOCKED_PHRASES = PHRASES.map((phrase) =>
    normalizeText(phrase).join(' ')
);

/** La palabra o frase de la lista que aparece en el texto (normalizada), o null. */
export function findProfanity(text: string): string | null
{
    const tokens = normalizeText(text);

    const word = tokens.find((token) => BLOCKED.has(token));

    if (word)
    {
        return word;
    }

    // Con espacios alrededor, para comparar solo frases enteras.
    const joined = ` ${tokens.join(' ')} `;

    return BLOCKED_PHRASES.find((phrase) => joined.includes(` ${phrase} `)) ?? null;
}

export function containsProfanity(text: string): boolean
{
    return findProfanity(text) !== null;
}

export type FilterContext =
    | 'reseña nueva'
    | 'edición de reseña'
    | 'nombre'
    | 'reporte de cafetería'
    | 'sugerencia de cafetería';

/*
 * Para usar en las rutas: además de decidir, deja en el log qué palabra
 * de la lista lo disparó y dónde, para detectar si el filtro bloquea de
 * más. A propósito no se loguea el texto completo ni quién lo escribió.
 */
export function rejectsProfanity(text: string, context: FilterContext): boolean
{
    const match = findProfanity(text);

    if (match === null)
    {
        return false;
    }

    console.info(`Filtro de lenguaje: "${match}" en ${context}`);

    return true;
}

export const PROFANITY_REVIEW_MESSAGE =
    'Tu reseña tiene lenguaje que no está permitido. Revisala y probá de nuevo.';

export const PROFANITY_MESSAGE =
    'Tu mensaje tiene lenguaje que no está permitido. Revisalo y probá de nuevo.';

export const PROFANITY_NAME_MESSAGE =
    'Ese nombre tiene lenguaje que no está permitido. Probá con otro.';
