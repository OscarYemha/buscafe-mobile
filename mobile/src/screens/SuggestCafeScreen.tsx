import { useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamlist } from '../navigation/AppNavigator';
import { useAuth } from '../context/AuthContext';
import { isInvalidSessionError, suggestCafe } from '../services/api';
import { formatWaitTime, isApiError } from '../services/apiError';
import { getErrorMessage } from '../utils/errorMessages';

type Props = NativeStackScreenProps<RootStackParamlist, 'SuggestCafe'>;

/*
 * Sugerir una cafetería que no aparece. Se llega desde la búsqueda (con el
 * nombre que se buscó precargado) o desde Mi cuenta. Oscar la revisa antes
 * de que aparezca.
 */
export default function SuggestCafeScreen({ route, navigation }: Props)
{
    const { isAuthenticated } = useAuth();

    const [name, setName] = useState(route.params?.name ?? '');
    const [address, setAddress] = useState('');
    const [comment, setComment] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const canSubmit = name.trim().length > 0 && address.trim().length > 0 && !isSubmitting;

    const handleSubmit = async () =>
    {
        if (!canSubmit)
        {
            return;
        }

        if (!isAuthenticated)
        {
            Alert.alert(
                'Iniciá sesión',
                'Para sugerir una cafetería tenés que iniciar sesión.',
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

        setIsSubmitting(true);

        try
        {
            await suggestCafe({
                name: name.trim(),
                address: address.trim(),
                comment: comment.trim() || undefined,
            });

            Alert.alert(
                '¡Gracias!',
                'Vamos a revisar tu sugerencia. Si la cafetería está en Google Maps, va a empezar a aparecer en la app.',
                [{ text: 'Aceptar', onPress: () => navigation.goBack() }]
            );
        }
        catch (error)
        {
            // Con la sesión vencida, AuthContext ya cierra la sesión.
            if (isInvalidSessionError(error))
            {
                return;
            }

            console.error('Error al sugerir la cafetería:', error);

            if (isApiError(error) && error.status === 429 && error.retryAfterSeconds !== null)
            {
                Alert.alert(
                    'Demasiadas sugerencias',
                    `Podés volver a intentar en ${formatWaitTime(error.retryAfterSeconds)}.`
                );
                return;
            }

            Alert.alert(
                'No se pudo enviar la sugerencia',
                getErrorMessage(error, 'Intentá nuevamente en un rato.')
            );
        }
        finally
        {
            setIsSubmitting(false);
        }
    };

    return (
        <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
            <KeyboardAvoidingView
                style={styles.container}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            >
                <ScrollView
                    contentContainerStyle={styles.content}
                    keyboardShouldPersistTaps="handled"
                >
                    <Text style={styles.description}>
                        ¿Conocés una cafetería que no aparece? Contanos cuál es y la
                        vamos a revisar.
                    </Text>

                    <Text style={styles.label}>Nombre</Text>
                    <TextInput
                        style={styles.input}
                        value={name}
                        onChangeText={setName}
                        placeholder="Ej.: Café de la Esquina"
                        placeholderTextColor="#9A8578"
                        maxLength={100}
                        editable={!isSubmitting}
                    />

                    <Text style={styles.label}>Dirección o barrio</Text>
                    <TextInput
                        style={styles.input}
                        value={address}
                        onChangeText={setAddress}
                        placeholder="Ej.: Honduras 5000, Palermo"
                        placeholderTextColor="#9A8578"
                        maxLength={200}
                        editable={!isSubmitting}
                    />

                    <Text style={styles.label}>Comentario (opcional)</Text>
                    <TextInput
                        style={[styles.input, styles.multiline]}
                        value={comment}
                        onChangeText={setComment}
                        placeholder="¿Qué tiene de bueno? ¿Abrió hace poco?"
                        placeholderTextColor="#9A8578"
                        multiline
                        maxLength={500}
                        textAlignVertical="top"
                        editable={!isSubmitting}
                    />

                    <TouchableOpacity
                        style={[styles.submitButton, !canSubmit && styles.submitButtonDisabled]}
                        onPress={() => void handleSubmit()}
                        disabled={!canSubmit}
                    >
                        {isSubmitting
                            ? <ActivityIndicator size="small" color="#FFFFFF" />
                            : <Text style={styles.submitButtonText}>Enviar sugerencia</Text>}
                    </TouchableOpacity>
                </ScrollView>
            </KeyboardAvoidingView>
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
        paddingTop: 12,
        paddingBottom: 32,
    },

    description: {
        fontSize: 15,
        lineHeight: 21,
        color: '#7A6254',
    },

    label: {
        marginTop: 20,
        marginBottom: 8,
        fontSize: 15,
        fontWeight: '700',
        color: '#4A2416',
    },

    input: {
        paddingHorizontal: 14,
        paddingVertical: 12,
        backgroundColor: '#FFFFFF',
        borderWidth: 1,
        borderColor: '#E8D9C7',
        borderRadius: 12,
        fontSize: 15,
        color: '#4A2416',
    },

    multiline: {
        minHeight: 100,
    },

    submitButton: {
        marginTop: 28,
        alignItems: 'center',
        paddingVertical: 15,
        backgroundColor: '#6B3A22',
        borderRadius: 14,
    },

    submitButtonDisabled: {
        opacity: 0.45,
    },

    submitButtonText: {
        fontSize: 16,
        fontWeight: '700',
        color: '#FFFFFF',
    },
});
