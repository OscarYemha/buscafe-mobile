import { ComponentProps } from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

type Props = {
    name: IconName;
    size?: number;
    color?: string;
};

/*
 * Ícono para usar dentro de un <Text> (en lugar de un emoji): se ve igual
 * en todos los teléfonos y toma los colores de la app.
 */
export default function InlineIcon({ name, size = 16, color = '#6B3A22' }: Props)
{
    return <MaterialCommunityIcons name={name} size={size} color={color} />;
}
