// Regras do pedido de avaliação na loja (`src/lib/reviewPrompt.ts`).
//
// Ficam aqui para poderem mudar por OTA. `REVIEW_PROMPT_ENABLED = false`
// desliga o pedido automático; a linha "Avaliar o Glype" do perfil continua.

export const REVIEW_PROMPT_ENABLED = true;

export const REVIEW_PROMPT_RULES = {
  /** Dias desde a primeira abertura neste aparelho (com esta lógica instalada). */
  minDaysSinceFirstOpen: 3,
  /** Dias distintos em que o app foi aberto. Quem volta é quem gosta. */
  minActiveDays: 3,
  /** Momentos bons acumulados, contando o atual. */
  minHappyMoments: 3,
  /** Intervalo mínimo entre dois pedidos. A Apple ainda limita a 3 por ano. */
  cooldownDays: 120,
  /** Espera depois do momento bom: deixa a tela anterior fechar antes. */
  delayMs: 2000,
} as const;

// Página de avaliação na loja, para a linha do perfil.
export const APP_STORE_ID = '6767755939';
export const ANDROID_PACKAGE = 'com.glype.app';
