import Constants from 'expo-constants';
import { getSessionUser, supabase } from '@/src/lib/supabase';
import type { Review, ReviewDraft } from '@/src/types/models';
import { isSubstantialReviewText } from '@/src/utils/reviewText';

const extra = Constants.expoConfig?.extra ?? {};
const SUPABASE_URL = (extra['supabaseUrl'] as string | undefined) ?? '';
const SUPABASE_ANON_KEY = (extra['supabaseAnonKey'] as string | undefined) ?? '';

// ─── ensure-game ─────────────────────────────────────────────────────────────

// Teto no cliente: mesmo com timeouts no servidor, a tela nunca fica presa
// esperando o gateway da Supabase (que só corta com 504 depois de muito tempo).
const ENSURE_GAME_TIMEOUT_MS = 30_000;

export async function ensureGame(rawgId: number): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENSURE_GAME_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/ensure-game`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
        ...(session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {}),
      },
      body: JSON.stringify({ rawg_id: rawgId }),
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted) {
      throw new Error(`[ensure-game] timeout após ${ENSURE_GAME_TIMEOUT_MS / 1000}s`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`[ensure-game] ${res.status}: ${text.slice(0, 200)}`);
  }

  const game = await res.json() as { id: string };
  return game.id;
}

// ─── reviews CRUD ─────────────────────────────────────────────────────────────

export async function createReview(gameId: string, draft: ReviewDraft): Promise<Review> {
  const user = await getSessionUser();
  if (!user) throw new Error('Não autenticado');

  // Normaliza body vazio/whitespace para NULL — review sem texto é válida (só nota).
  const normalizedBody = draft.body?.trim() ? draft.body.trim() : null;

  const { data, error } = await supabase
    .from('reviews')
    .insert({ ...draft, body: normalizedBody, game_id: gameId, user_id: user.id })
    .select()
    .single();

  if (error) throw new Error(error.message);

  // Adiciona o jogo automaticamente à biblioteca se ainda não estiver lá.
  // Quem escreve uma review jogou (ou está jogando) o jogo.
  // Não sobrescreve um status existente.
  try {
    const { data: existing } = await supabase
      .from('user_games')
      .select('status')
      .eq('user_id', user.id)
      .eq('game_id', gameId)
      .maybeSingle();

    if (!existing) {
      const status = draft.completed ? 'played' : 'playing';
      await supabase
        .from('user_games')
        .insert({ user_id: user.id, game_id: gameId, status, source: 'review' });
    }
  } catch {
    // Não falha a criação da review se a sincronização com a biblioteca der erro.
  }

  return data as Review;
}

export async function updateReview(reviewId: string, draft: Partial<ReviewDraft>): Promise<Review> {
  // Mesma normalização do create — body vazio vira NULL.
  const normalized: Partial<ReviewDraft> = { ...draft };
  if ('body' in draft) {
    normalized.body = draft.body?.trim() ? draft.body.trim() : null;
  }

  const { data, error } = await supabase
    .from('reviews')
    .update(normalized)
    .eq('id', reviewId)
    .select()
    .single();

  if (error) throw new Error(error.message);
  return data as Review;
}

export async function deleteReview(reviewId: string): Promise<void> {
  const { error } = await supabase
    .from('reviews')
    .delete()
    .eq('id', reviewId);

  if (error) throw new Error(error.message);
}

export async function getMyReview(gameId: string): Promise<Review | null> {
  const user = await getSessionUser();
  if (!user) return null;

  const { data, error } = await supabase
    .from('reviews')
    .select('*')
    .eq('game_id', gameId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data as Review | null;
}

export async function getGameReviews(gameId: string): Promise<Review[]> {
  const { data, error } = await supabase
    .from('reviews')
    .select('*')
    .eq('game_id', gameId)
    .eq('is_public', true)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) throw new Error(error.message);
  return (data ?? []) as Review[];
}

// ─── Comunidade de um jogo ────────────────────────────────────────────────────

/** A partir de quantas notas a "Nota Glype" aparece. */
export const COMMUNITY_MIN_SCORES = 3;

export interface CommunityReview {
  id: string;
  score: number;
  body: string;
  has_spoiler: boolean;
  completed: boolean;
  created_at: string;
  followed: boolean;
  user: {
    id: string;
    username: string;
    display_name: string | null;
    avatar_url: string | null;
  };
}

export interface GameCommunity {
  /** Notas públicas, de todo mundo. */
  count: number;
  /** Média das notas públicas; null abaixo de COMMUNITY_MIN_SCORES. */
  average: number | null;
  /** Reviews com texto de outras pessoas, de quem você segue primeiro. */
  reviews: CommunityReview[];
}

/**
 * O que a comunidade do Glype achou de um jogo, para a página dele.
 *
 * A página do jogo é a tela mais aberta do app e mostrava só Metacritic e
 * RAWG: ler uma review era coisa de 2 pessoas por mês.
 */
export async function getGameCommunity(gameId: string, limit = 10): Promise<GameCommunity> {
  const user = await getSessionUser();
  const me = user?.id ?? null;

  const [scoresRes, textRes, blocksRes, followsRes] = await Promise.all([
    supabase
      .from('reviews')
      .select('score')
      .eq('game_id', gameId)
      .eq('is_public', true)
      .limit(5000),
    supabase
      .from('reviews')
      .select(`
        id, user_id, score, body, has_spoiler, completed, created_at,
        user:profiles!user_id ( id, username, display_name, avatar_url )
      `)
      .eq('game_id', gameId)
      .eq('is_public', true)
      .not('body', 'is', null)
      .order('created_at', { ascending: false })
      .limit(50),
    me
      ? supabase.from('user_blocks').select('blocked_id').eq('blocker_id', me)
      : Promise.resolve({ data: [] as { blocked_id: string }[], error: null }),
    me
      ? supabase.from('follows').select('following_id').eq('follower_id', me)
      : Promise.resolve({ data: [] as { following_id: string }[], error: null }),
  ]);

  if (scoresRes.error) throw new Error(scoresRes.error.message);
  if (textRes.error) throw new Error(textRes.error.message);

  const scores = (scoresRes.data ?? []).map((r) => Number(r.score)).filter((s) => !Number.isNaN(s));
  const count = scores.length;
  const average =
    count >= COMMUNITY_MIN_SCORES ? scores.reduce((a, b) => a + b, 0) / count : null;

  const blocked = new Set((blocksRes.data ?? []).map((b) => b.blocked_id));
  const following = new Set((followsRes.data ?? []).map((f) => f.following_id));

  type Row = Omit<CommunityReview, 'followed'> & { user_id: string; user: CommunityReview['user'] | null };
  const rows = (textRes.data ?? []) as unknown as Row[];

  // Texto curto ou rabisco só aparece se for de quem a pessoa segue: de um
  // conhecido, "Sim" ainda diz alguma coisa; de um desconhecido, só ocupa espaço.
  const reviews = rows
    .filter((r) => r.user && r.user_id !== me && !blocked.has(r.user_id) && r.body.trim().length > 0)
    .map(({ user_id, ...r }) => ({ ...r, user: r.user!, followed: following.has(user_id) }))
    .filter((r) => r.followed || isSubstantialReviewText(r.body))
    // Estável: dentro de cada grupo, continua do mais recente para o mais antigo.
    .sort((a, b) => Number(b.followed) - Number(a.followed))
    .slice(0, limit);

  return { count, average, reviews };
}
