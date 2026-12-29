import { useEffect, useRef, useState } from 'react';
import { Stack, useNavigationContainerRef, useRouter, useSegments } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as SplashScreen from 'expo-splash-screen';
import {
  useFonts,
  SpaceGrotesk_500Medium,
  SpaceGrotesk_600SemiBold,
} from '@expo-google-fonts/space-grotesk';
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
} from '@expo-google-fonts/jetbrains-mono';
import { QueryClientProvider } from '@tanstack/react-query';
import { useAuthBootstrap } from '@/src/hooks/useAuth';
import { useAuthStore } from '@/src/stores/auth';
import { queryClient } from '@/src/lib/queryClient';
import { tokens } from '@/src/theme/tokens';
import { initI18n } from '@/src/i18n';
import { initSentry, startScreenTracing } from '@/src/lib/sentry';
import { initAnalytics, track, trackScreen } from '@/src/lib/analytics';
import { ErrorBoundary } from '@/src/components/ui/ErrorBoundary';
import { aguardandoRota, decidirRota } from '@/src/utils/authRoute';
import { wasOnboardingSeen } from '@/src/lib/onboardingSeen';
import { applyUpdateAtStartup } from '@/src/lib/startupUpdate';
import { useActiveDayTracker } from '@/src/lib/reviewPrompt';
import { usePushNotifications } from '@/src/lib/push';
import { PushPromptSheet } from '@/src/components/domain/PushPromptSheet';
import '../global.css';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

// Inicia i18n o quanto antes (top-level) — a Promise resolve antes do
// primeiro render que precisa de traduções.
const i18nReady = initI18n();

// Sentry deve ser inicializado antes de qualquer código que possa falhar.
// É síncrono — não precisa await.
initSentry();

// Analytics é assíncrono — inicia em background; eventos antes do init ficam buffered.
initAnalytics();

/**
 * Reporta cada tela ao PostHog a partir do roteador — num lugar só, em vez de
 * um useEffect em cada uma das 25 telas (onde a próxima tela sempre nasce sem
 * instrumentação). O nome vem do padrão da rota, `game/[rawgId]`, então os IDs
 * não viram telas diferentes no relatório.
 */
/**
 * Manda uma vez por abertura o estado do mecanismo de update.
 *
 * Em setembro descobrimos que os updates OTA não chegavam: de 27 pessoas
 * ativas depois de publicar, 2 rodavam o código novo. Só os eventos dizem se
 * o app chega a perguntar por update e o que o servidor responde — do lado de
 * cá tudo parecia certo. Falha nada disso derruba a abertura do app.
 */
function UpdatesReporter() {
  useEffect(() => {
    if (__DEV__) return; // em dev o expo-updates não roda

    const report = async () => {
      try {
        const Updates = await import('expo-updates');
        track('updates_status', {
          update_id: Updates.updateId ?? null,
          is_embedded: Updates.isEmbeddedLaunch,
          channel: Updates.channel ?? null,
          runtime_version: Updates.runtimeVersion ?? null,
          created_at: Updates.createdAt?.toISOString() ?? null,
          check_automatically: String(Updates.checkAutomatically),
        });

        const check = await Updates.checkForUpdateAsync();
        track('updates_check', {
          is_available: check.isAvailable,
          reason: 'reason' in check ? String(check.reason) : null,
        });
      } catch (e) {
        track('updates_check_failed', {
          message: e instanceof Error ? e.message : String(e),
        });
      }
    };

    report();
  }, []);

  return null;
}

function ScreenTracker() {
  const navigation = useNavigationContainerRef();
  const lastScreen = useRef<string | null>(null);
  // A home montava por um instante antes do redirecionamento para o login, e
  // o PostHog contava isso como visita: quem travou no login parecia alguém
  // que viu a home e foi embora.
  const routePending = useAuthStore((s) => s.routePending);

  useEffect(() => {
    const report = () => {
      if (routePending) return;
      // Antes do container montar, getCurrentRoute só loga erro.
      if (!navigation.isReady()) return;
      const name = navigation.getCurrentRoute()?.name;
      // Trocar de aba emite vários eventos de state para a mesma tela.
      if (!name || name === lastScreen.current) return;
      // `__root`, `_sitemap` e afins são andaimes do expo-router, não tela.
      if (name.startsWith('_')) return;
      startScreenTracing(navigation);
      lastScreen.current = name;
      trackScreen(name);
    };

    report();
    // addListener antes do container montar entra numa fila do react-navigation.
    return navigation.addListener('state', report);
  }, [navigation, routePending]);

  return null;
}

/** Token do aparelho, toque na notificação e a tela de pedir permissão. */
function PushHost() {
  usePushNotifications();
  return <PushPromptSheet />;
}

