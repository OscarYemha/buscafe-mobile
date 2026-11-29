import {
    Alert,
    Image,
    Linking,
    Modal,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { formatVotes } from '../utils/votes';
import { describeAmenity } from '../utils/amenities';
import { formatDistance } from '../utils/distance';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import InlineIcon, { IconName } from '../components/InlineIcon';
import { ICONS } from '../data/icons';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamlist } from '../navigation/AppNavigator';
import { CafeReportReason, getCafeDetails, isInvalidSessionError, reportCafe, reportReview, ReportReason } from '../services/api';
import { isApiError, formatWaitTime } from '../services/apiError';
import { getErrorMessage } from '../utils/errorMessages';
import ReportReviewModal from '../components/ReportReviewModal';
import ReportCafeModal from '../components/ReportCafeModal';
import { CafeDetail } from '../types/CafeDetail';
import CafeServices from '../components/CafeServices';
import { priceLabels } from '../utils/price';
import { useAuth } from '../context/AuthContext';
import { useFavorites } from '../context/FavoritesContext';
import { classifyExternalLink } from '../utils/externalLinks';

type Props = NativeStackScreenProps<RootStackParamlist, 'CafeDetail'>;

/** "Wi-Fi: Sí · 8 de 10…" con su ícono o, sin respuestas, "Sin datos todavía" en gris. */
function CommunityAnswer({ icon, label, value }: { icon: IconName; label: string; value: string | null })
{
    return (
        <Text style={styles.communityRating}>
            <InlineIcon name={icon} /> {label}:{' '}
            {value ?? <Text style={styles.noData}>Sin datos todavía</Text>}
        </Text>
    );
}

