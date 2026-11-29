import { useState } from 'react';
import { Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamlist } from '../navigation/AppNavigator';
import { useAuth } from '../context/AuthContext';
import { isInvalidSessionError, reportReview, ReportReason } from '../services/api';
import { formatWaitTime, isApiError } from '../services/apiError';
import { getErrorMessage } from '../utils/errorMessages';
import ReportReviewModal from '../components/ReportReviewModal';
import { CafeReview } from '../types/CafeDetail';

/*
 * Denunciar reseñas: lo comparten el detalle del café y "Todas las
 * reseñas". Devuelve qué se puede denunciar, las ya denunciadas en esta
 * visita y la ventana de motivos para renderizar en la pantalla.
 */
export function useReviewReport()
{
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamlist>>();
    const { isAuthenticated, user } = useAuth();

    const [reportingReviewId, setReportingReviewId] = useState<number | null>(null);
    const [isReporting, setIsReporting] = useState(false);
    const [reportedReviewIds, setReportedReviewIds] = useState<number[]>([]);

    /** Las propias no se pueden denunciar. */
    const canReport = (review: CafeReview) =>
        review.user === null || review.user.id !== user?.id;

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

    const reportModal = (
        <ReportReviewModal
            visible={reportingReviewId !== null}
            isSubmitting={isReporting}
            onSelect={(reason) => void sendReport(reason)}
            onClose={() => setReportingReviewId(null)}
        />
    );

    return {
        canReport,
        isReported: (reviewId: number) => reportedReviewIds.includes(reviewId),
        startReport,
        reportModal,
    };
}