function AuthGate() {
  const router = useRouter();
  const segments = useSegments();
  const session = useAuthStore((s) => s.session);
  const profile = useAuthStore((s) => s.profile);
  const isLoading = useAuthStore((s) => s.isLoading);
  const onboardingSeen = useAuthStore((s) => s.onboardingSeen);
  const setOnboardingSeen = useAuthStore((s) => s.setOnboardingSeen);
  const setRoutePending = useAuthStore((s) => s.setRoutePending);
  const userId = session?.user.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setOnboardingSeen(null);
    wasOnboardingSeen(userId).then((seen) => {
      if (alive) setOnboardingSeen(seen);
    });
    return () => {
      alive = false;
    };
  }, [userId, setOnboardingSeen]);

  // `isLoading` cobre tanto a leitura da sessão guardada quanto a busca do
  // perfil logo após o login: sem isso a decisão era tomada com o perfil
  // ainda nulo e todo mundo pulava o onboarding.
  const estado = {
    temSessao: session != null,
    generosFavoritos: profile ? (profile.favorite_genres ?? []) : null,
    onboardingVisto: onboardingSeen,
    segmento: segments[0],
  };
  const destino = isLoading ? null : decidirRota(estado);
  const pending = isLoading || destino != null || aguardandoRota(estado);

  useEffect(() => {
    setRoutePending(pending);
  }, [pending, setRoutePending]);

  const segmento = segments[0];
  useEffect(() => {
    if (destino) router.replace(destino as never);
  }, [destino, segmento, router]);

  // Só a primeira leitura da sessão troca o app inteiro pelo carregando. Depois
  // disso, o Stack não pode sair da árvore: desmontado, ele perde a navegação
  // e volta montando a primeira rota, o login. Era o login que piscava entre
  // "Esqueci minha senha" e a home. Quando o perfil é buscado depois do login,
  // quem cobre a tela é a camada de `pending` abaixo (que já inclui
  // `isLoading`).
  const booted = useRef(false);
  if (!isLoading) booted.current = true;

  if (isLoading && !booted.current) {
    return (
      <View
        className="flex-1 items-center justify-center bg-bg-primary"
        style={{ backgroundColor: tokens.color.bg.primary }}
      >
        <ActivityIndicator color={tokens.color.brand.primary} />
      </View>
    );
  }

  return (
    <>
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: tokens.color.bg.primary },
      }}
    >
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="onboarding" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="game/[rawgId]" options={{ presentation: 'modal' }} />
      <Stack.Screen name="review/pick-game" options={{ presentation: 'modal' }} />
      <Stack.Screen name="review/new" options={{ presentation: 'modal' }} />
      <Stack.Screen name="review/[reviewId]" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/[userId]" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/followers" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/edit" options={{ presentation: 'modal' }} />
      <Stack.Screen name="profile/top-games" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/language" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/stats" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/month" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/library" options={{ presentation: 'card' }} />
      <Stack.Screen name="profile/blocked" options={{ presentation: 'card' }} />
      <Stack.Screen name="collection/[id]" options={{ presentation: 'card' }} />
      <Stack.Screen name="discover" options={{ presentation: 'modal' }} />
      <Stack.Screen name="notifications" options={{ presentation: 'card' }} />
    </Stack>
    {/* Cobre a tela de baixo enquanto o redirecionamento não acontece: a home
        piscava antes do login e antes do onboarding. */}
    {pending && (
      <View
        style={[StyleSheet.absoluteFill, { backgroundColor: tokens.color.bg.primary }]}
        className="items-center justify-center"
      >
        <ActivityIndicator color={tokens.color.brand.primary} />
      </View>
    )}
    </>
  );
}

export default function RootLayout() {
  useAuthBootstrap();
  // Dias de uso contam para o pedido de avaliação na loja.
  useActiveDayTracker();

  const [i18nLoaded, setI18nLoaded] = useState(false);
  useEffect(() => {
    i18nReady.then(() => setI18nLoaded(true));
  }, []);

  // No código embutido da loja, aplica o update antes da primeira tela.
  const [updateChecked, setUpdateChecked] = useState(false);
  useEffect(() => {
    applyUpdateAtStartup().finally(() => setUpdateChecked(true));
  }, []);

  const [fontsLoaded] = useFonts({
    SpaceGrotesk_500Medium,
    SpaceGrotesk_600SemiBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
  });

  const ready = fontsLoaded && i18nLoaded && updateChecked;
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  if (!ready) return null;

  return (
    <ErrorBoundary>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider>
            <StatusBar style="light" />
            <ScreenTracker />
            <UpdatesReporter />
            <AuthGate />
            <PushHost />
          </SafeAreaProvider>
        </QueryClientProvider>
      </GestureHandlerRootView>
    </ErrorBoundary>
  );
}
