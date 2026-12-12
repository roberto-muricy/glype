import { getSessionUser, supabase } from '@/src/lib/supabase';
import type { FeedItem, FollowCounts, Game } from '@/src/types/models';

// ─── Feed ─────────────────────────────────────────────────────────────────────

// `profiles!user_id`, não só `profiles`: reviews também chega a profiles pelas
// curtidas (review_likes), e o PostgREST recusa o embed ambíguo (PGRST201).
// Sem o `!user_id` o feed falhava para todo mundo que segue alguém, e a Home
// mostrava "Nenhuma review ainda" (até o OTA de 12/12/2026).
const FEED_SELECT = `
  id, score, body, has_spoiler, completed, playtime_hours, created_at,
  user:profiles!user_id ( id, username, display_name, avatar_url ),
  game:games ( id, title, cover_url, rawg_id )
`;

export async function getFeed(limit = 20): Promise<FeedItem[]> {
  const user = await getSessionUser();
  if (!user) return [];

  const { data: follows } = await supabase
    .from('follows')
    .select('following_id')
    .eq('follower_id', user.id);

  const followingIds = (follows ?? []).map((f) => f.following_id);
  if (followingIds.length === 0) return [];

  const { data, error } = await supabase
    .from('reviews')
    .select(FEED_SELECT)
    .in('user_id', followingIds)
    .eq('is_public', true)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as FeedItem[];
}

/** Quantas reviews da mesma pessoa entram no feed da comunidade. */
const COMMUNITY_FEED_PER_USER = 2;
/** Texto mínimo para entrar no feed da comunidade: palavras e caracteres. */
const COMMUNITY_MIN_WORDS = 3;
const COMMUNITY_MIN_CHARS = 20;

/**
 * Filtra o que não serve para apresentar a comunidade a quem acabou de
 * chegar: rabiscos de teste ("Djdidg", "Sim") e textos de uma palavra.
 */
function isSubstantialBody(body: string | null): boolean {
  const text = body?.trim() ?? '';
  if (text.length < COMMUNITY_MIN_CHARS) return false;
  return text.split(/\s+/).filter((w) => /[A-Za-zÀ-ÿ]{2,}/.test(w)).length >= COMMUNITY_MIN_WORDS;
}

/**
 * Feed da comunidade: reviews públicas recentes com texto, de qualquer pessoa.
 *
 * Aparece na Home no lugar do "Seguindo" quando ele está vazio, que é o caso
 * da maioria (quem não segue ninguém, ou segue quem não escreve mais). Fica de
 * fora a própria pessoa, quem ela bloqueou, review com spoiler (o card do feed
 * mostra o texto) e texto curto demais. Cada autor entra no máximo duas vezes,
 * para um só não tomar a lista.
 */
export async function getCommunityFeed(limit = 15): Promise<FeedItem[]> {
  const user = await getSessionUser();
  const me = user?.id ?? '';

  const [reviewsRes, blocksRes] = await Promise.all([
    supabase
      .from('reviews')
      .select(FEED_SELECT)
      .eq('is_public', true)
      .not('body', 'is', null)
      .eq('has_spoiler', false)
      .order('created_at', { ascending: false })
      .limit(limit * 8),
    me
      ? supabase.from('user_blocks').select('blocked_id').eq('blocker_id', me)
      : Promise.resolve({ data: [] as { blocked_id: string }[], error: null }),
  ]);

  if (reviewsRes.error) throw new Error(reviewsRes.error.message);
  const skip = new Set<string>([me, ...(blocksRes.data ?? []).map((b) => b.blocked_id)]);

  const perUser = new Map<string, number>();
  const result: FeedItem[] = [];
  for (const item of (reviewsRes.data ?? []) as unknown as FeedItem[]) {
    if (result.length >= limit) break;
    if (!item.user || !item.game || skip.has(item.user.id)) continue;
    if (!isSubstantialBody(item.body)) continue;
    const n = perUser.get(item.user.id) ?? 0;
    if (n >= COMMUNITY_FEED_PER_USER) continue;
    perUser.set(item.user.id, n + 1);
    result.push(item);
  }
  return result;
}

export interface CommunityWeekGame {
  game: Game;
  /** Pessoas diferentes que puseram o jogo na biblioteca nos últimos 7 dias. */
  people: number;
}

/** Mínimo de pessoas para um jogo entrar em "Na comunidade esta semana". */
const COMMUNITY_WEEK_MIN_PEOPLE = 2;

/**
 * Jogos que mais gente pôs na biblioteca nos últimos 7 dias.
 *
 * Muda sozinho de uma semana para outra, sem curadoria. `user_games` é de
 * leitura pública (é o que mostra a biblioteca nos perfis). `added_at` é a
 * entrada na biblioteca; trocar de status não conta de novo.
 */
export async function getCommunityWeekGames(limit = 12): Promise<CommunityWeekGame[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from('user_games')
    .select('user_id, game:games(*)')
    .gte('added_at', since)
    .order('added_at', { ascending: false })
    .limit(3000);
  if (error) throw new Error(error.message);

  const byGame = new Map<string, { game: Game; users: Set<string> }>();
  for (const row of (data ?? []) as unknown as { user_id: string; game: Game | null }[]) {
    const game = row.game;
    if (!game?.id || !game.rawg_id) continue;
    const entry = byGame.get(game.id) ?? { game, users: new Set<string>() };
    entry.users.add(row.user_id);
    byGame.set(game.id, entry);
  }

  return [...byGame.values()]
    .filter((e) => e.users.size >= COMMUNITY_WEEK_MIN_PEOPLE)
    .sort((a, b) => b.users.size - a.users.size)
    .slice(0, limit)
    .map((e) => ({ game: e.game, people: e.users.size }));
}

