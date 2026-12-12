/**
 * Jogos mensais do PS Plus Essential, numa linha da Home.
 *
 * A Sony anuncia a lista na última quarta-feira do mês anterior. Para o mês
 * seguinte, basta acrescentar um item aqui e publicar um OTA. Cada mês só
 * aparece dentro de `from`–`until`, então dá para cadastrar com antecedência
 * e o mês vencido sai sozinho. Mês sem cadastro: a linha não aparece.
 *
 * Os `rawgIds` saem da busca do app (games-search); confira que é o jogo
 * certo, não uma coletânea ou edição antiga com o mesmo nome.
 */

export interface PsPlusMonth {
  /** Primeiro dia de resgate (YYYY-MM-DD, horário do aparelho). */
  from: string;
  /** Último dia de resgate (YYYY-MM-DD, inclusive). */
  until: string;
  /** `rawg_id` de cada jogo, na ordem do anúncio. */
  rawgIds: number[];
}

export const PS_PLUS_MONTHS: PsPlusMonth[] = [
  {
    // Dezembro de 2026, anunciado em 25/11/2026: Tony Hawk's Pro Skater 3 + 4,
    // Dragon Ball Xenoverse 2 e Amnesia: The Bunker.
    from: '2026-12-01',
    until: '2027-01-04',
    rawgIds: [998678, 939, 911543],
  },
];

export function activePsPlusMonth(now: Date = new Date()): PsPlusMonth | null {
  const today = toLocalIsoDate(now);
  return PS_PLUS_MONTHS.find((m) => today >= m.from && today <= m.until) ?? null;
}

function toLocalIsoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
