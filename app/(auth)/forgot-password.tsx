import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/src/hooks/useAuth';
import { PASSWORD_RESET_ENABLED } from '@/src/config/passwordReset';
import { getDraftEmail } from '@/src/lib/authDraft';
import {
  authErrorReason,
  isEmailRateLimited,
  isInvalidEmail,
  isInvalidResetCode,
  isWeakPassword,
  looksLikeEmail,
  normalizeEmail,
} from '@/src/utils/authErrors';
import { Button, Input, Toast } from '@/src/components/ui';
import { tokens } from '@/src/theme/tokens';

const MIN_PASSWORD = 6;

/**
 * Redefinição de senha por código enviado por email (duas etapas na mesma
 * tela). Serve também para quem criou a conta com Apple ou Google e quer ter
 * uma senha.
 */
export default function ForgotPasswordScreen() {
  // A rota existe no bundle mesmo com a chave desligada (glype://forgot-password).
  if (!PASSWORD_RESET_ENABLED) return <Redirect href="/(auth)/login" />;
  return <ForgotPasswordForm />;
}

function ForgotPasswordForm() {
  const { requestPasswordReset, confirmPasswordReset } = useAuth();
  const { t } = useTranslation();
  const router = useRouter();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(getDraftEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  // Trava síncrona contra toque duplo: o código só vale uma vez.
  const inFlight = useRef(false);

  const messageFor = (e: unknown): string => {
    if (isEmailRateLimited(e)) return t('auth.resetRateLimited');
    if (isInvalidEmail(e)) return t('auth.validationEmailInvalid');
    if (isInvalidResetCode(e)) return t('auth.resetInvalidCode');
    if (isWeakPassword(e)) return t('auth.resetWeakPassword');
    if (authErrorReason(e) === 'network') return t('auth.resetNoConnection');
    return t('auth.resetError');
  };

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setResent(false);
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const onSend = (): Promise<void> | void => {
    if (!looksLikeEmail(email)) return setError(t('auth.validationEmailInvalid'));
    return run(async () => {
      await requestPasswordReset(normalizeEmail(email));
      setStep('code');
    });
  };

  const onResend = (): Promise<void> =>
    run(async () => {
      await requestPasswordReset(normalizeEmail(email));
      setCode('');
      setResent(true);
    });

  const onConfirm = (): Promise<void> | void => {
    if (password.length < MIN_PASSWORD) return setError(t('auth.validationPasswordMin'));
    // Dando certo, a sessão nasce e o AuthGate tira a pessoa daqui.
    return run(() => confirmPasswordReset({ email: normalizeEmail(email), code, password }));
  };

  const onChangeEmail = (): void => {
    setStep('email');
    setCode('');
    setPassword('');
    setError(null);
    setResent(false);
  };

  return (
    <SafeAreaView className="flex-1 bg-bg-primary" edges={['top', 'bottom']}>
      <LinearGradient
        colors={[tokens.color.brand.dark, 'transparent']}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 260 }}
        pointerEvents="none"
      />
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="gap-8 py-8">
            <View className="gap-2">
              <Text className="text-display-1 text-text-primary">{t('auth.resetTitle')}</Text>
              <Text className="text-body-lg text-text-secondary">
                {step === 'email' ? t('auth.resetIntro') : t('auth.resetCodeSent', { email: normalizeEmail(email) })}
              </Text>
            </View>

            {step === 'email' ? (
              <>
                <View className="gap-3">
                  <Input
                    placeholder={t('auth.email')}
                    value={email}
                    onChangeText={(v) => {
                      setEmail(v);
                      setError(null);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    keyboardType="email-address"
                    autoComplete="email"
                    textContentType="emailAddress"
                    onSubmitEditing={onSend}
                    returnKeyType="send"
                  />
                  {error && <Toast variant="danger" title={error} />}
                </View>
                <View className="gap-3">
                  <Button
                    label={t('auth.resetSendCode')}
                    onPress={onSend}
                    loading={busy}
                    disabled={!normalizeEmail(email)}
                    size="lg"
                  />
                  <Button
                    variant="ghost"
                    label={t('auth.resetBackToLogin')}
                    onPress={() => router.replace('/(auth)/login')}
                    disabled={busy}
                  />
                </View>
              </>
            ) : (
              <>
                <View className="gap-3">
                  <Input
                    placeholder={t('auth.resetCode')}
                    value={code}
                    onChangeText={(v) => {
                      setCode(v.replace(/\D/g, ''));
                      setError(null);
                    }}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    maxLength={10}
                  />
                  <Input
                    placeholder={t('auth.resetNewPassword')}
                    value={password}
                    onChangeText={(v) => {
                      setPassword(v);
                      setError(null);
                    }}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    autoComplete="password-new"
                    textContentType="newPassword"
                    onSubmitEditing={onConfirm}
                    returnKeyType="done"
                  />
                  {error && <Toast variant="danger" title={error} />}
                  {resent && <Toast variant="success" title={t('auth.resetResent')} />}
                </View>
                <View className="gap-3">
                  <Button
                    label={t('auth.resetConfirm')}
                    onPress={onConfirm}
                    loading={busy}
                    disabled={code.length < 6 || !password}
                    size="lg"
                  />
                  <Button
                    variant="ghost"
                    label={t('auth.resetResend')}
                    onPress={onResend}
                    disabled={busy}
                  />
                  <Button
                    variant="ghost"
                    label={t('auth.resetChangeEmail')}
                    onPress={onChangeEmail}
                    disabled={busy}
                  />
                </View>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