// ─── Follows ──────────────────────────────────────────────────────────────────

export async function followUser(targetId: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new Error('Não autenticado');

  const { error } = await supabase
    .from('follows')
    .insert({ follower_id: user.id, following_id: targetId });

  if (error) throw new Error(error.message);
}

export async function unfollowUser(targetId: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new Error('Não autenticado');

  const { error } = await supabase
    .from('follows')
    .delete()
    .eq('follower_id', user.id)
    .eq('following_id', targetId);

  if (error) throw new Error(error.message);
}

export async function isFollowing(targetId: string): Promise<boolean> {
  const user = await getSessionUser();
  if (!user) return false;

  const { data } = await supabase
    .from('follows')
    .select('follower_id')
    .eq('follower_id', user.id)
    .eq('following_id', targetId)
    .maybeSingle();

  return !!data;
}

export async function getFollowCounts(userId: string): Promise<FollowCounts> {
  const [followersRes, followingRes] = await Promise.all([
    supabase
      .from('follows')
      .select('follower_id', { count: 'exact', head: true })
      .eq('following_id', userId),
    supabase
      .from('follows')
      .select('following_id', { count: 'exact', head: true })
      .eq('follower_id', userId),
  ]);

  return {
    followers: followersRes.count ?? 0,
    following: followingRes.count ?? 0,
  };
}

export async function getFollowers(userId: string, limit = 50) {
  const { data, error } = await supabase
    .from('follows')
    .select('follower:profiles!follower_id ( id, username, display_name, avatar_url )')
    .eq('following_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.follower).filter(Boolean) as {
    id: string; username: string; display_name: string | null; avatar_url: string | null;
  }[];
}

export async function getFollowing(userId: string, limit = 50) {
  const { data, error } = await supabase
    .from('follows')
    .select('following:profiles!following_id ( id, username, display_name, avatar_url )')
    .eq('follower_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.following).filter(Boolean) as {
    id: string; username: string; display_name: string | null; avatar_url: string | null;
  }[];
}

type SuggestedUser = {
  id: string; username: string; display_name: string | null; avatar_url: string | null; favorite_genres: string[];
};

/** Janela de reviews usada para achar quem ainda escreve no app. */
const SUGGESTED_REVIEW_WINDOW_DAYS = 60;

/**
 * Perfis sugeridos no onboarding.
 *
 * Antes eram só os cadastros mais recentes: gente nova seguia gente nova que,
 * quase sempre, já tinha ido embora. O feed de quem seguia ficava vazio e quem
 * era seguido nunca via a notificação. Agora vêm primeiro os autores de
 * reviews públicas recentes, com mais dias distintos de review na frente (é o
 * sinal de quem volta ao app), depois a review mais recente. Se faltar gente,
 * completa com os cadastros recentes, como antes.
 */
export async function getSuggestedUsers(limit = 12): Promise<SuggestedUser[]> {
  const user = await getSessionUser();
  const me = user?.id ?? '';

  const since = new Date(Date.now() - SUGGESTED_REVIEW_WINDOW_DAYS * 86_400_000).toISOString();
  const [{ data: recentReviews }, { data: blocks }] = await Promise.all([
    supabase
      .from('reviews')
      .select('user_id, created_at')
      .eq('is_public', true)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(500),
    me
      ? supabase.from('user_blocks').select('blocked_id').eq('blocker_id', me)
      : Promise.resolve({ data: [] as { blocked_id: string }[] }),
  ]);

  const skip = new Set<string>([me, ...(blocks ?? []).map((b) => b.blocked_id)]);

  // Por autor: dias distintos com review e data da última.
  const authors = new Map<string, { days: Set<string>; last: string }>();
  for (const r of recentReviews ?? []) {
    if (!r.created_at || skip.has(r.user_id)) continue;
    const a = authors.get(r.user_id) ?? { days: new Set<string>(), last: r.created_at };
    a.days.add(r.created_at.slice(0, 10));
    if (r.created_at > a.last) a.last = r.created_at;
    authors.set(r.user_id, a);
  }
  const ranked = [...authors.entries()]
    .sort(([, a], [, b]) => b.days.size - a.days.size || b.last.localeCompare(a.last))
    .map(([id]) => id)
    .slice(0, limit);

  const fields = 'id, username, display_name, avatar_url, favorite_genres';
  const result: SuggestedUser[] = [];

  if (ranked.length > 0) {
    const { data, error } = await supabase.from('profiles').select(fields).in('id', ranked);
    if (error) throw new Error(error.message);
    const byId = new Map((data ?? []).map((p) => [p.id, p]));
    for (const id of ranked) {
      const p = byId.get(id);
      if (p) result.push({ ...p, favorite_genres: p.favorite_genres ?? [] });
    }
  }

  if (result.length < limit) {
    const { data, error } = await supabase
      .from('profiles')
      .select(fields)
      .neq('id', me)
      .not('favorite_genres', 'eq', '{}')
      .order('created_at', { ascending: false })
      .limit(limit + skip.size + result.length);
    if (error) throw new Error(error.message);
    const taken = new Set(result.map((u) => u.id));
    for (const p of data ?? []) {
      if (result.length >= limit) break;
      if (skip.has(p.id) || taken.has(p.id)) continue;
      result.push({ ...p, favorite_genres: p.favorite_genres ?? [] });
    }
  }

  return result;
}

export async function searchProfiles(query: string, limit = 10) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_url')
    .ilike('username', `%${query}%`)
    .limit(limit);

  if (error) throw new Error(error.message);
  return data ?? [];
}
