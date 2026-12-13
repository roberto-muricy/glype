// Notificações push (`src/lib/push.ts`, `src/lib/pushPrompt.ts`).
//
// Ficam aqui para poderem mudar por OTA. `PUSH_ENABLED = false` desliga tudo
// no app: o pedido de permissão, o registro do token e a linha do perfil. O
// envio é desligado no servidor, pelos segredos da função `push-digest`.

export const PUSH_ENABLED = true;

export const PUSH_PROMPT_RULES = {
  /** Vezes que a tela própria aparece neste aparelho, no total. */
  maxAsks: 2,
  /** Espera entre a primeira e a segunda vez. */
  retryAfterDays: 14,
  /** Espera depois do momento: o editor de review leva 0,8s para começar a fechar. */
  delayMs: 1800,
} as const;

/** Rotas que o toque na notificação pode abrir. */
export const PUSH_ALLOWED_PATHS = ['/notifications'] as const;
