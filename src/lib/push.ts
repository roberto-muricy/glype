// Notificações push: permissão, token do aparelho e toque na notificação.
//
// O envio é do servidor (função `push-digest`, migration 0016): um resumo por
// dia, às 19h no fuso do aparelho. Aqui o app só:
//   - pede a permissão (quem decide *quando* é `src/lib/pushPrompt.ts`);
//   - grava o token Expo em `push_tokens` a cada abertura, com idioma, fuso e
//     versão, pela RPC `register_push_token`;
//   - apaga o token no logout;
//   - abre a tela certa quando a pessoa toca na notificação.
//
// O módulo nativo só existe a partir do binário 1.1.5. O `expo-notifications`
// exige os módulos nativos já ao ser importado, então ele é carregado com
// `require` só depois de conferir que existem. Nos binários antigos tudo aqui
// vira no-op, e este código pode sair por OTA para eles.

import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import type * as NotificationsModule from 'expo-notifications';
import i18n from '@/src/i18n';
import { PUSH_ALLOWED_PATHS, PUSH_ENABLED } from '@/src/config/push';
import { track } from '@/src/lib/analytics';
import { queryClient } from '@/src/lib/queryClient';
import { captureException } from '@/src/lib/sentry';
import { supabase } from '@/src/lib/supabase';
import { notificationKeys } from '@/src/hooks/useNotifications';
import { useAuthStore } from '@/src/stores/auth';

type Notifications = typeof NotificationsModule;

const TOKEN_KEY = 'glype:push-token';
const ANDROID_CHANNEL = 'default';
const EAS_PROJECT_ID = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;

let loaded: Notifications | null | undefined;

/** O `expo-notifications`, ou `null` se este binário não tem o módulo nativo. */
export function notifications(): Notifications | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (!PUSH_ENABLED) return null;
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  if (
    !requireOptionalNativeModule('ExpoPushTokenManager') ||
    !requireOptionalNativeModule('ExpoNotificationPermissionsModule')
  ) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('expo-notifications') as Notifications;
  } catch (e) {
    captureException(e, undefined, { area: 'push_load' });
  }
  return loaded;
}

export function isPushAvailable(): boolean {
  return notifications() != null;
}

export type PushPermission = {
  granted: boolean;
  /** false quando só os ajustes do aparelho podem liberar. */
  canAskAgain: boolean;
};

export async function getPushPermission(): Promise<PushPermission | null> {
  const N = notifications();
  if (!N) return null;
  try {
    const p = await N.getPermissionsAsync();
    const provisional = p.ios?.status === N.IosAuthorizationStatus.PROVISIONAL;
    return { granted: p.granted || provisional, canAskAgain: p.canAskAgain };
  } catch {
    return null;
  }
}

// No Android 13+ a janela de permissão só aparece depois de existir um canal.
async function ensureAndroidChannel(N: Notifications): Promise<void> {
  if (Platform.OS !== 'android') return;
  await N.setNotificationChannelAsync(ANDROID_CHANNEL, {
    name: i18n.t('push.channelName'),
    importance: N.AndroidImportance.DEFAULT,
  });
}

export type PermissionTrigger = 'onboarding' | 'review_created' | 'profile';

/** Mostra a janela do sistema. Devolve se a permissão foi dada. */
export async function requestPushPermission(trigger: PermissionTrigger): Promise<boolean> {
  const N = notifications();
  if (!N) return false;
  try {
    await ensureAndroidChannel(N);
    const p = await N.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: true },
    });
    const granted = p.granted || p.ios?.status === N.IosAuthorizationStatus.PROVISIONAL;
    track('push_permission_result', { status: granted ? 'granted' : 'denied', trigger });
    if (granted) await registerPushToken({ force: true });
    return granted;
  } catch (e) {
    captureException(e, undefined, { area: 'push_permission' });
    return false;
  }
}

// Um registro por abertura por conta; `force` repete (permissão recém-dada).
let registeredFor: string | null = null;
// Buscar o token pode demorar (ou nunca responder, no simulador do iOS 26):
// voltar ao app enquanto isso não dispara outra busca.
let inFlight: Promise<void> | null = null;

