// Quando pedir a permissão de notificações.
//
// Nunca ao abrir o app. Só depois de dois momentos:
//   1. fim do onboarding, se a pessoa seguiu alguém ("saiba quando seguirem
//      você de volta");
//   2. review publicada (criação, não edição).
// Antes da janela do sistema aparece uma tela própria, com "Ativar" e "Agora
// não". "Agora não" não chama a janela do sistema, para não gastar o único
// pedido que o iOS permite. A tela aparece no máximo 2 vezes por aparelho,
// com 14 dias entre elas, e uma vez por abertura.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { PUSH_ENABLED, PUSH_PROMPT_RULES as RULES } from '@/src/config/push';
import { getPushPermission, isPushAvailable } from '@/src/lib/push';
import { noteHappyMoment } from '@/src/lib/reviewPrompt';
import { useAuthStore } from '@/src/stores/auth';

export type PushPromptTrigger = 'onboarding' | 'review_created';

type State = { asks: number; lastAskAt: string | null };

const KEY = 'glype:push-prompt';
const DAY_MS = 24 * 60 * 60 * 1000;

let askedThisSession = false;

/** A tela própria lê daqui o que mostrar. */
export const usePushPromptStore = create<{
  trigger: PushPromptTrigger | null;
  show: (trigger: PushPromptTrigger) => void;
  hide: () => void;
}>((set) => ({
  trigger: null,
  show: (trigger) => set({ trigger }),
  hide: () => set({ trigger: null }),
}));

async function load(): Promise<State> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as State;
  } catch {
    /* começa do zero */
  }
  return { asks: 0, lastAskAt: null };
}

function eligible(state: State, now = Date.now()): boolean {
  if (state.asks >= RULES.maxAsks) return false;
  if (state.lastAskAt && now - Date.parse(state.lastAskAt) < RULES.retryAfterDays * DAY_MS) {
    return false;
  }
  return true;
}

/**
 * Mostra a tela própria se a pessoa estiver elegível. Devolve se vai mostrar,
 * para o pedido de avaliação na loja não aparecer no mesmo momento.
 */
export async function maybeAskForPush(trigger: PushPromptTrigger): Promise<boolean> {
  if (!PUSH_ENABLED || askedThisSession || !isPushAvailable()) return false;
  const { session, profile } = useAuthStore.getState();
  // Quem desligou no perfil já respondeu.
  if (!session || profile?.push_enabled === false) return false;

  const permission = await getPushPermission();
  if (!permission || permission.granted || !permission.canAskAgain) return false;

  const state = await load();
  if (askedThisSession || !eligible(state)) return false;

  askedThisSession = true;
  await AsyncStorage.setItem(
    KEY,
    JSON.stringify({ asks: state.asks + 1, lastAskAt: new Date().toISOString() }),
  ).catch(() => undefined);

  setTimeout(() => usePushPromptStore.getState().show(trigger), RULES.delayMs);
  return true;
}

/**
 * Depois de publicar uma review: o pedido de notificações tem a vez; o de
 * avaliação na loja só conta o momento bom quando o outro vai aparecer.
 */
export function onReviewPublished(): void {
  maybeAskForPush('review_created')
    .catch(() => false)
    .then((asking) => noteHappyMoment('review_created', { canAsk: !asking }));
}
