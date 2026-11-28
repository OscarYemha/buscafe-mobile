import { describe, expect, it } from 'vitest';
import { containsProfanity } from './profanityFilter.js';

describe('containsProfanity', () =>
{
    it.each([
        'El mozo es un boludo',
        'Atienden unos pelotudos',
        'La cajera, una forra',
        'Qué café de mierda',
        'Lpm, tardaron una hora',
        'HIJO DE PUTA el dueño',
        'La concha de tu madre',
        'Sos un imbécil',
        'Un local de maricones',
        'what the fuck',
    ])('detecta "%s"', (text) =>
    {
        expect(containsProfanity(text)).toBe(true);
    });

    it.each([
        ['números en lugar de letras', 'el mozo es un p3lotud0'],
        ['letras repetidas', 'boludooooo'],
        ['signos dentro de la palabra', 'un b.o.l.u.d.o'],
        ['tildes de más', 'mierdá'],
        ['mayúsculas mezcladas', 'BoLuDo'],
        ['signos alrededor', '¡¡boludo!!'],
    ])('detecta trucos: %s', (_case, text) =>
    {
        expect(containsProfanity(text)).toBe(true);
    });

    it.each([
        'Excelente café y muy buena atención',
        'Usé la computadora toda la tarde, hay buen Wi-Fi',
        'El pedido llegó retrasado pero estaba rico',
        'Pedí una bolita de helado con el café',
        'Disputa de precios con el local de al lado',
        'Las medialunas son una delicia',
        'Me encantó la torta de ricota',
        'Ideal para estudiar, muy tranquilo',
        'El cortado estaba tibio',
        'Concha marina pintada en la pared, muy lindo',
        'Decoran con la concha de mar más grande que vi',
        'Lo atendió un señor muy amable que se llama Diego',
    ])('deja pasar "%s"', (text) =>
    {
        expect(containsProfanity(text)).toBe(false);
    });

    it('deja pasar nombres comunes', () =>
    {
        for (const name of ['Oscar', 'María José', 'Putin', 'Concepción', 'Ana Forte'])
        {
            expect(containsProfanity(name)).toBe(false);
        }
    });
});
