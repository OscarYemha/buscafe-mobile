import { StyleSheet, Text, View } from 'react-native';

/** Lo que hace falta de un café para decidir las etiquetas. */
export type FoodBadgesSource = {
    servesVegetarianFood: boolean | null;
    // Los decide el server (Google y/o comunidad). Opcionales: el server
    // viejo no los manda.
    hasVegetarianOption?: boolean;
    hasVeganOption?: boolean;
    hasGlutenFreeOption?: boolean;
};

export type FoodBadgeKey = 'vegetarian' | 'vegan' | 'gluten-free';

type Badge = {
    key: FoodBadgeKey;
    label: string;
    accessibilityLabel: string;
    background: string;
    color: string;
};

export function foodBadgesFor(cafe: FoodBadgesSource): Badge[]
{
    // Sin el dato del server, el de Google (como antes).
    const vegetarian = cafe.hasVegetarianOption ?? cafe.servesVegetarianFood === true;

    return [
        vegetarian && {
            key: 'vegetarian',
            label: '🌱 Vegetariano',
            accessibilityLabel: 'Tiene opción vegetariana',
            background: '#EAF3E6',
            color: '#39734A',
        },
        cafe.hasVeganOption === true && {
            key: 'vegan',
            label: '🥑 Vegano',
            accessibilityLabel: 'Tiene opción vegana',
            background: '#EEF2DF',
            color: '#5A6E24',
        },
        cafe.hasGlutenFreeOption === true && {
            key: 'gluten-free',
            label: '🌾 Sin TACC',
            accessibilityLabel: 'Tiene opción sin TACC',
            background: '#FBF0DC',
            color: '#9A5B1E',
        },
    ].filter((badge): badge is Badge => Boolean(badge));
}

type Props = {
    cafe: FoodBadgesSource;
    /** Más chicas, para la tarjeta del mapa. */
    compact?: boolean;
    /** Una sola línea de texto, sin fondo: para la lista del mapa. */
    plain?: boolean;
    /** Alineadas a la derecha (tarjeta del mapa). */
    alignEnd?: boolean;
    /** Solo estas etiquetas (la tarjeta del mapa las reparte en dos filas). */
    only?: FoodBadgeKey[];
};

export default function FoodBadges({ cafe, compact = false, plain = false, alignEnd = false, only }: Props)
{
    const badges = foodBadgesFor(cafe).filter(
        (badge) => !only || only.includes(badge.key)
    );

    if (badges.length === 0)
    {
        return null;
    }

    if (plain)
    {
        return (
            <Text style={styles.plainText} numberOfLines={1}>
                {badges.map((badge, index) => (
                    <Text
                        key={badge.key}
                        style={{ color: badge.color }}
                        accessibilityLabel={badge.accessibilityLabel}
                    >
                        {index > 0 ? '  ·  ' : ''}
                        {badge.label}
                    </Text>
                ))}
            </Text>
        );
    }

    return (
        <View style={[styles.row, alignEnd && styles.rowEnd]}>
            {badges.map((badge) => (
                <View
                    key={badge.key}
                    style={[
                        styles.badge,
                        compact && styles.badgeCompact,
                        { backgroundColor: badge.background },
                    ]}
                    accessibilityLabel={badge.accessibilityLabel}
                >
                    <Text
                        style={[
                            styles.text,
                            compact && styles.textCompact,
                            { color: badge.color },
                        ]}
                    >
                        {badge.label}
                    </Text>
                </View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },

    rowEnd: {
        justifyContent: 'flex-end',
    },

    badge: {
        paddingHorizontal: 9,
        paddingVertical: 3,
        borderRadius: 10,
    },

    badgeCompact: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 8,
    },

    text: {
        fontSize: 13,
        fontWeight: '600',
    },

    textCompact: {
        fontSize: 11,
    },

    plainText: {
        fontSize: 11,
        fontWeight: '600',
    },
});
