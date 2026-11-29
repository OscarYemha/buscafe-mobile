import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CafeReview } from '../types/CafeDetail';

type Props = {
    review: CafeReview;
    /** Las propias no se pueden denunciar. */
    canReport: boolean;
    /** Ya denunciada en esta visita: muestra "Denunciada". */
    reported: boolean;
    onReport: () => void;
};

/** Una reseña de la comunidad: en el detalle del café y en "Todas las reseñas". */
export default function ReviewCard({ review, canReport, reported, onReport }: Props)
{
    return (
        <View style={styles.reviewCard}>
            <View style={styles.reviewHeader}>
                <Text style={styles.reviewUser}>
                    {review.user?.name ?? 'Usuario eliminado'}
                </Text>
                <Text style={styles.reviewRating}>
                    ★ {review.rating}
                </Text>
            </View>
            <Text style={styles.reviewComment}>
                {review.comment}
            </Text>
            <View style={styles.reviewDetails}>
                {review.coffeeRating !== null && (
                    <Text style={styles.reviewDetail}>
                        ☕ Café: {'★'.repeat(review.coffeeRating)}
                    </Text>
                )}
                {review.foodRating !== null && (
                    <Text style={styles.reviewDetail}>
                        🍰 Comida: {'★'.repeat(review.foodRating)}
                    </Text>
                )}
                {review.serviceRating !== null && (
                    <Text style={styles.reviewDetail}>
                        🤝 Servicio: {'★'.repeat(review.serviceRating)}
                    </Text>
                )}
                {review.comfortRating !== null && (
                    <Text style={styles.reviewDetail}>
                        🪑 Comodidad: {'★'.repeat(review.comfortRating)}
                    </Text>
                )}
                {review.quietRating !== null && (
                    <Text style={styles.reviewDetail}>
                        🔇 Tranquilidad: {'★'.repeat(review.quietRating)}
                    </Text>
                )}
                {(
                    review.goodForWork === true ||
                    review.goodForStudy === true ||
                    review.goodForDate === true
                ) && (
                    <View style={styles.reviewRecommendations}>
                        <Text style={styles.reviewRecommendationsTitle}>
                            Ideal para
                        </Text>
                        <View style={styles.reviewRecommendationTags}>
                            {review.goodForWork === true && (
                                <Text style={styles.reviewRecommendationTag}>
                                    💻 Trabajar
                                </Text>
                            )}
                            {review.goodForStudy === true && (
                                <Text style={styles.reviewRecommendationTag}>
                                    📚 Estudiar
                                </Text>
                            )}
                            {review.goodForDate === true && (
                                <Text style={styles.reviewRecommendationTag}>
                                    ❤️ Cita
                                </Text>
                            )}
                        </View>
                    </View>
                )}
            </View>
            <View style={styles.reviewFooter}>
                <Text style={styles.reviewDate}>
                    {new Date(review.createdAt).toLocaleDateString('es-AR')}
                    {review.editedAt ? ' · editada' : ''}
                </Text>

                {canReport && (
                    reported ? (
                        <Text style={styles.reportedText}>Denunciada</Text>
                    ) : (
                        <TouchableOpacity
                            style={styles.reportButton}
                            onPress={onReport}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            accessibilityRole="button"
                            accessibilityLabel={`Denunciar la reseña de ${review.user?.name ?? 'un usuario eliminado'}`}
                        >
                            <Ionicons name="flag-outline" size={13} color="#9A8578" />
                            <Text style={styles.reportText}>Denunciar</Text>
                        </TouchableOpacity>
                    )
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    reviewCard: {
        marginBottom: 12,
        padding: 14,
        backgroundColor: '#FFFFFF',
        borderRadius: 14,
        borderWidth: 1,
        borderColor: '#E8D9C7',
    },

    reviewHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },

    reviewUser: {
        fontSize: 15,
        fontWeight: '700',
        color: '#4A2416',
    },

    reviewRating: {
        fontSize: 14,
        fontWeight: '600',
        color: '#6B3A22',
    },

    reviewComment: {
        marginTop: 8,
        fontSize: 14,
        lineHeight: 20,
        color: '#7A6254',
    },

    reviewDetails: {
        marginTop: 10,
        gap: 4,
    },

    reviewDetail: {
        fontSize: 13,
        color: '#6B3A22',
    },

    reviewRecommendations: {
        marginTop: 10,
    },

    reviewRecommendationsTitle: {
        marginBottom: 6,
        fontSize: 13,
        fontWeight: '600',
        color: '#7A6254',
    },

    reviewRecommendationTags: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },

    reviewRecommendationTag: {
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 10,
        backgroundColor: '#F3E4C8',
        fontSize: 12,
        color: '#6B3A22',
    },

    reviewFooter: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 8,
    },

    reviewDate: {
        fontSize: 12,
        color: '#9A8578',
    },

    reportButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },

    reportText: {
        fontSize: 12,
        color: '#9A8578',
    },

    reportedText: {
        fontSize: 12,
        fontStyle: 'italic',
        color: '#B9A391',
    },
});
