import {
    createContext,
    ReactNode,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import { CafeSummary } from '../types/CafeSummary';
import { getNearbyCafes } from '../services/api';
import { searchErrorMessage } from '../services/apiError';
import {
    getCurrentLocation,
    UserLocation,
    watchUserLocation,
} from '../services/location';
import * as Location from 'expo-location';
import { calculateDistanceMeters } from '../utils/distance';

const MOVEMENT_THRESHOLD_METERS = 50;
const SIGNIFICANT_ACCURACY_IMPROVEMENT_METERS = 10;
const AUTO_REFRESH_COOLDOWN_MS = 10000;

type NearbyCafesContextValue = {
    userLocation: UserLocation | null;
    cafes: CafeSummary[];
    /** Hasta dónde se buscó (menos de 1 km en zonas muy densas); null si no se sabe. */
    searchRadiusMeters: number | null;
    /** Hay más cafés más lejos ("Buscar más lejos" en la lista). */
    canExpandSearch: boolean;
    loading: boolean;
    error: string | null;
    canAskLocationAgain: boolean;
    /** askPermission: false para refrescos automáticos (ver getCurrentLocation). */
    refreshNearbyCafes: (options?: { askPermission?: boolean }) => Promise<void>;
    markWaitingForLocationSettings: () => void;
    locationServicesDisabled: boolean;
    enableLocationServices: () => Promise<void>;
};

const NearbyCafesContext =
    createContext<NearbyCafesContextValue | null>(null);

type Props = {
    children: ReactNode;
};

export function NearbyCafesProvider(
    { children }: Props
)
{
    const [userLocation, setUserLocation] = useState<UserLocation | null>(null);

    const [cafes, setCafes] = useState<CafeSummary[]>([]);
    const [searchRadiusMeters, setSearchRadiusMeters] = useState<number | null>(null);
    const [canExpandSearch, setCanExpandSearch] = useState(false);

    const [loading, setLoading] = useState(true);

    const [error, setError] = useState<string | null>(null);

    const [canAskLocationAgain, setCanAskLocationAgain] = useState(true);

    const [locationPermissionGranted, setLocationPermissionGranted] = useState(false);

    const [locationServicesDisabled, setLocationServicesDisabled] = useState(false);

    const selectedLocationRef = useRef<UserLocation | null>(null);

    const movementCandidateRef = useRef<UserLocation | null>(null);

    const lastAutoRefreshRef = useRef(0);

    const autoRefreshInProgressRef = useRef(false);

    const waitingForLocationSettings = useRef(false);

    const requestIdRef = useRef(0);

    const manualRefreshInProgressRef = useRef(false);

    const updateNearbyCafesFromLocation =
        useCallback(
            async (
                location: UserLocation,
                showLoading = false
            ) => {
                const requestId =
                    ++requestIdRef.current;

                if (showLoading)
                {
                    setLoading(true);
                }

                setError(null);
                setUserLocation(location);

                try
                {
                    const { cafes: nearbyCafes, radiusMeters, canExpand } =
                        await getNearbyCafes(
                            location.latitude,
                            location.longitude
                        );

                    if (
                        requestId !==
                        requestIdRef.current
                    )
                    {
                        return;
                    }

                    setCafes(nearbyCafes);
                    setSearchRadiusMeters(radiusMeters);
                    setCanExpandSearch(canExpand);
                }
                catch (error)
                {
                    console.error(
                        'Error al obtener las cafeterías cercanas:',
                        error
                    );

                    if (
                        requestId ===
                        requestIdRef.current
                    )
                    {
                        setError(searchErrorMessage(
                            error,
                            'No se pudieron cargar las cafeterías cercanas.'
                        ));
                    }
                }
                finally
                {
                    if (
                        showLoading &&
                        requestId ===
                            requestIdRef.current
                    )
                    {
                        setLoading(false);
                    }
                }
            },
            []
        );

    const refreshNearbyCafes =
        useCallback(async (
            options: { askPermission?: boolean } = {}
        ) =>
        {
            if (manualRefreshInProgressRef.current)
            {
                return;
            }

            manualRefreshInProgressRef.current = true;

            const requestId = ++requestIdRef.current;

            setLoading(true);
            setError(null);

            try
            {
                const result = await getCurrentLocation(options);

                if (requestId !== requestIdRef.current)
                {
                    return;
                }

                if (result.status === 'denied')
                {
                    setLocationPermissionGranted(false);
                    setLocationServicesDisabled(false);
                    setUserLocation(null);
                    setCafes([]);
                    setCanAskLocationAgain(result.canAskAgain);

                    setError(
                        result.canAskAgain
                            ? 'Necesitamos tu ubicación para mostrar cafeterías cercanas.'
                            : 'El acceso a tu ubicación está desactivado. Habilitalo desde los ajustes del teléfono para ver las cafeterías cercanas.'
                    );

                    return;
                }

                if (result.status === 'services-disabled')
                {
                    setLocationPermissionGranted(false);
                    setUserLocation(null);
                    setCafes([]);
                    setLocationServicesDisabled(true);

                    setError(
                        'La ubicación del teléfono está desactivada. Activala para ver las cafeterías cercanas.'
                    );

                    return;
                }

                const location = result.location;

                setCanAskLocationAgain(true);
                setLocationPermissionGranted(true);
                setLocationServicesDisabled(false);

                selectedLocationRef.current = location;
                movementCandidateRef.current = null;

                await updateNearbyCafesFromLocation(location);
            }
            catch (error)
            {
                console.error(
                    'Error al actualizar ubicación y cafeterías:',
                    error
                );

                if (requestId === requestIdRef.current)
                {
                    setError(
                        'No se pudieron cargar las cafeterías cercanas.'
                    );
                }
            }
            finally
            {
                manualRefreshInProgressRef.current = false;
                setLoading(false);
            }
        }, [updateNearbyCafesFromLocation]);

    const autoRefreshNearbyCafes =
        useCallback(
            async (location: UserLocation) => {
                const now = Date.now();

                if (
                    autoRefreshInProgressRef.current ||
                    manualRefreshInProgressRef.current
                )
                {
                    return;
                }

                if (
                    now -
                        lastAutoRefreshRef.current <
                    AUTO_REFRESH_COOLDOWN_MS
                )
                {
                    return;
                }

                try
                {
                    autoRefreshInProgressRef.current =
                        true;

                    lastAutoRefreshRef.current =
                        now;

                    await updateNearbyCafesFromLocation(
                        location
                    );
                }
                finally
                {
                    autoRefreshInProgressRef.current =
                        false;
                }
            },
            [updateNearbyCafesFromLocation]
        );

    const markWaitingForLocationSettings =
        useCallback(() => {
            waitingForLocationSettings.current =
                true;
        }, []);

    const enableLocationServices =
        useCallback(async () => {
            if (Platform.OS !== 'android')
            {
                // iOS no permite activar la ubicación desde la app:
                // reintentamos por si el usuario la prendió a mano.
                await refreshNearbyCafes();
                return;
            }

            try
            {
                await Location.enableNetworkProviderAsync();
            }
            catch
            {
                // El usuario canceló el diálogo: dejamos el mensaje como está.
                return;
            }

            await refreshNearbyCafes();
        }, [refreshNearbyCafes]);

    useEffect(() => {
        void refreshNearbyCafes();
    }, [refreshNearbyCafes]);

    useEffect(() => {
        if (!locationPermissionGranted)
        {
            return;
        }

        let subscription:
            Awaited<
                ReturnType<
                    typeof watchUserLocation
                >
            > | null = null;

        let cancelled = false;

        const startLocationWatch =
            async () => {
                try
                {
                    subscription =
                        await watchUserLocation(
                            (location) => {
                                if (cancelled)
                                {
                                    return;
                                }

                                const selectedLocation =
                                    selectedLocationRef.current;

                                if (!selectedLocation)
                                {
                                    selectedLocationRef.current =
                                        location;

                                    setUserLocation(
                                        location
                                    );

                                    return;
                                }

                                const distanceMeters =
                                    calculateDistanceMeters(
                                        selectedLocation,
                                        location
                                    );

                                const currentAccuracy =
                                    selectedLocation.accuracy ??
                                    Number.POSITIVE_INFINITY;

                                const newAccuracy =
                                    location.accuracy ??
                                    Number.POSITIVE_INFINITY;

                                if (
                                    distanceMeters >=
                                    MOVEMENT_THRESHOLD_METERS
                                )
                                {
                                    const candidate =
                                        movementCandidateRef.current;

                                    if (!candidate)
                                    {
                                        movementCandidateRef.current =
                                            location;

                                        return;
                                    }

                                    const candidateDistance =
                                        calculateDistanceMeters(
                                            candidate,
                                            location
                                        );

                                    if (
                                        candidateDistance <=
                                        MOVEMENT_THRESHOLD_METERS
                                    )
                                    {
                                        selectedLocationRef.current =
                                            location;

                                        movementCandidateRef.current =
                                            null;

                                        void autoRefreshNearbyCafes(
                                            location
                                        );

                                        return;
                                    }

                                    movementCandidateRef.current =
                                        location;

                                    return;
                                }

                                movementCandidateRef.current =
                                    null;

                                if (
                                    newAccuracy <
                                    currentAccuracy
                                )
                                {
                                    const accuracyImprovement =
                                        currentAccuracy -
                                        newAccuracy;

                                    selectedLocationRef.current =
                                        location;

                                    if (
                                        accuracyImprovement >=
                                        SIGNIFICANT_ACCURACY_IMPROVEMENT_METERS
                                    )
                                    {
                                        void autoRefreshNearbyCafes(
                                            location
                                        );
                                    }
                                }
                            }
                        );

                    if (cancelled)
                    {
                        subscription.remove();
                    }
                }
                catch (error)
                {
                    console.error(
                        'Error al seguir la ubicación:',
                        error
                    );
                }
            };

        void startLocationWatch();

        return () => {
            cancelled = true;
            subscription?.remove();
        };
    }, [autoRefreshNearbyCafes, locationPermissionGranted]);

    useEffect(() => {
        let previousAppState = AppState.currentState;

        const subscription = AppState.addEventListener(
            'change',
            (nextAppState) => {
                const returnedToForeground =
                    (previousAppState === 'background' ||
                    previousAppState === 'inactive') &&
                    nextAppState === 'active';

                previousAppState = nextAppState;

                if (!returnedToForeground)
                {
                    return;
                }

                waitingForLocationSettings.current = false;

                // Solo consultar el permiso: pedirlo acá arma un loop
                // (ver getCurrentLocation).
                void refreshNearbyCafes({ askPermission: false });
            }
        );

        return () => {
            subscription.remove();
        };
    }, [refreshNearbyCafes]);

    return (
        <NearbyCafesContext.Provider
            value={{
                userLocation,
                cafes,
                searchRadiusMeters,
                canExpandSearch,
                loading,
                error,
                canAskLocationAgain,
                refreshNearbyCafes,
                markWaitingForLocationSettings,
                locationServicesDisabled,
                enableLocationServices,
            }}
        >
            {children}
        </NearbyCafesContext.Provider>
    );
}

export function useNearbyCafes()
{
    const context =
        useContext(NearbyCafesContext);

    if (!context)
    {
        throw new Error(
            'useNearbyCafes debe usarse dentro de NearbyCafesProvider'
        );
    }

    return context;
}