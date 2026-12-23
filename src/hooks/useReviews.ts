import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createReview,
  updateReview,
  deleteReview,
  getMyReview,
  getGameReviews,
  getGameCommunity,
  ensureGame,
} from '@/src/services/reviews.service';
import { track } from '@/src/lib/analytics';
import type { ReviewDraft } from '@/src/types/models';

export const reviewKeys = {
  myReview: (gameId: string) => ['reviews', 'mine', gameId] as const,
  gameReviews: (gameId: string) => ['reviews', 'game', gameId] as const,
  community: (gameId: string) => ['reviews', 'community', gameId] as const,
};

// Review do usuário logado para um jogo
export function useMyReview(gameId: string | null) {
  return useQuery({
    queryKey: reviewKeys.myReview(gameId ?? ''),
    queryFn: () => getMyReview(gameId!),
    enabled: !!gameId,
    staleTime: 1000 * 60 * 5,
  });
}

// Reviews públicas de um jogo
export function useGameReviews(gameId: string | null) {
  return useQuery({
    queryKey: reviewKeys.gameReviews(gameId ?? ''),
    queryFn: () => getGameReviews(gameId!),
    enabled: !!gameId,
    staleTime: 1000 * 60 * 5,
  });
}

// Nota Glype e reviews com texto da comunidade, para a página do jogo
export function useGameCommunity(gameId: string | null) {
  return useQuery({
    queryKey: reviewKeys.community(gameId ?? ''),
    queryFn: () => getGameCommunity(gameId!),
    enabled: !!gameId,
    staleTime: 1000 * 60 * 5,
  });
}

/**
 * De onde saiu a review: `editor` (editor completo), `quick` (nota na página do
 * jogo) ou `home` (nota ao tocar "Terminei" no Jogando agora da Home).
 */
export type ReviewFlow = 'editor' | 'quick' | 'home';

// Cria review — garante o jogo no banco antes via ensure-game
export function useCreateReview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ rawgId, draft }: { rawgId: number; draft: ReviewDraft; flow?: ReviewFlow }) => {
      const gameId = await ensureGame(rawgId);
      return createReview(gameId, draft);
    },
    onSuccess: (review, { flow = 'editor' }) => {
      track('review_created', {
        flow,
        score: review.score,
        has_spoiler: review.has_spoiler ?? false,
        completed: review.completed ?? false,
        has_playtime: review.playtime_hours != null,
      });
      // Mostra a review na hora. Só invalidar deixava o "Salvar nota" ativo até
      // a releitura terminar, e o segundo toque dava erro de review duplicada
      // com a nota já salva (Sentry GLYPE-R).
      queryClient.setQueryData(reviewKeys.myReview(review.game_id), review);
      queryClient.invalidateQueries({ queryKey: reviewKeys.myReview(review.game_id) });
      queryClient.invalidateQueries({ queryKey: reviewKeys.gameReviews(review.game_id) });
      queryClient.invalidateQueries({ queryKey: reviewKeys.community(review.game_id) });
      // Criar review pode ter adicionado o jogo à biblioteca automaticamente.
      queryClient.invalidateQueries({ queryKey: ['library'] });
      queryClient.invalidateQueries({ queryKey: ['profile', 'stats'] });
    },
  });
}

// gameId é passado como variável da mutation (não no hook) para permitir
// o uso em telas que não conhecem o gameId no momento da inicialização.
export function useUpdateReview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      reviewId,
      draft,
    }: {
      reviewId: string;
      draft: Partial<ReviewDraft>;
      gameId?: string; // usado apenas para invalidação
    }) => updateReview(reviewId, draft),
    onSuccess: (_, { gameId }) => {
      track('review_updated');
      if (gameId) {
        queryClient.invalidateQueries({ queryKey: reviewKeys.myReview(gameId) });
        queryClient.invalidateQueries({ queryKey: reviewKeys.gameReviews(gameId) });
      }
      // invalidação ampla como fallback
      queryClient.invalidateQueries({ queryKey: ['reviews'] });
    },
  });
}

export function useDeleteReview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      reviewId,
    }: {
      reviewId: string;
      gameId?: string;
    }) => deleteReview(reviewId),
    onSuccess: (_, { gameId }) => {
      track('review_deleted');
      if (gameId) {
        queryClient.invalidateQueries({ queryKey: reviewKeys.myReview(gameId) });
        queryClient.invalidateQueries({ queryKey: reviewKeys.gameReviews(gameId) });
      }
      queryClient.invalidateQueries({ queryKey: ['reviews'] });
    },
  });
}
