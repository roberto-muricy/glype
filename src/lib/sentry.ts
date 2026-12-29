// Sentry — crash reporting / error monitoring.
//
// Iniciado no `_layout.tsx` antes do primeiro render.
// Se EXPO_PUBLIC_SENTRY_DSN não estiver configurado (ex.: dev local),
// o Sentry fica desativado — todas as funções viram no-op.
//
// Uso:
//   import { captureException, addBreadcrumb } from '@/src/lib/sentry';
//   try { ... } catch (e) { captureException(e); }

import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra ?? {};
const SENTRY_DSN = (extra['sentryDsn'] as string | undefined) ?? '';

const POSTHOG_HOST = (extra['posthogHost'] as string | undefined) ?? 'https://us.i.posthog.com';

let initialized = false;

// ─── Performance ─────────────────────────────────────────────────────────────

// Sem esta integração o SDK não cria transação nenhuma, e o painel de
// performance fica vazio mesmo com `tracesSampleRate` ligado. Foi o que
// aconteceu até dezembro de 2026.
const navigationIntegration = Sentry.reactNavigationIntegration({
  // Vale também para a abertura: o splash pode levar 11s (3s para checar o
  // update e 8s para baixar), e com o padrão de 1s a medição era descartada.
  routeChangeTimeoutMs: 15_000,
  // Toque que não muda de tela não vira medição.
  useDispatchedActionData: true,
});

let bootSpan: ReturnType<typeof Sentry.startInactiveSpan> | null = null;

/**
 * Chamar na primeira tela de verdade (não na home que monta por um instante
 * antes do login): dá nome à medição da abertura e liga a das telas seguintes.
 * Chamar de novo não tem efeito.
 */
export function startScreenTracing(navigationRef: unknown): void {
  if (!initialized) return;
  navigationIntegration.registerNavigationContainer(navigationRef);
  bootSpan?.end();
  bootSpan = null;
}

const URL_KEYS = ['url', 'http.url'];

/**
 * As consultas ao Supabase levam id de pessoa e texto de busca nos parâmetros
 * da URL. Para medir tempo basta o caminho.
 */
function stripQueries(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  delete data['http.query'];
  delete data['http.fragment'];
  for (const key of URL_KEYS) {
    const value = data[key];
    if (typeof value === 'string') data[key] = value.split(/[?#]/)[0];
  }
}

export function initSentry(): void {
  if (initialized) return;
  if (!SENTRY_DSN) {
    // Sem DSN: nada a inicializar. Logs ficam só no console em dev.
    return;
  }

  Sentry.init({
    dsn: SENTRY_DSN,
    // Em prod, capturamos 10% das transações para performance monitoring.
    tracesSampleRate: __DEV__ ? 1.0 : 0.1,
    // Em dev, desabilitamos envio pra não poluir o dashboard.
    enabled: !__DEV__,
    // Captura erros que escaparam de Error Boundaries do React.
    enableAutoSessionTracking: true,
    integrations: [
      navigationIntegration,
      Sentry.reactNativeTracingIntegration({
        // O envio de eventos do PostHog não faz parte de tela nenhuma.
        shouldCreateSpanForRequest: (url) => !url.startsWith(POSTHOG_HOST),
      }),
    ],
    // Nenhum servidor nosso lê os cabeçalhos de rastreio do Sentry.
    tracePropagationTargets: [],
    beforeSendTransaction: (event) => {
      event.spans?.forEach((span) => stripQueries(span.data));
      stripQueries(event.contexts?.trace?.data);
      delete event.breadcrumbs;
      return event;
    },
    // Não enviamos PII por default (email, IP, etc.).
    sendDefaultPii: false,
    // Aplicação reconhecível no dashboard
    release: Constants.expoConfig?.version,
    environment: __DEV__ ? 'development' : 'production',
    // Filtra ruído típico de RN/Expo
    ignoreErrors: [
      // network errors transientes — agrupa demais e gera spam
      'Network request failed',
      'AbortError',
    ],
  });

  initialized = true;

  // Fica aberto até a primeira tela e segura a medição da abertura, que
  // terminaria sozinha depois de 1s sem atividade.
  bootSpan = Sentry.startInactiveSpan({ name: 'JS até a primeira tela', op: 'app.boot' });
}

/**
 * Captura uma exceção manualmente. No-op se Sentry não inicializado.
 *
 * `context` vira "Additional Data": bom para payloads, ruim para achar o
 * evento depois, porque não é indexado. `tags` aparecem no resumo do evento e
 * dão para filtrar na busca — use para o punhado de valores curtos pelos quais
 * você vai querer agrupar (provider do login, tipo de alvo, etc).
 */
export function captureException(
  error: unknown,
  context?: Record<string, unknown>,
  tags?: Record<string, string>,
): void {
  if (!initialized) {
    if (__DEV__) console.error('[Sentry/dev]', error, context, tags);
    return;
  }
  Sentry.withScope((scope) => {
    if (context) {
      for (const [k, v] of Object.entries(context)) {
        scope.setExtra(k, v);
      }
    }
    if (tags) {
      for (const [k, v] of Object.entries(tags)) {
        scope.setTag(k, v);
      }
    }
    Sentry.captureException(error);
  });
}

/** Mensagem custom (info/warning/error). Útil pra "shouldn't happen" sem throw. */
export function captureMessage(
  message: string,
  level: 'info' | 'warning' | 'error' = 'info',
): void {
  if (!initialized) {
    if (__DEV__) console.log(`[Sentry/dev/${level}]`, message);
    return;
  }
  Sentry.captureMessage(message, level);
}

/** Adiciona breadcrumb (rastro) — aparece anexado a erros futuros. */
export function addBreadcrumb(
  message: string,
  category: string = 'app',
  data?: Record<string, unknown>,
): void {
  if (!initialized) return;
  Sentry.addBreadcrumb({
    message,
    category,
    level: 'info',
    data,
  });
}

/** Identifica o usuário atual (id apenas — sem PII). Chamar no login. */
export function setSentryUser(userId: string | null): void {
  if (!initialized) return;
  Sentry.setUser(userId ? { id: userId } : null);
}

export { Sentry };
