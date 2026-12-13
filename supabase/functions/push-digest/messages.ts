// Texto do resumo diário. Sem dependências do Deno, para testar no Node.

export type DigestKind = 'comment' | 'follow' | 'like';

export interface DigestItem {
  id: string;
  type: DigestKind;
  actor: string;
  review_id: string | null;
  game: string | null;
}

export interface DigestMessage {
  title?: string;
  body: string;
  kinds: DigestKind[];
}

type Lang = 'pt' | 'en' | 'es';

// Mesmo fallback do app (src/i18n/index.ts).
export function pickLang(locale: string | null | undefined): Lang {
  const base = (locale ?? '').toLowerCase().slice(0, 2);
  return base === 'pt' || base === 'es' ? base : 'en';
}

const COPY = {
  pt: {
    aGame: 'um jogo',
    follow1: (a: string) => `${a} começou a seguir você`,
    followN: (a: string, n: number) =>
      `${a} e mais ${n} ${n === 1 ? 'pessoa' : 'pessoas'} começaram a seguir você`,
    like1: (a: string, g: string) => `${a} curtiu sua review de ${g}`,
    likeOne: (g: string, n: number) => `Sua review de ${g} recebeu ${n} curtidas`,
    likeMany: (n: number) => `Suas reviews receberam ${n} curtidas`,
    comment1: (a: string, g: string) => `${a} comentou sua review de ${g}`,
    commentOne: (g: string, n: number) => `Sua review de ${g} recebeu ${n} comentários`,
    commentMany: (n: number) => `Suas reviews receberam ${n} comentários`,
    more: (n: number) => `E mais ${n} ${n === 1 ? 'novidade' : 'novidades'}`,
  },
  en: {
    aGame: 'a game',
    follow1: (a: string) => `${a} started following you`,
    followN: (a: string, n: number) =>
      `${a} and ${n} ${n === 1 ? 'other' : 'others'} started following you`,
    like1: (a: string, g: string) => `${a} liked your review of ${g}`,
    likeOne: (g: string, n: number) => `Your review of ${g} got ${n} likes`,
    likeMany: (n: number) => `Your reviews got ${n} likes`,
    comment1: (a: string, g: string) => `${a} commented on your review of ${g}`,
    commentOne: (g: string, n: number) => `Your review of ${g} got ${n} comments`,
    commentMany: (n: number) => `Your reviews got ${n} comments`,
    more: (n: number) => `And ${n} more ${n === 1 ? 'update' : 'updates'}`,
  },
  es: {
    aGame: 'un juego',
    follow1: (a: string) => `${a} empezó a seguirte`,
    followN: (a: string, n: number) =>
      `${a} y ${n} ${n === 1 ? 'persona más' : 'personas más'} empezaron a seguirte`,
    like1: (a: string, g: string) => `A ${a} le gustó tu reseña de ${g}`,
    likeOne: (g: string, n: number) => `Tu reseña de ${g} recibió ${n} me gusta`,
    likeMany: (n: number) => `Tus reseñas recibieron ${n} me gusta`,
    comment1: (a: string, g: string) => `${a} comentó tu reseña de ${g}`,
    commentOne: (g: string, n: number) => `Tu reseña de ${g} recibió ${n} comentarios`,
    commentMany: (n: number) => `Tus reseñas recibieron ${n} comentarios`,
    more: (n: number) => `Y ${n} ${n === 1 ? 'novedad más' : 'novedades más'}`,
  },
} as const;

// Ordem de relevância para o título quando há mais de um tipo.
const PRIORITY: DigestKind[] = ['comment', 'follow', 'like'];

// Itens chegam do mais recente para o mais antigo.
function line(kind: DigestKind, items: DigestItem[], lang: Lang): string {
  const c = COPY[lang];
  const latest = items[0];
  const game = latest.game ?? c.aGame;

  if (kind === 'follow') {
    // Seguiu, deixou de seguir e seguiu de novo: conta a pessoa uma vez.
    const others = new Set(items.map((i) => i.actor)).size - 1;
    return others === 0 ? c.follow1(latest.actor) : c.followN(latest.actor, others);
  }

  const reviews = new Set(items.map((i) => i.review_id)).size;
  if (items.length === 1) {
    return kind === 'like' ? c.like1(latest.actor, game) : c.comment1(latest.actor, game);
  }
  if (kind === 'like') {
    return reviews === 1 ? c.likeOne(game, items.length) : c.likeMany(items.length);
  }
  return reviews === 1 ? c.commentOne(game, items.length) : c.commentMany(items.length);
}

export function buildDigest(items: DigestItem[], locale: string | null | undefined): DigestMessage | null {
  if (items.length === 0) return null;
  const lang = pickLang(locale);

  const byKind = new Map<DigestKind, DigestItem[]>();
  for (const item of items) {
    const list = byKind.get(item.type) ?? [];
    list.push(item);
    byKind.set(item.type, list);
  }

  const kinds = PRIORITY.filter((k) => byKind.has(k));
  if (kinds.length === 0) return null;

  const main = line(kinds[0], byKind.get(kinds[0])!, lang);
  if (kinds.length === 1) return { body: main, kinds };

  const rest = items.length - byKind.get(kinds[0])!.length;
  return { title: main, body: COPY[lang].more(rest), kinds };
}