/** Grava o token deste aparelho para quem está logado, se houver permissão. */
export function registerPushToken({ force = false } = {}): Promise<void> {
  if (inFlight && !force) return inFlight;
  const run = doRegister(force).finally(() => {
    if (inFlight === run) inFlight = null;
  });
  inFlight = run;
  return run;
}

async function doRegister(force: boolean): Promise<void> {
  const N = notifications();
  const userId = useAuthStore.getState().session?.user.id;
  if (!N || !userId || !EAS_PROJECT_ID) return;
  if (!force && registeredFor === userId) return;

  const permission = await getPushPermission();
  if (!permission?.granted) return;

  try {
    await ensureAndroidChannel(N);
    const { data: token } = await N.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
    // A sessão pode ter mudado enquanto o token era buscado.
    if (useAuthStore.getState().session?.user.id !== userId) return;

    const { error } = await supabase.rpc('register_push_token', {
      p_token: token,
      p_platform: Platform.OS,
      p_locale: i18n.language,
      p_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
      p_app_version: Constants.nativeAppVersion ?? Constants.expoConfig?.version ?? null,
    });
    if (error) throw new Error(error.message);
    registeredFor = userId;
    await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => undefined);
  } catch (e) {
    captureException(e, undefined, { area: 'push_register' });
  }
}

/**
 * Apaga o token deste aparelho no servidor. Chamado antes do logout, enquanto
 * a sessão ainda vale (a policy só deixa apagar o próprio). Não trava o
 * logout: desiste depois de 3s.
 */
export async function unregisterPushToken(): Promise<void> {
  registeredFor = null;
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (!token) return;
  const remove = (async () => {
    await supabase.from('push_tokens').delete().eq('token', token);
    await AsyncStorage.removeItem(TOKEN_KEY);
  })().catch(() => undefined);
  await Promise.race([remove, new Promise((r) => setTimeout(r, 3000))]);
}

/** Esquece o token localmente (conta excluída: o servidor já apagou). */
export async function forgetPushToken(): Promise<void> {
  registeredFor = null;
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => undefined);
}

function pathFrom(response: NotificationsModule.NotificationResponse): string | null {
  const path = response.notification.request.content.data?.path;
  return typeof path === 'string' && (PUSH_ALLOWED_PATHS as readonly string[]).includes(path)
    ? path
    : null;
}

/**
 * Hook do layout raiz: registra o token a cada abertura (e quando a pessoa
 * volta dos ajustes com a permissão liberada) e trata o toque na
 * notificação, inclusive quando ela abriu o app do zero.
 */
export function usePushNotifications(): void {
  const router = useRouter();
  const userId = useAuthStore((s) => s.session?.user.id ?? null);
  const routePending = useAuthStore((s) => s.routePending);
  const pendingPath = useRef<string | null>(null);
  const handled = useRef(new Set<string>());

  const navigateIfReady = () => {
    const state = useAuthStore.getState();
    const path = pendingPath.current;
    if (!path || state.routePending || !state.session) return;
    pendingPath.current = null;
    router.push(path as never);
  };

  // Notificação com o app aberto: mostra o banner, sem som.
  useEffect(() => {
    const N = notifications();
    if (!N) return;
    N.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    const received = N.addNotificationReceivedListener(() => {
      queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount });
      queryClient.invalidateQueries({ queryKey: notificationKeys.list });
    });
    return () => received.remove();
  }, []);

  useEffect(() => {
    if (!userId) return;
    registerPushToken();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') registerPushToken();
    });
    return () => sub.remove();
  }, [userId]);

  // Toque na notificação. A navegação espera o AuthGate decidir a rota, senão
  // o redirecionamento da abertura passa por cima.
  useEffect(() => {
    const N = notifications();
    if (!N) return;

    const onResponse = (response: NotificationsModule.NotificationResponse) => {
      const id = response.notification.request.identifier;
      if (handled.current.has(id)) return;
      handled.current.add(id);
      const types = response.notification.request.content.data?.types;
      track('push_opened', { types: Array.isArray(types) ? types.join(',') : null });
      pendingPath.current = pathFrom(response);
      navigateIfReady();
    };

    const sub = N.addNotificationResponseReceivedListener(onResponse);
    N.getLastNotificationResponseAsync()
      .then((r) => r && onResponse(r))
      .catch(() => undefined);
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!routePending && userId) navigateIfReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routePending, userId]);
}
