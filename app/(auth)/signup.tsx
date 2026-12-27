import { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Link, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/src/hooks/useAuth';
import { track } from '@/src/lib/analytics';
import { getDraftEmail } from '@/src/lib/authDraft';
import {
  authErrorReason,
  isEmailRateLimited,
  isInvalidEmail,
  isUserAlreadyRegistered,
  isUsernameTaken,
  isWeakPassword,
  looksLikeEmail,
} from '@/src/utils/authErrors';
import { cleanUsername, MIN_USERNAME } from '@/src/utils/username';
import { Button, Input, Toast } from '@/src/components/ui';
import { tokens } from '@/src/theme/tokens';

// Só o motivo vai para o analytics, nunca o que a pessoa digitou.
const BLOCKED_MESSAGE = {
  username_short: 'auth.validationUsernameMin',
  email_invalid: 'auth.validationEmailInvalid',
  password_short: 'auth.validationPasswordMin',
} as const;

function blockedReason(
  username: string,
  email: string,
  password: string,
): keyof typeof BLOCKED_MESSAGE | null {
  if (username.length < MIN_USERNAME) return 'username_short';
  if (!looksLikeEmail(email)) return 'email_invalid';
  if (password.length < 6) return 'password_short';
  return null;
}

// A mensagem do servidor vem em inglês e não diz o que fazer: nunca vai pra tela.
function errorKey(e: unknown): string {
  // Email já cadastrado costuma ser conta criada com Apple ou Google:
  // a pessoa tenta criar de novo em vez de entrar pelo botão social.
  if (isUserAlreadyRegistered(e)) return 'auth.emailAlreadyUsed';
  if (isUsernameTaken(e)) return 'auth.usernameTaken';
  if (isInvalidEmail(e)) return 'auth.validationEmailInvalid';
  if (isWeakPassword(e)) return 'auth.resetWeakPassword';
  if (isEmailRateLimited(e)) return 'auth.resetRateLimited';
  if (authErrorReason(e) === 'network') return 'auth.resetNoConnection';
  return 'auth.errorSigningUp';
}

export default function SignupScreen() {
  const { signUp } = useAuth();
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState(getDraftEmail);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const finalUsername = cleanUsername(username);

  // Retrato do formulário para o `signup_abandoned`. Não registra quem fecha o
  // app com a tela aberta: aí o último evento da pessoa é o `$screen signup`.
  const attempted = useRef(false);
  const done = useRef(false);
  const filled = useRef({ had_username: false, had_email: false, had_password: false });
  useEffect(() => {
    filled.current = { had_username: !!username, had_email: !!email, had_password: !!password };
  }, [username, email, password]);
  useFocusEffect(
    useCallback(
      () => () => {
        if (done.current) return;
        track('signup_abandoned', { ...filled.current, attempted: attempted.current });
      },
      [],
    ),
  );

  const clearError = () => setError(null);

  const onSubmit = async (): Promise<void> => {
    if (submitting) return;
    attempted.current = true;
    const blocked = blockedReason(finalUsername, email, password);
    if (blocked) {
      track('signup_blocked', { reason: blocked });
      setError(t(BLOCKED_MESSAGE[blocked]));
      return;
    }

    setError(null);
    setSubmitting(true);
    // Antes da resposta: dando certo, o AuthGate tira a pessoa daqui na hora.
    done.current = true;
    try {
      await signUp({ email, password, username: finalUsername });
      setSuccess(true);
    } catch (e) {
      done.current = false;
      setError(t(errorKey(e)));
    } finally {
      setSubmitting(false);
    }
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
            {/* Header */}
            <View className="gap-2">
              <Text className="text-display-1 text-text-primary">{t('auth.signUp')}</Text>
              <Text className="text-body-lg text-text-secondary">
                {t('auth.signupSubtitle')}
              </Text>
            </View>

            {success ? (
              /* Confirmação de email */
              <View className="gap-4">
                <Toast
                  variant="success"
                  title={t('auth.accountCreated')}
                  description={t('auth.accountCreatedDesc')}
                />
                <Link href="/(auth)/login" asChild>
                  <Button label={t('auth.goToLogin')} size="lg" />
                </Link>
              </View>
            ) : (
              <>
                {/* Campos */}
                <View className="gap-3">
                  <View>
                    <Input
                      placeholder={t('auth.username')}
                      value={username}
                      onChangeText={(v) => { setUsername(v); clearError(); }}
                      autoCapitalize="none"
                      // Username/email não são palavras de dicionário: a
                      // autocorreção do iOS as reescreve e quebra o cadastro.
                      autoCorrect={false}
                      spellCheck={false}
                      autoComplete="username"
                      textContentType="username"
                    />
                    <Text className="text-caption text-text-tertiary mt-1 ml-1">
                      {finalUsername && finalUsername !== username.trim()
                        ? t('auth.usernamePreview', { username: finalUsername })
                        : t('auth.usernameHint')}
                    </Text>
                  </View>
                  <Input
                    placeholder={t('auth.email')}
                    value={email}
                    onChangeText={(v) => { setEmail(v); clearError(); }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    keyboardType="email-address"
                    autoComplete="email"
                    textContentType="emailAddress"
                  />
                  <Input
                    placeholder={t('auth.password')}
                    value={password}
                    onChangeText={(v) => { setPassword(v); clearError(); }}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    autoComplete="password-new"
                    textContentType="newPassword"
                    onSubmitEditing={onSubmit}
                    returnKeyType="done"
                  />
                  {error && <Toast variant="danger" title={error} />}
                </View>

                {/* Ações */}
                <View className="gap-3">
                  <Button
                    label={submitting ? t('auth.creatingAccount') : t('auth.signUp')}
                    onPress={onSubmit}
                    loading={submitting}
                    // Sempre ativo: apagado, não dizia qual campo faltava.
                    disabled={submitting}
                    size="lg"
                  />
                  <Link href="/(auth)/login" asChild>
                    <Button variant="ghost" label={t('auth.hasAccountLogin')} />
                  </Link>
                </View>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
