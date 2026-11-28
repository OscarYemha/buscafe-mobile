import { CafeIntent } from '../types/CafeIntent';

export type CafeIntentOption = {
  id: CafeIntent;
  icon: string;
  label: string;
  description: string;
  /*
   * Mensaje cuando no hay resultados, para las que usan datos de Google:
   * ahí no tiene sentido invitar a contarlo en la reseña. Las demás
   * dependen de la comunidad y usan el mensaje general (ver ResultsScreen).
   */
  googleEmptyText?: string;
};

export const cafeIntents: CafeIntentOption[] = [
  {
    id: 'work',
    icon: '💻',
    label: 'Trabajar',
    description: 'trabajar',
  },
  {
    id: 'date',
    icon: '❤️',
    label: 'Una cita',
    description: 'una cita',
  },
  {
    id: 'study',
    icon: '📚',
    label: 'Estudiar',
    description: 'estudiar',
  },
  {
    id: 'coffee',
    icon: '☕',
    label: 'Buen café',
    description: 'disfrutar un buen café',
  },
  {
    id: 'pet-friendly',
    icon: '🐕',
    label: 'Pet friendly',
    description: 'ir con mascota',
    googleEmptyText: 'No encontramos cafeterías cerca que acepten mascotas.',
  },
  {
    id: 'food',
    icon: '🍰',
    label: 'Cosas ricas',
    description: 'comer cosas ricas',
  },
  {
    id: 'veggie',
    icon: '🌱',
    label: 'Veggie',
    description: 'comer veggie',
    googleEmptyText: 'No encontramos cafeterías cerca con opciones vegetarianas o veganas.',
  },
  {
    id: 'gluten-free',
    icon: '🌾',
    label: 'Sin TACC',
    description: 'comer sin TACC',
  },
];