export default function CafeDetailScreen({ route, navigation }: Props)
{
    const { googlePlaceId } = route.params;

    const { isAuthenticated, user } = useAuth();

    const { isFavorite, toggleFavorite } = useFavorites();

    const [cafe, setCafe] = useState<CafeDetail | null>(null);
    const [selectedPhotoIndex, setSelectedPhotoIndex] = useState<number | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [modalSize, setModalSize] = useState({ width: 0, height: 0 });
    const [loadedPhotoSizes, setLoadedPhotoSizes] = useState<Record<string, { width: number; height: number }>>({});

    const requestInProgress = useRef(false);

    // Denuncias: reseña con la ventana de motivos abierta y las ya
    // denunciadas en esta visita (para no ofrecer denunciarlas de nuevo).
    const [reportingReviewId, setReportingReviewId] = useState<number | null>(null);
    const [isReporting, setIsReporting] = useState(false);
    const [reportedReviewIds, setReportedReviewIds] = useState<number[]>([]);

    // Reportar un problema con la cafetería.
    const [isCafeReportOpen, setIsCafeReportOpen] = useState(false);
    const [isReportingCafe, setIsReportingCafe] = useState(false);

    const askToLogIn = (message: string) =>
        Alert.alert(
            'Iniciá sesión',
            message,
            [
                { text: 'Cancelar', style: 'cancel' },
                {
                    text: 'Iniciar sesión',
                    onPress: () => navigation.navigate('Login', { returnTo: 'previous' }),
                },
            ]
        );

    const sendCafeReport = async (reason: CafeReportReason, comment: string) =>
    {
        if (!cafe)
        {
            return;
        }

        setIsReportingCafe(true);

        try
        {
            await reportCafe(cafe.googlePlaceId, {
                reason,
                comment: comment || undefined,
                cafeName: cafe.name,
            });

            setIsCafeReportOpen(false);
            Alert.alert('Gracias por avisar', 'Vamos a revisar este lugar.');
        }
        catch (reportError)
        {
            setIsCafeReportOpen(false);

            // Con la sesión vencida, AuthContext ya cierra la sesión.
            if (isInvalidSessionError(reportError))
            {
                return;
            }

            console.error('Error al reportar la cafetería:', reportError);

            if (
                isApiError(reportError) &&
                reportError.status === 429 &&
                reportError.retryAfterSeconds !== null
            )
            {
                Alert.alert(
                    'Demasiados reportes',
                    `Podés volver a intentar en ${formatWaitTime(reportError.retryAfterSeconds)}.`
                );
                return;
            }

            Alert.alert(
                'No se pudo enviar el reporte',
                getErrorMessage(reportError, 'Intentá nuevamente en un rato.')
            );
        }
        finally
        {
            setIsReportingCafe(false);
        }
    };

    const startReport = (reviewId: number) =>
    {
        if (!isAuthenticated)
        {
            Alert.alert(
                'Iniciá sesión',
                'Para denunciar una reseña tenés que iniciar sesión.',
                [
                    { text: 'Cancelar', style: 'cancel' },
                    {
                        text: 'Iniciar sesión',
                        onPress: () => navigation.navigate('Login', { returnTo: 'previous' }),
                    },
                ]
            );
            return;
        }

        setReportingReviewId(reviewId);
    };

    const sendReport = async (reason: ReportReason) =>
    {
        if (reportingReviewId === null)
        {
            return;
        }

        const reviewId = reportingReviewId;
        setIsReporting(true);

        try
        {
            await reportReview(reviewId, reason);

            setReportedReviewIds((ids) => [...ids, reviewId]);
            setReportingReviewId(null);
            Alert.alert('Gracias por avisar', 'Vamos a revisar esta reseña.');
        }
        catch (reportError)
        {
            setReportingReviewId(null);

            // Con la sesión vencida, AuthContext ya cierra la sesión.
            if (isInvalidSessionError(reportError))
            {
                return;
            }

            console.error('Error al denunciar la reseña:', reportError);

            if (
                isApiError(reportError) &&
                reportError.status === 429 &&
                reportError.retryAfterSeconds !== null
            )
            {
                Alert.alert(
                    'Demasiadas denuncias',
                    `Podés volver a intentar en ${formatWaitTime(reportError.retryAfterSeconds)}.`
                );
                return;
            }

            Alert.alert(
                'No se pudo enviar la denuncia',
                getErrorMessage(reportError, 'Intentá nuevamente en un rato.')
            );
        }
        finally
        {
            setIsReporting(false);
        }
    };

    useEffect(() =>
    {
        navigation.setOptions({
            headerTitle: () => (
                <Text
                    style={styles.navigationTitle}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                >
                    {cafe?.name ?? 'Cafetería'}
                </Text>
            ),
        });
    }, [navigation, cafe?.name]);

    const photoTouchStart = useRef<{ x: number; y: number } | null>(null);

    const selectedPhoto = selectedPhotoIndex !== null ? cafe?.photos[selectedPhotoIndex] : null;

    const photoSize = selectedPhoto
        ? loadedPhotoSizes[selectedPhoto.name] ?? (
            selectedPhoto.widthPx && selectedPhoto.heightPx
                ? { width: selectedPhoto.widthPx, height: selectedPhoto.heightPx }
                : null
        )
        : null;

    const photoScale = photoSize && modalSize.width > 0 && modalSize.height > 0
        ? Math.min(modalSize.width / photoSize.width, (modalSize.height * 0.8) / photoSize.height)
        : null;

    const displayedPhotoSize = photoSize && photoScale !== null
        ? { width: photoSize.width * photoScale, height: photoSize.height * photoScale }
        : null;

    const handlePhotoTouchEnd = (x: number, y: number) => {
        const start = photoTouchStart.current;
        photoTouchStart.current = null;
        if (!start) return;
        const dx = x - start.x;
        const dy = y - start.y;
        if (Math.abs(dx) < 60 || Math.abs(dx) <= Math.abs(dy)) {
            return;
        }
        setSelectedPhotoIndex((currentIndex) => {
            if (currentIndex === null) return null;
            const nextIndex = currentIndex + (dx < 0 ? 1 : -1);
            const photoCount = cafe?.photos.length ?? 0;
            return nextIndex >= 0 && nextIndex < photoCount
                ? nextIndex
                : currentIndex;
        });
    };

    const hasLoadedCafe = useRef(false);

    const loadCafe = useCallback(async (isRefreshing = false) =>
    {
        if (requestInProgress.current)
        {
            return;
        }

        requestInProgress.current = true;

        try
        {
            if (isRefreshing)
            {
                setRefreshing(true);
            }
            else if (!hasLoadedCafe.current)
            {
                setLoading(true);
            }

            setError(null);

            const cafeDetails = await getCafeDetails(googlePlaceId);

            setCafe(cafeDetails);
            hasLoadedCafe.current = true;
        }
        catch (error)
        {
            console.error('Error al cargar cafetería:', error);

            setError(
                'No se pudo actualizar la información de la cafetería'
            );
        }
        finally
        {
            setLoading(false);
            setRefreshing(false);
            requestInProgress.current = false;
        }
    }, [googlePlaceId]);

    useFocusEffect(
        useCallback(() =>
        {
            loadCafe();
        }, [loadCafe])
    );

    const handleRefresh = useCallback(() =>
    {
        loadCafe(true);
    }, [loadCafe]);

    if (loading)
    {
        return (
            <SafeAreaView
                style={styles.container}
                edges={['left', 'right', 'bottom']}
            >
                <Text style={styles.title}>
                    Cargando cafetería...
                </Text>
            </SafeAreaView>
        );
    }

    if (!cafe)
    {
        return (
            <SafeAreaView
                style={styles.container}
                edges={['left', 'right', 'bottom']}
            >
                <Text style={styles.title}>
                    {error ?? 'Cafetería no encontrada'}
                </Text>
                <TouchableOpacity
                    onPress={handleRefresh}
                    style={styles.refreshErrorContainer}
                >
                    <Text style={styles.refreshErrorText}>
                        Reintentar
                    </Text>
                </TouchableOpacity>
            </SafeAreaView>
        );
    }

    const priceLabel =
        cafe.priceLevel !== null &&
        cafe.priceLevel >= 1 &&
        cafe.priceLevel <= 4
            ? priceLabels[
                cafe.priceLevel as keyof typeof priceLabels
            ]
            : null;

    const addressLabel =
        [
            cafe.shortAddress,
            cafe.neighborhood,
            cafe.city,
        ]
            .filter(Boolean)
            .join(' · ');

    const openDirections = () => {
        const address = encodeURIComponent(cafe.address);
        Linking.openURL(
            `https\://www.google.com/maps/search/?api=1&query=${address}`
        );
    };

    const handleFavoritePress = async () => {
        if (!isAuthenticated)
        {
            navigation.navigate('Login', {
                returnTo: 'previous',
            });
            return;
        }
        try
        {
            await toggleFavorite(cafe);
        }
        catch (error)
        {
            console.error('Error al actualizar favorito', error);
        }
    };

    const wifiLabel = describeAmenity(cafe.wifi);
    const powerOutletsLabel = describeAmenity(cafe.powerOutlets);

    // Sin respuestas de la comunidad, el dato de Google (si lo tiene).
    const googleVegetarianLabel =
        cafe.servesVegetarianFood === true
            ? 'Sí, según Google'
            : cafe.servesVegetarianFood === false
                ? 'No, según Google'
                : null;

    const vegetarianLabel =
        describeAmenity(cafe.vegetarianOptions) ?? googleVegetarianLabel;
    const veganLabel = describeAmenity(cafe.veganOptions);
    const glutenFreeLabel = describeAmenity(cafe.glutenFreeOptions);

    return (
        <SafeAreaView
            style={styles.container}
            edges={['left', 'right', 'bottom']}
        >
            <ScrollView
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={handleRefresh}
                        colors={['#6B3A22']}
                        tintColor="#6B3A22"
                    />
                }
            >
                {error && (
                    <TouchableOpacity
                        onPress={handleRefresh}
                        style={styles.refreshErrorContainer}
                    >
                        <Text style={styles.refreshErrorText}>
                            {error}. Tocá para reintentar.
                        </Text>
                    </TouchableOpacity>
                )}
                <View style={styles.titleRow}>
                    <Text style={styles.title}>
                        {cafe.name}
                    </Text>
                    <TouchableOpacity
                        style={styles.favoriteIconButton}
                        onPress={handleFavoritePress}
                        activeOpacity={0.7}
                    >
                        <MaterialCommunityIcons
                            name={isFavorite(cafe.googlePlaceId) ? 'heart' : 'heart-outline'}
                            size={28}
                            color="#6B3A22"
                        />
                    </TouchableOpacity>
                </View>
                {cafe.photos.length > 0 && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>
                            Fotos de la cafetería
                        </Text>
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.photoGallery}
                        >
                            {cafe.photos.map((photo, index) => (
                                <TouchableOpacity
                                    key={photo.name}
                                    activeOpacity={0.9}
                                    onPress={() => setSelectedPhotoIndex(index)}
                                >
                                    <Image
                                        source={{ uri: photo.url }}
                                        style={styles.cafePhoto}
                                        resizeMode="cover"
                                    />
                                    {photo.authorAttributions.length > 0 && (
                                        <View
                                            style={styles.photoAttributionContainer}
                                        >
                                            {photo.authorAttributions.map((author, index) => (
                                                <Text
                                                    key={`${photo.name}-${index}`}
                                                    numberOfLines={1}
                                                    onPress={() => {
                                                        if (author.uri) {
                                                            Linking.openURL(author.uri);
                                                        }
                                                    }}
                                                    style={[
                                                        styles.photoAttributionText,
                                                        author.uri ? styles.photoAttributionLink : null,
                                                    ]}
                                                >
                                                    {author.displayName}
                                                </Text>
                                            ))}
                                        </View>
                                    )}
                                </TouchableOpacity>
                            ))}
                        </ScrollView>
                    </View>
                )}
                <View style={styles.ratingsContainer}>
                    <View>
                        <Text style={styles.ratingLabel}>
                            Google
                        </Text>
                        <Text style={styles.ratingValue}>
                            {cafe.googleRating !== null
                                ? `★ ${cafe.googleRating} (${cafe.googleReviewsCount})`
                                : 'Sin valoraciones'}
                        </Text>
                    </View>
                    <View>
                        <Text style={styles.ratingLabel}>
                            Comunidad BusCafé
                        </Text>
                        <Text style={styles.ratingValue}>
                            {cafe.buscafeRating !== null
                                ? `★ ${cafe.buscafeRating.toFixed(1)} (${cafe.buscafeReviewsCount})`
                                : 'Sin valoraciones'}
                        </Text>
                    </View>
                </View>
                <Text style={styles.summary}>
                    {cafe.priceLevel !== null
                        ? `Precios: ${'$'.repeat(cafe.priceLevel)}${priceLabel ? ` · ${priceLabel}` : ''}`
                        : 'Precio no disponible'}
                </Text>
                <View style={styles.section}>
                    <Text
                        style={[
                            styles.status,
                            cafe.isOpen === true
                                ? styles.open
                                : cafe.isOpen === false
                                    ? styles.closed
                                    : undefined,
                        ]}
                    >
                        {cafe.isOpen === true
                            ? '● Abierto'
                            : cafe.isOpen === false
                                ? '● Cerrado'
                                : 'Horario no disponible'}
                    </Text>
                    {(
                        cafe.currentOpeningHours.length > 0 ||
                        cafe.regularOpeningHours.length > 0
                    ) && (
                        <>
                            <Text style={styles.sectionTitle}>
                                Horarios
                            </Text>
                            {(
                                cafe.currentOpeningHours.length > 0
                                    ? cafe.currentOpeningHours
                                    : cafe.regularOpeningHours
                            ).map(
                                (hours) => (
                                    <Text
                                        key={hours}
                                        style={styles.info}
                                    >
                                        <InlineIcon name={ICONS.hours} /> {hours.charAt(0).toUpperCase() + hours.slice(1)}
                                    </Text>
                                )
                            )}
                        </>
                    )}
                    {cafe.distanceKm !== null && (
                        <Text style={styles.info}>
                            <InlineIcon name={ICONS.distance} /> {formatDistance(cafe.distanceKm)}
                        </Text>
                    )}
                    <Text style={styles.infoAddress}>
                        <InlineIcon name={ICONS.address} /> {addressLabel}
                    </Text>
                    <Text style={styles.infoPets}>
                        <InlineIcon name={cafe.allowsDogs === false ? ICONS.noDogs : ICONS.dogs} />{' '}
                        {cafe.allowsDogs === true
                            ? 'Acepta perros'
                            : cafe.allowsDogs === false
                                ? 'No acepta perros'
                                : 'Perros: información no disponible'}
                    </Text>
                </View>

                <CafeServices cafe={cafe} />

                {(
                    cafe.coffeeRating !== null ||
                    cafe.foodRating !== null ||
                    cafe.serviceRating !== null ||
                    cafe.comfortRating !== null ||
                    cafe.quietRating !== null
                ) && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>
                            Valoraciones de la comunidad
                        </Text>
                        {cafe.coffeeRating !== null && (
                            <Text style={styles.communityRating}>
                                <InlineIcon name={ICONS.coffee} /> Café: {cafe.coffeeRating.toFixed(1)} / 5{formatVotes(cafe.coffeeRatingsCount)}
                            </Text>
                        )}
                        {cafe.foodRating !== null && (
                            <Text style={styles.communityRating}>
                                <InlineIcon name={ICONS.food} /> Comida: {cafe.foodRating.toFixed(1)} / 5{formatVotes(cafe.foodRatingsCount)}
                            </Text>
                        )}
                        {cafe.serviceRating !== null && (
                            <Text style={styles.communityRating}>
                                <InlineIcon name={ICONS.service} /> Servicio: {cafe.serviceRating.toFixed(1)} / 5{formatVotes(cafe.serviceRatingsCount)}
                            </Text>
                        )}
                        {cafe.comfortRating !== null && (
                            <Text style={styles.communityRating}>
                                <InlineIcon name={ICONS.comfort} /> Comodidad: {cafe.comfortRating.toFixed(1)} / 5{formatVotes(cafe.comfortRatingsCount)}
                            </Text>
                        )}
                        {cafe.quietRating !== null && (
                            <Text style={styles.communityRating}>
                                <InlineIcon name={ICONS.quiet} /> Tranquilidad: {cafe.quietRating.toFixed(1)} / 5{formatVotes(cafe.quietRatingsCount)}
                            </Text>
                        )}
                        {(
                            (cafe.goodForWorkPercentage !== null &&
                                cafe.goodForWorkPercentage > 50) ||
                            (cafe.goodForStudyPercentage !== null &&
                                cafe.goodForStudyPercentage > 50) ||
                            (cafe.goodForDatePercentage !== null &&
                                cafe.goodForDatePercentage > 50)
                        ) && (
                            <View style={styles.communityRecommendations}>
                                <Text style={styles.communityRecommendationsTitle}>
                                    Ideal para
                                </Text>
                                <View style={styles.communityRecommendationTags}>
                                    {cafe.goodForWorkPercentage !== null &&
                                        cafe.goodForWorkPercentage > 50 && (
                                            <Text style={styles.communityRecommendationTag}>
                                                <InlineIcon name={ICONS.work} size={15} /> Trabajar   <InlineIcon name={ICONS.people} size={15} /> {cafe.goodForWorkCount}
                                            </Text>
                                        )}
                                    {cafe.goodForStudyPercentage !== null &&
                                        cafe.goodForStudyPercentage > 50 && (
                                            <Text style={styles.communityRecommendationTag}>
                                                <InlineIcon name={ICONS.study} size={15} /> Estudiar   <InlineIcon name={ICONS.people} size={15} /> {cafe.goodForStudyCount}
                                            </Text>
                                        )}
                                    {cafe.goodForDatePercentage !== null &&
                                        cafe.goodForDatePercentage > 50 && (
                                            <Text style={styles.communityRecommendationTag}>
                                                <InlineIcon name={ICONS.date} size={15} /> Cita   <InlineIcon name={ICONS.people} size={15} /> {cafe.goodForDateCount}
                                            </Text>
                                        )}
                                </View>
                            </View>
                        )}
                    </View>
                )}

                {/*
                  * Siempre visibles: sin respuestas dicen "Sin datos todavía",
                  * así se sabe que existen y que se pueden responder.
                  */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>
                        Para trabajar
                    </Text>
                    <CommunityAnswer icon={ICONS.wifi} label="Wi-Fi" value={wifiLabel} />
                    <CommunityAnswer icon={ICONS.powerOutlets} label="Enchufes" value={powerOutletsLabel} />
                    {(!wifiLabel || !powerOutletsLabel) && (
                        <Text style={styles.communityNote}>
                            ¿Fuiste? Contalo en tu reseña.
                        </Text>
                    )}
                </View>

                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>
                        Opciones de comida
                    </Text>
                    <CommunityAnswer icon={ICONS.vegetarian} label="Vegetariana" value={vegetarianLabel} />
                    <CommunityAnswer icon={ICONS.vegan} label="Vegana" value={veganLabel} />
                    <CommunityAnswer icon={ICONS.glutenFree} label="Sin TACC" value={glutenFreeLabel} />
                    {/* Para celíacos no alcanza con que haya algo sin gluten. */}
                    {glutenFreeLabel && (
                        <Text style={styles.communityNote}>
                            Según la comunidad. Si tenés celiaquía, consultá en
                            el local por la contaminación cruzada.
                        </Text>
                    )}
                    {(!vegetarianLabel || !veganLabel || !glutenFreeLabel) && (
                        <Text style={styles.communityNote}>
                            ¿Fuiste? Contalo en tu reseña.
                        </Text>
                    )}
                </View>
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>
                        Reseñas de BusCafé
                    </Text>
                    {cafe.buscafeReviews.length > 0 ? (
                        cafe.buscafeReviews.map((review) => (
                            <View
                                key={review.id}
                                style={styles.reviewCard}
                            >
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
                                            <InlineIcon name={ICONS.coffee} size={14} /> Café: {'★'.repeat(review.coffeeRating)}
                                        </Text>
                                    )}
                                    {review.foodRating !== null && (
                                        <Text style={styles.reviewDetail}>
                                            <InlineIcon name={ICONS.food} size={14} /> Comida: {'★'.repeat(review.foodRating)}
                                        </Text>
                                    )}
                                    {review.serviceRating !== null && (
                                        <Text style={styles.reviewDetail}>
                                            <InlineIcon name={ICONS.service} size={14} /> Servicio: {'★'.repeat(review.serviceRating)}
                                        </Text>
                                    )}
                                    {review.comfortRating !== null && (
                                        <Text style={styles.reviewDetail}>
                                            <InlineIcon name={ICONS.comfort} size={14} /> Comodidad: {'★'.repeat(review.comfortRating)}
                                        </Text>
                                    )}
                                    {review.quietRating !== null && (
                                        <Text style={styles.reviewDetail}>
                                            <InlineIcon name={ICONS.quiet} size={14} /> Tranquilidad: {'★'.repeat(review.quietRating)}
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
                                                        <InlineIcon name={ICONS.work} size={14} /> Trabajar
                                                    </Text>
                                                )}
                                                {review.goodForStudy === true && (
                                                    <Text style={styles.reviewRecommendationTag}>
                                                        <InlineIcon name={ICONS.study} size={14} /> Estudiar
                                                    </Text>
                                                )}
                                                {review.goodForDate === true && (
                                                    <Text style={styles.reviewRecommendationTag}>
                                                        <InlineIcon name={ICONS.date} size={14} /> Cita
                                                    </Text>
                                                )}
                                            </View>
                                        </View>
                                    )}
                                </View>
                                <View style={styles.reviewFooter}>
                                    <Text style={styles.reviewDate}>
                                        {new Date(
                                            review.createdAt
                                        ).toLocaleDateString('es-AR')}
                                        {review.editedAt ? ' · editada' : ''}
                                    </Text>

                                    {/* Las propias no se pueden denunciar. */}
                                    {(review.user === null || review.user.id !== user?.id) && (
                                        reportedReviewIds.includes(review.id) ? (
                                            <Text style={styles.reportedText}>Denunciada</Text>
                                        ) : (
                                            <TouchableOpacity
                                                style={styles.reportButton}
                                                onPress={() => startReport(review.id)}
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
                        ))
                    ) : (
                        <Text style={styles.emptyReviews}>
                            Todavía no hay reseñas en BusCafé.
                        </Text>
                    )}
                </View>
                <TouchableOpacity
                    style={styles.addReviewButton}
                    onPress={() =>
                        navigation.navigate('AddReview', {
                            googlePlaceId:
                                cafe.googlePlaceId,
                            cafeName:
                                cafe.name,
                            cafeAddress:
                                cafe.address,
                            cafeLatitude:
                                cafe.latitude,
                            cafeLongitude:
                                cafe.longitude,
                        })
                    }
                >
                    <Text style={styles.addReviewButtonText}>
                        <InlineIcon name={ICONS.writeReview} size={17} color="#FFFFFF" />  Escribir una reseña
                    </Text>
                </TouchableOpacity>
                {(classifyExternalLink(cafe.website ?? '') ||
                    cafe.phone) && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>
                            Contacto
                        </Text>
                        <View style={styles.contactContainer}>
                            {cafe.website &&
                                (() => {
                                    const link = classifyExternalLink(cafe.website);

                                    if (!link) {
                                        return null;
                                    }

                                    return (
                                        <TouchableOpacity
                                            style={styles.contactButton}
                                            onPress={() => Linking.openURL(link.url)}
                                        >
                                            <Text style={styles.contactButtonText}>
                                                {link.icon} {link.label}
                                            </Text>
                                        </TouchableOpacity>
                                    );
                                })()}
                            {cafe.phone && (
                                <TouchableOpacity
                                    style={styles.contactButton}
                                    onPress={() =>
                                        Linking.openURL(
                                            `tel:${cafe.phone}`
                                        )
                                    }
                                >
                                    <Text style={styles.contactButtonText}>
                                        <InlineIcon name={ICONS.phone} size={15} /> Llamar
                                    </Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                )}
                <TouchableOpacity
                    style={styles.directionsButton}
                    onPress={() => {
                        if (cafe.googleMapsUrl) {
                            Linking.openURL(cafe.googleMapsUrl);
                        } else {
                            openDirections();
                        }
                    }}
                >
                    <Text style={styles.directionsButtonText}>
                        <Ionicons name="location" size={16} color="#FFFFFF" />
                        {'  '}Cómo llegar
                    </Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.reportCafeLink}
                    onPress={() =>
                        isAuthenticated
                            ? setIsCafeReportOpen(true)
                            : askToLogIn('Para reportar un problema con este lugar tenés que iniciar sesión.')
                    }
                    accessibilityRole="button"
                >
                    <Ionicons name="flag-outline" size={16} color="#6B3A22" />
                    <Text style={styles.reportCafeLinkText}>
                        Reportar un problema con esta cafetería
                    </Text>
                </TouchableOpacity>
            </ScrollView>
            <Modal
                visible={selectedPhotoIndex !== null}
                transparent
                animationType="fade"
                onRequestClose={() => setSelectedPhotoIndex(null)}
            >
                <View
                    style={styles.photoModalContainer}
                    pointerEvents="box-none"
                    onLayout={(event) => {
                        const { width, height } = event.nativeEvent.layout;
                        setModalSize((previous) =>
                            previous.width === width && previous.height === height
                                ? previous
                                : { width, height }
                        );
                    }}
                >
                    <TouchableOpacity
                        style={styles.photoModalBackdrop}
                        activeOpacity={1}
                        onPress={() => setSelectedPhotoIndex(null)}
                    />
                    <TouchableOpacity
                        style={styles.photoModalClose}
                        onPress={() => setSelectedPhotoIndex(null)}
                    >
                        <MaterialCommunityIcons name="close" size={30} color="#FFFFFF" />
                    </TouchableOpacity>
                    {selectedPhotoIndex !== null &&
                        cafe.photos[selectedPhotoIndex] && (
                            <View
                                style={[styles.photoModalImage, displayedPhotoSize ?? undefined]}
                                onTouchStart={(event) => {
                                    const { pageX, pageY } = event.nativeEvent;
                                    photoTouchStart.current = { x: pageX, y: pageY };
                                }}
                                onTouchEnd={(event) => {
                                    const { pageX, pageY } = event.nativeEvent;
                                    handlePhotoTouchEnd(pageX, pageY);
                                }}
                                onTouchCancel={() => {
                                    photoTouchStart.current = null;
                                }}
                            >
                                <Image
                                    source={{
                                        uri: cafe.photos[selectedPhotoIndex].url,
                                    }}
                                    style={styles.photoModalImageContent}
                                    onLoad={(event) => {
                                        const { width, height } = event.nativeEvent.source;
                                        if (width > 0 && height > 0) {
                                            setLoadedPhotoSizes((previous) => ({
                                                ...previous,
                                                [cafe.photos[selectedPhotoIndex!].name]: { width, height },
                                            }));
                                        }
                                    }}
                                    resizeMode="contain"
                                />
                            </View>
                        )}
                    {selectedPhotoIndex !== null &&
                        selectedPhotoIndex > 0 && (
                            <TouchableOpacity
                                style={styles.photoModalPrevious}
                                onPress={() =>
                                    setSelectedPhotoIndex(
                                        selectedPhotoIndex - 1
                                    )
                                }
                            >
                                <MaterialCommunityIcons name="chevron-left" size={36} color="#FFFFFF" />
                            </TouchableOpacity>
                        )}
                    {selectedPhotoIndex !== null &&
                        selectedPhotoIndex < cafe.photos.length - 1 && (
                            <TouchableOpacity
                                style={styles.photoModalNext}
                                onPress={() =>
                                    setSelectedPhotoIndex(
                                        selectedPhotoIndex + 1
                                    )
                                }
                            >
                                <MaterialCommunityIcons name="chevron-right" size={36} color="#FFFFFF" />
                            </TouchableOpacity>
                        )}
                </View>
            </Modal>

            <ReportCafeModal
                visible={isCafeReportOpen}
                isSubmitting={isReportingCafe}
                onSubmit={(reason, comment) => void sendCafeReport(reason, comment)}
                onClose={() => setIsCafeReportOpen(false)}
            />

            <ReportReviewModal
                visible={reportingReviewId !== null}
                isSubmitting={isReporting}
                onSelect={(reason) => void sendReport(reason)}
                onClose={() => setReportingReviewId(null)}
            />
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F8F1E7',
        paddingHorizontal: 20,
    },

    title: {
        flex: 1,
        marginTop: 20,
        fontSize: 28,
        fontWeight: '700',
        color: '#4A2416',
    },

    summary: {
        marginTop: 8,
        fontSize: 16,
        color: '#7A6254',
    },

    section: {
        marginTop: 24,
    },

    sectionTitle: {
        marginBottom: 4,
        fontSize: 18,
        fontWeight: '700',
        color: '#4A2416',
    },

    status: {
        fontSize: 15,
        fontWeight: '600',
        marginBottom: 8,
    },

    open: {
        color: '#39734A',
    },

    closed: {
        color: '#A13D32',
    },

    info: {
        marginTop: 4,
        fontSize: 15,
        color: '#7A6254',
    },

    infoAddress: {
        marginTop: 15,
        fontSize: 15,
        color: '#7A6254',
    },

    infoPets: {
        marginTop: 6,
        fontSize: 15,
        color: '#7A6254',
    },

    directionsButton: {
        marginTop: 24,
        backgroundColor: '#6B3A22',
        paddingVertical: 14,
        borderRadius: 14,
        alignItems: 'center',
    },

    directionsButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
    },

    tagsContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },

    tag: {
        backgroundColor: '#F3E4C8',
        borderRadius: 12,
        paddingHorizontal: 10,
        paddingVertical: 6,
    },

    tagText: {
        fontSize: 13,
        color: '#6B3A22',
    },

    ratingsContainer: {
        flexDirection: 'row',
        gap: 28,
        marginTop: 16,
    },

    ratingLabel: {
        fontSize: 13,
        color: '#7A6254',
    },

    ratingValue: {
        marginTop: 4,
        fontSize: 16,
        fontWeight: '600',
        color: '#4A2416',
    },

    contactContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },

    contactButton: {
        backgroundColor: '#F3E4C8',
        borderRadius: 12,
        paddingHorizontal: 12,
        paddingVertical: 9,
    },

    contactButtonText: {
        fontSize: 14,
        fontWeight: '600',
        color: '#6B3A22',
    },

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

    // Botón secundario (con borde) debajo de "Cómo llegar".
    reportCafeLink: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        marginTop: 12,
        paddingVertical: 12,
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: '#D9C3AE',
        borderRadius: 14,
    },

    reportCafeLinkText: {
        fontSize: 14,
        fontWeight: '600',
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

    emptyReviews: {
        marginBottom: 12,
        fontSize: 14,
        color: '#7A6254',
    },

    scrollContent: {
        paddingBottom: 32,
    },

    addReviewButton: {
        alignSelf: 'flex-start',
        marginBottom: 14,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 12,
        backgroundColor: '#F3E4C8',
    },

    addReviewButtonText: {
        fontSize: 14,
        fontWeight: '600',
        color: '#6B3A22',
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

    communityRating: {
        marginTop: 6,
        fontSize: 15,
        color: '#6B3A22',
    },

    noData: {
        color: '#B9A391',
    },

    communityNote: {
        marginTop: 6,
        fontSize: 12,
        lineHeight: 17,
        color: '#9A8578',
    },

    communityRecommendations: {
        marginTop: 18,
    },

    communityRecommendationsTitle: {
        fontSize: 16,
        fontWeight: '600',
        color: '#6B3A22',
        marginBottom: 8,
    },

    communityRecommendationTags: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },

    communityRecommendationTag: {
        backgroundColor: '#F3E4C5',
        color: '#6B3A22',
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 16,
        fontSize: 14,
    },

    titleRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12,
    },

    favoriteIconButton: {
        width: 40,
        height: 40,
        marginTop: 20,
        alignItems: 'center',
        justifyContent: 'center',
    },

    cafePhoto: {
        width: 280,
        height: 190,
        borderRadius: 14,
        backgroundColor: '#E8D9C7',
    },

    photoAttributionContainer: {
        position: 'absolute',
        bottom: 8,
        right: 8,
        maxWidth: 240,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        borderRadius: 6,
        paddingHorizontal: 7,
        paddingVertical: 4,
    },

    photoAttributionText: {
        color: '#FFFFFF',
        fontSize: 10,
        textAlign: 'right',
    },

    photoAttributionLink: {
        textDecorationLine: 'underline',
    },

    photoGallery: {
        gap: 12,
    },

    photoModalContainer: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.95)',
        justifyContent: 'center',
        alignItems: 'center',
    },

    photoModalBackdrop: {
        ...StyleSheet.absoluteFill,
        zIndex: 0,
    },

    photoModalImage: {
        width: '100%',
        height: '80%',
        zIndex: 1,
    },

    photoModalClose: {
        position: 'absolute',
        top: 45,
        right: 20,
        zIndex: 10,
        padding: 12,
    },

    photoModalNext: {
        position: 'absolute',
        right: 12,
        top: '50%',
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
        transform: [{ translateY: -20 }],
    },

    photoModalArrowText: {
        color: '#FFFFFF',
        fontSize: 24,
        fontWeight: 'bold',
        textAlign: 'center',
        includeFontPadding: false,
        transform: [{ translateY: -2 }],
    },

    photoModalPrevious: {
        position: 'absolute',
        left: 12,
        top: '50%',
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(0, 0, 0, 0.55)',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10,
        transform: [{ translateY: -20 }],
    },

    photoModalImageContent: {
        width: '100%',
        height: '100%',
    },

    navigationTitle: {
        fontSize: 17,
        fontWeight: '600',
        color: '#4A2416',
        maxWidth: 240,
    },

    refreshErrorContainer: {
        marginTop: 12,
        padding: 12,
        borderRadius: 10,
        backgroundColor: '#FCE8E6',
    },

    refreshErrorText: {
        color: '#A13D32',
        fontSize: 14,
        textAlign: 'center',
    },
});
