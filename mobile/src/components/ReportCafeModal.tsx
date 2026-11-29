import { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { CafeReportReason } from '../services/api';

const REASONS: { value: CafeReportReason; label: string }[] = [
    { value: 'CLOSED', label: 'Cerró definitivamente' },
    { value: 'NOT_A_CAFE', label: 'No es una cafetería' },
    { value: 'WRONG_INFO', label: 'La ubicación o los datos están mal' },
    { value: 'OTHER', label: 'Otro' },
];

type Props = {
    visible: boolean;
    isSubmitting: boolean;
    onSubmit: (reason: CafeReportReason, comment: string) => void;
    onClose: () => void;
};

/** Reportar un problema con una cafetería: motivo y comentario opcional. */
export default function ReportCafeModal({ visible, isSubmitting, onSubmit, onClose }: Props)
{
    const [reason, setReason] = useState<CafeReportReason | null>(null);
    const [comment, setComment] = useState('');

    // Cada vez que se abre, empieza vacía.
    useEffect(() =>
    {
        if (visible)
        {
            setReason(null);
            setComment('');
        }
    }, [visible]);

    const close = () => !isSubmitting && onClose();

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <Pressable style={styles.backdrop} onPress={close}>
                    <Pressable style={styles.card} onPress={() => {}}>
                        <Text style={styles.title}>Reportar un problema</Text>
                        <Text style={styles.subtitle}>
                            Contanos qué pasa con este lugar. Lo vamos a revisar.
                        </Text>

                        {REASONS.map((option) => (
                            <TouchableOpacity
                                key={option.value}
                                style={styles.option}
                                onPress={() => setReason(option.value)}
                                disabled={isSubmitting}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: reason === option.value }}
                            >
                                <View style={[styles.radio, reason === option.value && styles.radioSelected]}>
                                    {reason === option.value && <View style={styles.radioDot} />}
                                </View>
                                <Text style={styles.optionText}>{option.label}</Text>
                            </TouchableOpacity>
                        ))}

                        <TextInput
                            style={styles.input}
                            value={comment}
                            onChangeText={setComment}
                            placeholder="Contanos más (opcional)"
                            placeholderTextColor="#9A8578"
                            multiline
                            maxLength={500}
                            textAlignVertical="top"
                            editable={!isSubmitting}
                        />

                        <View style={styles.actions}>
                            <TouchableOpacity style={styles.cancel} onPress={close} disabled={isSubmitting}>
                                <Text style={styles.cancelText}>Cancelar</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[styles.submit, (!reason || isSubmitting) && styles.submitDisabled]}
                                onPress={() => reason && onSubmit(reason, comment.trim())}
                                disabled={!reason || isSubmitting}
                            >
                                {isSubmitting
                                    ? <ActivityIndicator size="small" color="#FFFFFF" />
                                    : <Text style={styles.submitText}>Enviar</Text>}
                            </TouchableOpacity>
                        </View>
                    </Pressable>
                </Pressable>
            </KeyboardAvoidingView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    flex: { flex: 1 },

    backdrop: {
        flex: 1,
        justifyContent: 'center',
        paddingHorizontal: 24,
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
        marginBottom: 8,
        fontSize: 14,
        lineHeight: 20,
        color: '#7A6254',
    },

    option: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 10,
    },

    radio: {
        width: 20,
        height: 20,
        borderRadius: 10,
        borderWidth: 2,
        borderColor: '#B9A391',
        alignItems: 'center',
        justifyContent: 'center',
    },

    radioSelected: {
        borderColor: '#6B3A22',
    },

    radioDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#6B3A22',
    },

    optionText: {
        flex: 1,
        fontSize: 15,
        color: '#4A2416',
    },

    input: {
        marginTop: 10,
        minHeight: 80,
        padding: 12,
        borderWidth: 1,
        borderColor: '#E8D9C7',
        borderRadius: 12,
        fontSize: 15,
        color: '#4A2416',
    },

    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: 12,
        marginTop: 16,
    },

    cancel: {
        paddingVertical: 10,
        paddingHorizontal: 8,
    },

    cancelText: {
        fontSize: 15,
        fontWeight: '600',
        color: '#6B3A22',
    },

    submit: {
        minWidth: 96,
        alignItems: 'center',
        paddingVertical: 10,
        paddingHorizontal: 20,
        backgroundColor: '#6B3A22',
        borderRadius: 12,
    },

    submitDisabled: {
        opacity: 0.45,
    },

    submitText: {
        fontSize: 15,
        fontWeight: '700',
        color: '#FFFFFF',
    },
});
