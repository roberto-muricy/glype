// Pedido de avaliação na loja.
//
// Usa a janela nativa (SKStoreReviewController no iOS, In-App Review no
// Android) e não um pop-up próprio: a Apple recusa pedido de avaliação
// customizado (diretriz 5.6.1) e o Google proíbe perguntar qualquer coisa —
// inclusive "está gostando?" — antes da janela dele. A janela é decidida pelo
// sistema: o iOS mostra no máximo 3 vezes por ano e pode não mostrar nenhuma,
// e nenhum dos dois conta ao app se a pessoa viu ou avaliou.
//
// Por isso o que controlamos é *quando pedir*: só depois de um momento bom
// (review publicada, sessão de Descobrir com jogos salvos, recap visto), para
// quem já voltou ao app em alguns dias diferentes, e nunca duas vezes perto.
//
// O módulo nativo só existe a partir do binário que o incluiu. Em binários
// antigos tudo aqui vira no-op, então este código pode ir por OTA.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import {
  ANDROID_PACKAGE,
  APP_STORE_ID,
  REVIEW_PROMPT_ENABLED,
  REVIEW_PROMPT_RULES as RULES,
} from '@/src/config/reviewPrompt';
import { track } from '@/src/lib/analytics';

export type HappyMoment = 'review_created' | 'discover_session' | 'recap_viewed' | 'stats_viewed';

type State = {
  firstOpenAt: string;
  /** Dias (AAAA-MM-DD) em que o app foi aberto; só os mais recentes. */
  activeDays: string[];
  happyMoments: number;
  lastAskAt: string | null;
  asks: number;
};

const KEY = 'glype:review-prompt';
const MAX_DAYS_KEPT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// Um pedido por abertura do app, no máximo.
let askedThisSession = false;
// Serializa leitura-e-escrita: dois momentos seguidos não podem se sobrescrever.
let queue: Promise<unknown> = Promise.resolve();

function today(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

async function load(): Promise<State> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as State;
  } catch {
    /* começa do zero */
  }
  return {
    firstOpenAt: new Date().toISOString(),
    activeDays: [],
    happyMoments: 0,
    lastAskAt: null,
    asks: 0,
  };
}

async function save(state: State): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* best-effort */
  }
}

function update<T>(fn: (state: State) => Promise<T> | T): Promise<T> {
  const run = queue.then(async () => {
    const state = await load();
    const result = await fn(state);
    await save(state);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

type StoreReviewModule = {
  isAvailableAsync(): Promise<boolean>;
  requestReview(): Promise<void>;
};

function nativeModule(): StoreReviewModule | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  return requireOptionalNativeModule<StoreReviewModule>('ExpoStoreReview');
}

/** Por que não pedir agora; `null` quando pode. */
function blockReason(state: State, now = Date.now()): string | null {
  if (now - Date.parse(state.firstOpenAt) < RULES.minDaysSinceFirstOpen * DAY_MS) return 'too_new';
  if (state.activeDays.length < RULES.minActiveDays) return 'few_active_days';
  if (state.happyMoments < RULES.minHappyMoments) return 'few_moments';
  if (state.lastAskAt && now - Date.parse(state.lastAskAt) < RULES.cooldownDays * DAY_MS) {
    return 'cooldown';
  }
  return null;
}

/** Marca o dia como ativo. Chamado na abertura e ao voltar do background. */
export function recordActiveDay(): Promise<void> {
  return update((state) => {
    const day = today();
    if (!state.activeDays.includes(day)) {
      state.activeDays = [...state.activeDays, day].slice(-MAX_DAYS_KEPT);
    }
  }).catch(() => undefined);
}

/** Hook do layout raiz: conta dias de uso. */
export function useActiveDayTracker(): void {
  useEffect(() => {
    recordActiveDay();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') recordActiveDay();
    });
    return () => sub.remove();
  }, []);
}

/**
 * Registra um momento bom e, se a pessoa estiver elegível, pede a avaliação
 * depois de `delayMs` — tempo para a tela que gerou o momento fechar.
 * `canAsk: false` só conta o momento (outro pedido vai aparecer agora).
 */
export function noteHappyMoment(
  trigger: HappyMoment,
  { canAsk = true }: { canAsk?: boolean } = {},
): void {
  if (!REVIEW_PROMPT_ENABLED || askedThisSession) return;
  const mod = nativeModule();

  update(async (state) => {
    state.happyMoments += 1;
    if (!mod || !canAsk || blockReason(state) != null) return false;
    // Marca antes de pedir: se o pedido falhar, não insistimos em seguida.
    state.lastAskAt = new Date().toISOString();
    state.asks += 1;
    askedThisSession = true;
    return { askNumber: state.asks, moments: state.happyMoments };
  })
    .then((ask) => {
      if (!ask || !mod) return;
      setTimeout(async () => {
        try {
          if (!(await mod.isAvailableAsync())) {
            track('review_prompt_failed', { trigger, reason: 'unavailable' });
            return;
          }
          await mod.requestReview();
          track('review_prompt_requested', {
            trigger,
            ask_number: ask.askNumber,
            happy_moments: ask.moments,
          });
        } catch {
          track('review_prompt_failed', { trigger, reason: 'error' });
        }
      }, RULES.delayMs);
    })
    .catch(() => undefined);
}

/**
 * Conta um momento bom quando a pessoa sai de uma tela em que ficou pelo
 * menos `minMs` com conteúdo carregado — sinal de que leu, não de que passou.
 */
export function useHappyMomentOnLeave(
  trigger: HappyMoment,
  ready: boolean,
  minMs = 5000,
): void {
  const readyAt = useRef<number | null>(null);
  useEffect(() => {
    if (ready && readyAt.current == null) readyAt.current = Date.now();
  }, [ready]);
  useEffect(
    () => () => {
      if (readyAt.current != null && Date.now() - readyAt.current >= minMs) {
        noteHappyMoment(trigger);
      }
    },
    [trigger, minMs],
  );
}

/** Abre a página de avaliação na loja (linha "Avaliar o Glype" do perfil). */
export async function openStoreReviewPage(): Promise<boolean> {
  const urls =
    Platform.OS === 'ios'
      ? [`itms-apps://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`,
         `https://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`]
      : [`market://details?id=${ANDROID_PACKAGE}`,
         `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`];
  for (const url of urls) {
    try {
      await Linking.openURL(url);
      track('store_review_opened', { source: 'profile' });
      return true;
    } catch {
      /* tenta a próxima */
    }
  }
  return false;
}
