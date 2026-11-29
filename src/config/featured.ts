/**
 * Jogo em destaque no topo da Home.
 *
 * Trocar o destaque é editar este arquivo e publicar um OTA. Fora da janela
 * `from`–`until` o card não aparece, então ele sai sozinho sem precisar de
 * outro update. Para não ter destaque nenhum, `FEATURED_GAME = null`.
 */

export interface FeaturedGameDef {
  /** `rawg_id` do jogo; a capa e o título vêm do catálogo. */
  rawgId: number;
  /** Primeiro dia em que o card aparece (YYYY-MM-DD, horário do aparelho). */
  from: string;
  /** Último dia em que o card aparece (YYYY-MM-DD, inclusive). */
  until: string;
}

export const FEATURED_GAME: FeaturedGameDef | null = {
  // Grand Theft Auto VI, lançado em 19/11/2026 no PS5.
  rawgId: 972995,
  from: '2026-11-19',
  until: '2027-01-31',
};

export function activeFeaturedGame(now: Date = new Date()): FeaturedGameDef | null {
  if (!FEATURED_GAME) return null;
  const today = toLocalIsoDate(now);
  if (today < FEATURED_GAME.from || today > FEATURED_GAME.until) return null;
  return FEATURED_GAME;
}

function toLocalIsoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
