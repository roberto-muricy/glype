import { Platform } from 'react-native';
import type { Session, User } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import { createRecoveryClient, getSessionUser, supabase } from '@/src/lib/supabase';
import {
  googleSignInCanceledError,
  isSamePassword,
  isSaveUserFailure,
  normalizeEmail,
  usernameTakenError,
} from '@/src/utils/authErrors';

// Google Sign-In requer um dev build com módulo nativo (não funciona em Expo Go).
// Carregamos preguiçosamente e ignoramos erro caso o módulo não esteja disponível.
type GoogleSigninModule = typeof import('@react-native-google-signin/google-signin');
let googleSignin: GoogleSigninModule['GoogleSignin'] | null = null;

function getGoogleSignin() {
  if (googleSignin) return googleSignin;
  try {
    const mod = require('@react-native-google-signin/google-signin') as GoogleSigninModule;
    mod.GoogleSignin.configure({
      webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    });
    googleSignin = mod.GoogleSignin;
    return googleSignin;
  } catch {
    // Native module ausente (Expo Go). Login com Google ficará indisponível.
    return null;
  }
}

export type AuthUser = User;
export type AuthSession = Session;

export interface SignUpInput {
  email: string;
  password: string;
  username: string;
}

export interface SignInInput {
  email: string;
  password: string;
}

// Cria um novo usuário em auth.users.
// O trigger handle_new_user (migration 0003) lê
// raw_user_meta_data.username e cria a linha em public.profiles.
export async function signUp({ email, password, username }: SignUpInput): Promise<void> {
  const { error } = await supabase.auth.signUp({
    email: normalizeEmail(email),
    password,
    options: {
      data: { username },
    },
  });
  if (!error) return;
  if (isSaveUserFailure(error) && (await usernameExists(username))) throw usernameTakenError();
  throw error;
}

async function usernameExists(username: string): Promise<boolean> {
  const { data } = await supabase
    .from('profiles')
    .select('id')
    .eq('username', username)
    .maybeSingle();
  return data != null;
}

export async function signIn({ email, password }: SignInInput): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: normalizeEmail(email),
    password,
  });
  if (error) throw error;
}

export interface ConfirmPasswordResetInput {
  email: string;
  code: string;
  password: string;
}

// Sessão de recuperação já validada, para repetir só a troca da senha se ela
// falhar (senha fraca, rede): o código do email vale uma vez.
let recovery: { email: string; code: string; client: ReturnType<typeof createRecoveryClient> } | null =
  null;

/**
 * Manda por email o código de redefinição. Não diz se a conta existe: o
 * Supabase responde igual nos dois casos.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  recovery = null;
  const { error } = await supabase.auth.resetPasswordForEmail(normalizeEmail(email));
  if (error) throw error;
}

/** Valida o código, grava a senha nova e só então entra no app. */
export async function confirmPasswordReset({
  email: typedEmail,
  code,
  password,
}: ConfirmPasswordResetInput): Promise<void> {
  const email = normalizeEmail(typedEmail);
  if (recovery?.email !== email || recovery.code !== code) {
    recovery = null;
    const client = createRecoveryClient();
    const { error } = await client.auth.verifyOtp({ email, token: code, type: 'recovery' });
    if (error) throw error;
    recovery = { email, code, client };
  }
  const { client } = recovery;

  const { error } = await client.auth.updateUser({ password });
  // Escolher a senha que já era a atual não é erro para quem só quer entrar.
  if (error && !isSamePassword(error)) throw error;

  // Derruba as outras sessões: quem redefine a senha pode estar recuperando a
  // conta de alguém. Falhar aqui não pode impedir a pessoa de entrar.
  await client.auth.signOut({ scope: 'others' }).catch(() => undefined);

  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error('Sessão de recuperação ausente.');
  const { error: sessionError } = await supabase.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
  if (sessionError) throw sessionError;
  recovery = null;
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function getSession(): Promise<AuthSession | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

/**
 * Login com Google usando o seletor de contas nativo.
 * Troca o id_token do Google por uma sessão Supabase.
 * Lança erro se o usuário cancelar ou faltar configuração.
 */
export async function signInWithGoogle(): Promise<void> {
  const GoogleSignin = getGoogleSignin();
  if (!GoogleSignin) {
    throw new Error(
      'Login com Google requer a versão completa do app (não funciona no Expo Go).',
    );
  }

  // Garante que o Google Play Services está disponível (Android)
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

  // Abre o seletor nativo de contas
  const result = await GoogleSignin.signIn();

  // O SDK v16 não rejeita quando o usuário fecha o seletor: resolve com
  // { type: 'cancelled' }. Sem este check caía no "não retornou token" abaixo,
  // mostrando erro na tela e gerando alerta no Sentry por um cancelamento.
  if (result.type === 'cancelled') throw googleSignInCanceledError();

  // SDK v16: o token vem em result.data.idToken
  const idToken = result.data?.idToken;
  if (!idToken) {
    // GLYPE-4: acontece em produção no iOS, em vários aparelhos, e a mensagem
    // sozinha não diz nada — o erro é nosso, não do SDK. O diagnóstico separa
    // "o SDK não devolveu nada" de "devolveu a conta mas sem token", que têm
    // causas diferentes. Nada aqui identifica a pessoa.
    const diag = {
      platform: Platform.OS,
      result_type: result.type,
      has_data: result.data != null,
      has_user: result.data?.user != null,
      has_server_auth_code: result.data?.serverAuthCode != null,
      scopes: result.data?.scopes?.length ?? 0,
      configured_web_client: !!process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      configured_ios_client: !!process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    };
    throw Object.assign(new Error('Google não retornou um token de identidade.'), {
      diag,
    });
  }

  // Troca o token do Google por uma sessão Supabase
  const { error } = await supabase.auth.signInWithIdToken({
    provider: 'google',
    token: idToken,
  });
  if (error) throw error;
}

/**
 * Sign in with Apple using the native Apple Authentication sheet.
 * On success Supabase creates/finds the user and returns a session.
 * Throws if the user cancels or Apple auth is unavailable.
 */
export async function signInWithApple(): Promise<void> {
  // 1. Trigger the native Apple sign-in sheet
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
  });

  if (!credential.identityToken) {
    throw new Error('Apple não retornou um token de identidade.');
  }

  // 2. Exchange the Apple identity token for a Supabase session
  const { error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: credential.identityToken,
  });

  if (error) throw error;

  // 3. If Apple provided a name (first sign-in only), update the profile
  const fullName = [
    credential.fullName?.givenName,
    credential.fullName?.familyName,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  if (fullName) {
    // Best-effort: update display_name if still blank
    const user = await getSessionUser();
    if (user) {
      await supabase
        .from('profiles')
        .update({ display_name: fullName })
        .eq('id', user.id)
        .is('display_name', null); // only if not yet set
    }
  }
}
