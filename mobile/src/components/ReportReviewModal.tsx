import {
    ActivityIndicator,
    Modal,
    Pressable,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { ReportReason } from '../services/api';

const REASONS: { value: ReportReason; label: string }[] = [
    { value: 'OFFENSIVE', label: 'Lenguaje ofensivo' },
    { value: 'SPAM', label: 'Spam o publicidad' },
    { value: 'OFF_TOPIC', label: 'No habla de la cafetería' },
    { value: 'OTHER', label: 'Otro motivo' },
];

type Props = {
    visible: boolean;
    isSubmitting: boolean;
    onSelect: (reason: ReportReason) => void;
    onClose: () => void;
};

/*
 * Ventana para elegir el motivo de una denuncia. Un Alert no alcanza:
 * en Android muestra como mucho tres botones.
 */
export default function ReportReviewModal({ visible, isSubmitting, onSelect, onClose }: Props)
{
    return (
        <Modal
            visible={visible}
            transparent
            animationType="fade"
            onRequestClose={() => !isSubmitting && onClose()}
        >
            <Pressable
                style={styles.backdrop}
                onPress={() => !isSubmitting && onClose()}
            >
                {/* Tocar la tarjeta no cierra la ventana. */}
                <Pressable style={styles.card} onPress={() => {}}>
                    <Text style={styles.title}>Denunciar reseña</Text>
                    <Text style={styles.subtitle}>
                        ¿Por qué querés denunciarla? La vamos a revisar.
                    </Text>

                    {isSubmitting ? (
                        <ActivityIndicator style={styles.loading} size="large" color="#6B3A22" />
                    ) : (
                        REASONS.map((reason) => (
                            <TouchableOpacity
                                key={reason.value}
                                style={styles.option}
                                onPress={() => onSelect(reason.value)}
                                accessibilityRole="button"
                            >
                                <Text style={styles.optionText}>{reason.label}</Text>
                            </TouchableOpacity>
                        ))
                    )}

                    <TouchableOpacity
                        style={styles.cancel}
                        onPress={onClose}
                        disabled={isSubmitting}
                    >
                        <Text style={styles.cancelText}>Cancelar</Text>
                    </TouchableOpacity>
                </Pressable>
            </Pressable>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        justifyContent: 'center',
        paddingHorizontal: 28,
        backgroundColor: 'rgba(40, 20, 10, 0.45)',
    },

    card: {
        padding: 20,
        backgroundColor: '#FFFFFF',
        borderRadius: 18,
    },

    title: {
        fontSize: 18,
        fontWeight: '700',
        color: '#4A2416',
    },

    subtitle: {
        marginTop: 6,
        marginBottom: 10,
        fontSize: 14,
        lineHeight: 20,
        color: '#7A6254',
    },

    loading: {
        marginVertical: 40,
    },

    option: {
        paddingVertical: 13,
        borderBottomWidth: 1,
        borderBottomColor: '#F0E5D8',
    },

    optionText: {
        fontSize: 16,
        color: '#4A2416',
    },

    cancel: {
        marginTop: 12,
        alignSelf: 'flex-end',
        paddingVertical: 8,
        paddingHorizontal: 4,
    },

    cancelText: {
        fontSize: 15,
        fontWeight: '600',
        color: '#6B3A22',
    },
});
