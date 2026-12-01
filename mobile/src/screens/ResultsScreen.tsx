
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamlist } from '../navigation/AppNavigator';
import { cafeIntents } from '../data/cafeIntents';
import { getNearbyCafes } from '../services/api';
import { searchErrorMessage } from '../services/apiError';
import { CafeSummary } from '../types/CafeSummary';
import NearbyCafeCard from '../components/NearbyCafeCard';
import { useAuth } from '../context/AuthContext';
import { useFavorites } from '../context/FavoritesContext';
import CafeSortSelector from '../components/CafeSortSelector';
import { CafeSortOption, sortCafes } from '../utils/sortCafes';
import { Ionicons } from '@expo/vector-icons';
import { useStableSearchLocation } from '../context/SearchAreaContext';
import { useNearbyCafes } from '../context/NearbyCafesContext';
import { reuseNearbyCafes } from '../utils/reuseNearbyCafes';
import { searchRadiusNotice } from '../utils/searchRadius';
import { calculateDistanceKm } from '../utils/distance';


type Props = NativeStackScreenProps<RootStackParamlist, 'Results'>;


export default function ResultsScreen({ route, navigation }: Props)
{
    const {
        intent,
        latitude: fixedLatitude,
        longitude: fixedLongitude,
    } = route.params;

    const searchLocation = useStableSearchLocation();
    const {
        userLocation,
        cafes: loadedNearbyCafes,
        searchRadiusMeters: loadedRadiusMeters,
        canExpandSearch: loadedCanExpand,
    } = useNearbyCafes();

    // "Ver todos" de Home manda coordenadas fijas (GPS); las categorías
    // usan la zona activa (cerca de mí o la zona elegida).
    const followsSearchArea =
        fixedLatitude === undefined || fixedLongitude === undefined;

    const latitude = followsSearchArea
        ? searchLocation.coordinates?.latitude
        : fixedLatitude;

    const longitude = followsSearchArea
        ? searchLocation.coordinates?.longitude
        : fixedLongitude;

    const isWaitingForSearchArea =
        followsSearchArea && !searchLocation.isReady;


    const scrollViewRef = useRef<ScrollView>(null);
    const requestIdRef = useRef(0);

    // Los cafés ya cargados de "Cerca de vos", leídos con ref: que se
    // actualicen (por ejemplo, al moverse el GPS) no tiene que recargar
    // esta pantalla ni volver a consultar a Google.
    const loadedNearby = {
        cafes: loadedNearbyCafes,
        location: userLocation,
        radiusMeters: loadedRadiusMeters,
        canExpand: loadedCanExpand,
    };
    const loadedNearbyRef = useRef(loadedNearby);
    loadedNearbyRef.current = loadedNearby;
    const refreshingRef = useRef(false);
    const requestInProgressRef = useRef(false);

    const { isAuthenticated } = useAuth();
    const { isFavorite, toggleFavorite } = useFavorites();

    const [cafes, setCafes] = useState<CafeSummary[]>([]);
    const [searchRadiusMeters, setSearchRadiusMeters] = useState<number | null>(null);
    const [canExpand, setCanExpand] = useState(false);
    const [expanding, setExpanding] = useState(false);
    const radiusNotice = searchRadiusNotice(searchRadiusMeters);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showScrollTop, setShowScrollTop] = useState(false);
    const [sortBy, setSortBy] = useState<CafeSortOption>('distance');

    const loadNearbyCafes = useCallback(async (
        isRefreshing = false
    ) =>
    {
        if (isRefreshing && requestInProgressRef.current)
        {
            return;
        }

        if (isWaitingForSearchArea)
        {
            return;
        }

        if (latitude === undefined || longitude === undefined)
        {
            setCafes([]);
            setLoading(false);
            return;
        }

        // Mismo lugar que "Cerca de vos": se filtra lo que ya está cargado,
        // sin volver a consultar a Google. El pull-to-refresh sí busca.
        if (!isRefreshing)
        {
            const reused = reuseNearbyCafes(
                loadedNearbyRef.current,
                { latitude, longitude },
                intent
            );

            if (reused)
            {
                ++requestIdRef.current;
                setCafes(reused);
                setSearchRadiusMeters(loadedNearbyRef.current.radiusMeters);
                setCanExpand(loadedNearbyRef.current.canExpand);
                setError(null);
                setLoading(false);
                return;
            }
        }

        const requestId = ++requestIdRef.current;

        requestInProgressRef.current = true;

        if (isRefreshing)
        {
            refreshingRef.current = true;
            setRefreshing(true);
        }
        else
        {
            // Carga nueva (entrar o cambiar de zona): no dejar a la vista los
            // cafés de la zona anterior mientras llegan los nuevos. El
            // pull-to-refresh sí los mantiene.
            setCafes([]);
            setLoading(true);
            setRefreshing(false);
            refreshingRef.current = false;
            scrollViewRef.current?.scrollTo({ y: 0, animated: false });
        }

        setError(null);

        try
        {
            const { cafes: nearbyCafes, radiusMeters, canExpand: moreFarther } = await getNearbyCafes(
                latitude,
                longitude,
                intent
            );

            if (requestId !== requestIdRef.current)
            {
                return;
            }

            setCafes(nearbyCafes);
            setSearchRadiusMeters(radiusMeters);
            setCanExpand(moreFarther);
        }
        catch (error)
        {
            console.error(
                'Error al obtener las cafeterías cercanas:',
                error
            );

            if (requestId === requestIdRef.current)
            {
                setError(searchErrorMessage(error, 'No se pudieron actualizar las cafeterías.'));
            }
        }
        finally
        {
            if (requestId === requestIdRef.current)
            {
                requestInProgressRef.current = false;
                refreshingRef.current = false;
                setRefreshing(false);
                setLoading(false);
            }
        }
    }, [latitude, longitude, intent, isWaitingForSearchArea]);

    useEffect(() =>
    {
        void loadNearbyCafes();

        return () =>
        {
            ++requestIdRef.current;
            requestInProgressRef.current = false;
            refreshingRef.current = false;
        };
    }, [loadNearbyCafes]);

    const handleRefresh = useCallback(() =>
    {
        void loadNearbyCafes(true);
    }, [loadNearbyCafes]);

    /*
     * "Buscar más lejos": la búsqueda completa (hasta 17 llamadas a Google,
     * que se pagan), solo cuando la persona la pide. Reemplaza la lista:
     * los cafés de antes vienen también en la nueva.
     */
    const handleExpand = useCallback(async () =>
    {
        if (latitude === undefined || longitude === undefined || requestInProgressRef.current)
        {
            return;
        }

        const requestId = ++requestIdRef.current;

        requestInProgressRef.current = true;
        setExpanding(true);
        setError(null);

        try
        {
            const result = await getNearbyCafes(latitude, longitude, intent, { expanded: true });

            if (requestId !== requestIdRef.current)
            {
                return;
            }

            setCafes(result.cafes);
            setSearchRadiusMeters(result.radiusMeters);
            setCanExpand(result.canExpand);
        }
        catch (error)
        {
            console.error('Error al buscar más lejos:', error);

            if (requestId === requestIdRef.current)
            {
                setError(searchErrorMessage(error, 'No se pudo buscar más lejos.'));
            }
        }
        finally
        {
            if (requestId === requestIdRef.current)
            {
                requestInProgressRef.current = false;
                setExpanding(false);
            }
        }
    }, [latitude, longitude, intent]);

    const handleFavoritePress = async (cafe: CafeSummary) =>
    {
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
            console.error('Error al actualizar favorito:', error);
        }
    };

    const intentOption = intent
        ? cafeIntents.find((option) => option.id === intent)
        : undefined;

    const title = intentOption
        ? `Cafés para ${intentOption.description}`
        : 'Cafés cerca de vos';

    /*
     * El server mide la distancia desde el punto de búsqueda. Con una zona
     * elegida ese punto es el centro de la zona, no el usuario: la
     * recalculamos desde su ubicación real, o la ocultamos si no la hay.
     */
    const searchesInZone =
        followsSearchArea && searchLocation.mode === 'zone';

    const cafesWithDistance = useMemo(() =>
    {
        if (!searchesInZone)
        {
            return cafes;
        }

        return cafes.map((cafe) => ({
            ...cafe,
            distanceKm: userLocation
                ? calculateDistanceKm(userLocation, cafe)
                : null,
        }));
    }, [cafes, searchesInZone, userLocation]);

    const sortedCafes = useMemo(() =>
    {
        return sortCafes(cafesWithDistance, sortBy);
    }, [cafesWithDistance, sortBy]);

    return (
        <SafeAreaView
            style={styles.container}
            edges={['left', 'right', 'bottom']}
        >
            <View>
                <Text style={styles.title}>{title}</Text>
                <Text style={styles.subtitle}>
                    Encontrá la cafetería ideal para tu momento.
                </Text>
                {followsSearchArea && (
                    <TouchableOpacity
                        style={styles.zoneBanner}
                        onPress={() => navigation.navigate('ChooseZone')}
                        accessibilityRole="button"
                        accessibilityLabel={`Buscando en ${searchLocation.label}. Cambiar zona`}
                    >
                        <Ionicons
                            name="location"
                            size={15}
                            color="#6B3A22"
                        />
                        <Text style={styles.zoneBannerText} numberOfLines={1}>
                            {searchLocation.label}
                        </Text>
                        <Text style={styles.zoneBannerAction}>Cambiar zona</Text>
                    </TouchableOpacity>
                )}

                {/* En zonas muy densas se busca menos de 1 km: se aclara hasta dónde. */}
                {radiusNotice && cafes.length > 0 && (
                    <Text style={styles.radiusNotice}>{radiusNotice}</Text>
                )}
            </View>

            <View style={styles.sortContainer}>
                <CafeSortSelector
                    value={sortBy}
                    onChange={setSortBy}
                />
            </View>

            <ScrollView
                ref={scrollViewRef}
                style={styles.scrollView}
                contentContainerStyle={styles.list}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={handleRefresh}
                        colors={['#6B3A22']}
                        tintColor="#6B3A22"
                    />
                }
                onScroll={(event) =>
                {
                    const offsetY =
                        event.nativeEvent.contentOffset.y;

                    setShowScrollTop(offsetY > 500);
                }}
                scrollEventThrottle={16}
            >
                {latitude === undefined && !isWaitingForSearchArea && (
                    <View style={styles.emptyContainer}>
                        <Text style={styles.emptyTitle}>¿Dónde buscamos?</Text>
                        <Text style={styles.emptyText}>
                            Activá la ubicación o elegí una zona para ver cafeterías.
                        </Text>
                        <TouchableOpacity
                            style={styles.chooseZoneButton}
                            onPress={() => navigation.navigate('ChooseZone')}
                        >
                            <Text style={styles.chooseZoneButtonText}>Elegir zona</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {loading && cafes.length === 0 && (
                    <View style={styles.loadingContainer}>
                        <ActivityIndicator size="large" color="#6B3A22" />
                        <Text style={styles.message}>
                            Buscando cafeterías...
                        </Text>
                    </View>
                )}

                {error && (
                    <TouchableOpacity
                        style={styles.errorContainer}
                        onPress={handleRefresh}
                    >
                        <Text style={styles.error}>
                            {error} Tocá para reintentar.
                        </Text>
                    </TouchableOpacity>
                )}

                {!loading && !error && cafes.length === 0 && latitude !== undefined && (
                    <View style={styles.emptyContainer}>
                        <Text style={styles.emptyTitle}>
                            Todavía no encontramos cafeterías
                        </Text>

                        <Text style={styles.emptyText}>
                            {!intentOption
                                ? 'No encontramos cafeterías cercanas en esta zona.'
                                : intentOption.googleEmptyText ??
                                    `Todavía no hay suficientes reseñas por acá. Si conocés un lugar ideal para ${intentOption.description}, contalo en tu reseña y ayudá a otras personas.`}
                        </Text>
                    </View>
                )}

                {sortedCafes.map((cafe) => (
                    <NearbyCafeCard
                        key={cafe.googlePlaceId}
                        cafe={cafe}
                        isFavorite={isFavorite(cafe.googlePlaceId)}
                        onFavoritePress={() =>
                        {
                            void handleFavoritePress(cafe);
                        }}
                        onPress={() =>
                        {
                            navigation.navigate('CafeDetail', {
                                googlePlaceId: cafe.googlePlaceId,
                            });
                        }}
                    />
                ))}

                {/* Zona densa: se muestran los más cercanos y hay más lejos.
                    También con la lista vacía: en una categoría puede no
                    haber ninguno entre los más cercanos. */}
                {canExpand && !loading && !refreshing && (
                    <TouchableOpacity
                        style={[styles.expandButton, expanding && styles.expandButtonBusy]}
                        onPress={() => void handleExpand()}
                        disabled={expanding}
                        accessibilityRole="button"
                    >
                        {expanding ? (
                            <ActivityIndicator color="#FFFFFF" />
                        ) : (
                            <Text style={styles.expandButtonText}>Buscar más lejos</Text>
                        )}
                    </TouchableOpacity>
                )}
            </ScrollView>

            {showScrollTop && (
                <TouchableOpacity
                    style={styles.scrollTopButton}
                    onPress={() =>
                    {
                        scrollViewRef.current?.scrollTo({
                            y: 0,
                            animated: true,
                        });
                    }}
                >
                    <Text style={styles.scrollTopButtonText}>
                        ↑ Ir arriba
                    </Text>
                </TouchableOpacity>
            )}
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
        marginTop: 20,
        fontSize: 28,
        fontWeight: '700',
        color: '#4A2416',
    },

    subtitle: {
        marginTop: 8,
        fontSize: 16,
        color: '#7A6254',
    },

    radiusNotice: {
        marginTop: 8,
        fontSize: 13,
        color: '#7A6254',
    },

    sortContainer: {
        marginTop: 20,
    },

    scrollView: {
        flex: 1,
    },

    // Al final, la última tarjeta queda por encima del botón "Ir arriba"
    // (bottom 70 + su alto + margen).
    list: {
        flexGrow: 1,
        gap: 14,
        paddingTop: 20,
        paddingBottom: 130,
    },

    message: {
        fontSize: 16,
        color: '#7A6254',
    },

    loadingContainer: {
        marginTop: 40,
        alignItems: 'center',
        gap: 12,
    },

    errorContainer: {
        padding: 12,
        borderRadius: 10,
        backgroundColor: '#FCE8E6',
    },

    error: {
        fontSize: 14,
        color: '#A13D32',
    },

    emptyContainer: {
        marginTop: 40,
        alignItems: 'center',
        paddingHorizontal: 20,
    },

    emptyTitle: {
        fontSize: 18,
        fontWeight: '600',
        color: '#4A2416',
        textAlign: 'center',
    },

    emptyText: {
        marginTop: 8,
        fontSize: 15,
        color: '#7A6254',
        textAlign: 'center',
        lineHeight: 21,
    },

    // Mismos colores que "Cómo llegar".
    expandButton: {
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 48,
        marginTop: 6,
        borderRadius: 14,
        backgroundColor: '#6B3A22',
    },

    expandButtonBusy: {
        opacity: 0.7,
    },

    expandButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '700',
    },

    scrollTopButton: {
        position: 'absolute',
        right: 20,
        bottom: 70,
        backgroundColor: '#6B3A22',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 24,
        elevation: 4,
    },

    scrollTopButtonText: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '600',
    },

    sortStar: {
        color: '#6B3A22',
        fontSize: 17,
    },

    sortStarActive: {
        color: '#F8E6CF',
        fontSize: 17,
    },

    zoneBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 12,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: '#E8D9C7',
        backgroundColor: '#FFFFFF',
    },

    zoneBannerText: {
        flex: 1,
        fontSize: 14,
        color: '#4A2416',
    },

    zoneBannerAction: {
        fontSize: 14,
        fontWeight: '700',
        color: '#6B3A22',
    },

    chooseZoneButton: {
        marginTop: 16,
        paddingHorizontal: 24,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: '#6B3A22',
    },

    chooseZoneButtonText: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
    },

});
