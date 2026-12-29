import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/src/hooks/useAuth';
import { track } from '@/src/lib/analytics';
import { setDraftEmail } from '@/src/lib/authDraft';
import { PASSWORD_RESET_ENABLED } from '@/src/config/passwordReset';
import { Button, GlypeLogo, Input, Toast } from '@/src/components/ui';
import { tokens } from '@/src/theme/tokens';
import {
  isEmailNotConfirmed,
  isInvalidCredentials,
  isInvalidEmail,
  isNetworkError,
  isSignInCanceled,
  looksLikeEmail,
} from '@/src/utils/authErrors';

export default function LoginScreen() {
  const { signIn, signInWithApple, signInWithGoogle } = useAuth();
  const router = useRouter();
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Credenciais recusadas: quase sempre é gente nova, que ainda não tem conta.
  const [offerSignup, setOfferSignup] = useState(false);
  // Largura medida do container — o botão nativo da Apple precisa de
  // dimensões numéricas fixas (não respeita % nem position absolute).
  const [socialBtnWidth, setSocialBtnWidth] = useState(0);

  const socialBusy = appleLoading || googleLoading;
  // Trava síncrona contra toque duplo: `socialBusy` só atualiza no próximo
  // render, então dois toques rápidos passariam. No iOS, uma segunda
  // solicitação da Apple encerra a primeira com erro genérico (código 1000).
  const socialInFlight = useRef(false);

  const clearError = (): void => {
    setError(null);
    setOfferSignup(false);
  };

  const openSignup = (source: 'login' | 'login_error'): void => {
    track('signup_opened', { source });
    setDraftEmail(email);
    router.push('/(auth)/signup');
  };

  const onSubmit = async (): Promise<void> => {
    clearError();
    if (!looksLikeEmail(email)) {
      setError(t('auth.validationEmailInvalid'));
      return;
    }
    setSubmitting(true);
    try {
      await signIn({ email, password });
    } catch (e) {
      // Mensagem do Supabase vem em inglês e não distingue senha errada de
      // conta sem senha (criada por login social) — que é o caso mais comum.
      // Com a redefinição ligada, a mensagem aponta para ela também: quem
      // erra a senha tende a desistir ou a criar outra conta com Apple.
      setOfferSignup(isInvalidCredentials(e));
      setError(
        isInvalidCredentials(e)
          ? t(PASSWORD_RESET_ENABLED ? 'auth.wrongCredentialsReset' : 'auth.wrongCredentials')
          : isEmailNotConfirmed(e)
            ? t('auth.emailNotConfirmed')
            : isInvalidEmail(e)
              ? t('auth.validationEmailInvalid')
              : isNetworkError(e)
                ? t('auth.noConnection')
                : t('auth.errorSigningIn'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const onAppleSignIn = async (): Promise<void> => {
    if (socialInFlight.current) return;
    socialInFlight.current = true;
    clearError();
    setAppleLoading(true);
    try {
      await signInWithApple();
      // Navigation handled automatically by AuthGate / onAuthStateChange
    } catch (e: unknown) {
      if (isSignInCanceled(e)) return; // usuário fechou a janela — silencioso
      // Mensagem do provedor nunca vai pra tela: o que vinha da Apple era
      // "Bad ID token", em inglês e sem dizer o que fazer. O detalhe técnico
      // fica no Sentry (GLYPE-5), com a tag provider.
      setError(t(isNetworkError(e) ? 'auth.noConnection' : 'auth.errorWithApple'));
    } finally {
      socialInFlight.current = false;
      setAppleLoading(false);
    }
  };

  const onGoogleSignIn = async (): Promise<void> => {
    if (socialInFlight.current) return;
    socialInFlight.current = true;
    clearError();
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
      // Navigation handled automatically by AuthGate / onAuthStateChange
    } catch (e: unknown) {
      if (isSignInCanceled(e)) return; // usuário fechou o seletor — silencioso
      setError(t(isNetworkError(e) ? 'auth.noConnection' : 'auth.errorWithGoogle'));
    } finally {
      socialInFlight.current = false;
      setGoogleLoading(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-bg-primary" edges={['top', 'bottom']}>
      {/* Gradient decorativo no topo */}
      <LinearGradient
        colors={[tokens.color.brand.dark, 'transparent']}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 260 }}
        pointerEvents="none"
      />

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Rola para caber com o teclado aberto em aparelho pequeno. */}
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="px-6 gap-8 py-6">
            {/* Logo */}
            <View className="gap-3">
              <GlypeLogo size={40} tone="blue" />
              <Text className="text-body-lg text-text-secondary">
                {t('auth.tagline')}
              </Text>
            </View>

            {/* Campos */}
            <View className="gap-3">
              <Input
                placeholder={t('auth.email')}
                value={email}
                onChangeText={(v) => { setEmail(v); clearError(); }}
                autoCapitalize="none"
                // Sem isso o iOS "corrige" o email enquanto o usuário digita
                // (ex: robertomuricy → robertomuricu) e o login falha.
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
                autoComplete="password"
                textContentType="password"
                onSubmitEditing={onSubmit}
                returnKeyType="done"
              />
              {error && <Toast variant="danger" title={error} />}
              {offerSignup && (
                <Button
                  variant="secondary"
                  label={t('auth.createWithThisEmail')}
                  onPress={() => openSignup('login_error')}
                  disabled={submitting || socialBusy}
                />
              )}
              {PASSWORD_RESET_ENABLED && (
                <Pressable
                  onPress={() => {
                    setDraftEmail(email);
                    router.push('/(auth)/forgot-password' as never);
                  }}
                  disabled={submitting || socialBusy}
                  accessibilityRole="button"
                  hitSlop={10}
                  style={styles.forgot}
                >
                  <Text style={styles.forgotText}>{t('auth.forgotPassword')}</Text>
                </Pressable>
              )}
            </View>

            {/* Ações */}
            <View
              className="gap-3"
              onLayout={(e) => setSocialBtnWidth(e.nativeEvent.layout.width)}
            >
              <Button
                label={submitting ? t('auth.signingIn') : t('auth.signIn')}
                onPress={onSubmit}
                loading={submitting}
                disabled={submitting || socialBusy || !email || !password}
                size="lg"
              />

              {/* Separador */}
              <View className="flex-row items-center gap-3">
                <View className="flex-1 h-px bg-border-subtle" />
                <Text style={{ fontFamily: tokens.fontFamily.regular, fontSize: 12, color: tokens.color.text.tertiary }}>
                  {t('auth.or')}
                </Text>
                <View className="flex-1 h-px bg-border-subtle" />
              </View>

              {/* Apple Sign In — disponível apenas no iOS.
                  O componente nativo exige width/height numéricos fixos:
                  usamos a largura medida do container. */}
              {Platform.OS === 'ios' && socialBtnWidth > 0 && (
                // O botão nativo não tem `disabled`: o wrapper bloqueia toques e
                // esmaece enquanto um login social está em andamento, como o do Google.
                <View
                  pointerEvents={socialBusy ? 'none' : 'auto'}
                  style={socialBusy ? styles.socialBusy : undefined}
                >
                  <AppleAuthentication.AppleAuthenticationButton
                    buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                    buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                    cornerRadius={12}
                    style={{ width: socialBtnWidth, height: 48 }}
                    onPress={onAppleSignIn}
                  />
                </View>
              )}

              {/* Google Sign In — iOS + Android */}
              <Pressable
                onPress={onGoogleSignIn}
                disabled={socialBusy}
                accessibilityRole="button"
                accessibilityLabel={t('auth.signInWithGoogle')}
                style={[styles.googleButton, socialBusy && styles.socialBusy]}
              >
                <Ionicons name="logo-google" size={18} color="#1F1F1F" />
                <Text style={styles.googleButtonText}>
                  {googleLoading ? t('auth.signingIn') : t('auth.signInWithGoogle')}
                </Text>
              </Pressable>

              <Button
                variant="ghost"
                label={t('auth.noAccountSignup')}
                onPress={() => openSignup('login')}
                disabled={socialBusy}
              />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  forgot: {
    alignSelf: 'flex-end',
    paddingVertical: 4,
  },
  forgotText: {
    fontFamily: tokens.fontFamily.regular,
    fontSize: 13,
    color: tokens.color.brand.light,
  },
  googleButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  socialBusy: {
    opacity: 0.6,
  },
  googleButtonText: {
    fontFamily: tokens.fontFamily.medium,
    fontSize: 15,
    color: '#1F1F1F',
  },
});
