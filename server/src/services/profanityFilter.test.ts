import { describe, expect, it, vi } from 'vitest';
import { containsProfanity, findProfanity, rejectsProfanity } from './profanityFilter.js';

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

describe('findProfanity', () =>
{
    it('devuelve la palabra de la lista normalizada', () =>
    {
        expect(findProfanity('Atiende un P3LOTUD0!!')).toBe('pelotudo');
        expect(findProfanity('hijo de puta')).toBe('puta');
        expect(findProfanity('Concha de tu madre')).toBe('concha de tu madre');
        expect(findProfanity('Muy rico todo')).toBeNull();
    });
});

describe('rejectsProfanity', () =>
{
    it('loguea la palabra y el contexto, pero no el texto completo', () =>
    {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});

        expect(rejectsProfanity('Mi reseña secreta: el mozo es un boludo', 'reseña nueva')).toBe(true);
        expect(info).toHaveBeenCalledTimes(1);

        const logged = String(info.mock.calls[0]?.[0]);
        expect(logged).toBe('Filtro de lenguaje: "boludo" en reseña nueva');
        expect(logged).not.toContain('secreta');

        info.mockRestore();
    });

    it('sin palabras de la lista no loguea nada', () =>
    {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});

        expect(rejectsProfanity('Excelente café', 'nombre')).toBe(false);
        expect(info).not.toHaveBeenCalled();

        info.mockRestore();
    });
});
