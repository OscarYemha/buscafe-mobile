import { useEffect, useState } from 'react';
import {
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamlist } from '../navigation/AppNavigator';
import ReviewCard from '../components/ReviewCard';
import { useReviewReport } from '../hooks/useReviewReport';
import { ReviewOrder, sortReviews } from '../utils/sortReviews';

type Props = NativeStackScreenProps<RootStackParamlist, 'CafeReviews'>;

const ORDERS: { value: ReviewOrder; label: string }[] = [
    { value: 'recent', label: 'Más recientes' },
    { value: 'best', label: 'Mejor puntuadas' },
    { value: 'worst', label: 'Peor puntuadas' },
];

/*
 * Todas las reseñas de un café, con orden. Recibe las reseñas del detalle
 * (el server ya las manda todas), así no vuelve a consultar a Google.
 */
export default function CafeReviewsScreen({ route, navigation }: Props)
{
    const { cafeName, reviews } = route.params;

    const [order, setOrder] = useState<ReviewOrder>('recent');
    const { canReport, isReported, startReport, reportModal } = useReviewReport();

    useEffect(() =>
    {
        navigation.setOptions({ title: `Reseñas de ${cafeName}` });
    }, [navigation, cafeName]);

    const sorted = sortReviews(reviews, order);

    return (
        <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
            <ScrollView contentContainerStyle={styles.content}>
                <Text style={styles.count}>
                    {reviews.length} {reviews.length === 1 ? 'reseña' : 'reseñas'}
                </Text>

                <View style={styles.orders}>
                    {ORDERS.map((option) => (
                        <TouchableOpacity
                            key={option.value}
                            style={[styles.orderChip, order === option.value && styles.orderChipActive]}
                            onPress={() => setOrder(option.value)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: order === option.value }}
                        >
                            <Text style={[styles.orderText, order === option.value && styles.orderTextActive]}>
                                {option.label}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>

                {sorted.map((review) => (
                    <ReviewCard
                        key={review.id}
                        review={review}
                        canReport={canReport(review)}
                        reported={isReported(review.id)}
                        onReport={() => startReport(review.id)}
                    />
                ))}
            </ScrollView>

            {reportModal}
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F8F1E7',
    },

    content: {
        paddingHorizontal: 20,
        paddingTop: 14,
        paddingBottom: 32,
    },

    count: {
        fontSize: 14,
        color: '#7A6254',
    },

    orders: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 10,
        marginBottom: 16,
    },

    orderChip: {
        paddingVertical: 7,
        paddingHorizontal: 12,
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: '#E8D9C7',
        borderRadius: 16,
    },

    orderChipActive: {
        backgroundColor: '#6B3A22',
        borderColor: '#6B3A22',
    },

    orderText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#6B3A22',
    },

    orderTextActive: {
        color: '#FFFFFF',
    },
});
