import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { likeReview, unlikeReview, getBatchReviewLikes } from '@/src/services/likes.service';
import { hapticLight } from '@/src/utils/haptics';
import { track } from '@/src/lib/analytics';

export const likeKeys = {
  batch: (ids: string[]) => ['likes', 'batch', ...ids.slice().sort()] as const,
};

/** Fetch likes for a list of review IDs in one query. */
export function useBatchLikes(reviewIds: string[]) {
  return useQuery({
    queryKey: likeKeys.batch(reviewIds),
    queryFn: () => getBatchReviewLikes(reviewIds),
    enabled: reviewIds.length > 0,
    staleTime: 1000 * 30,
  });
}

/**
 * Onde a curtida aconteceu, para o `review_liked` / `review_unliked`. `community`
 * é o feed da comunidade na Home, que aparece quando o Seguindo está vazio.
 */
export type LikeSource = 'feed' | 'community' | 'review' | 'profile';

type LikeVars = { reviewId: string; source: LikeSource };

export function useLikeReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId }: LikeVars) => likeReview(reviewId),
    onMutate: () => hapticLight(),
    onSuccess: (_, { reviewId, source }) => {
      // Curtidas entram no resumo diário do push (planos/push-notifications.md);
      // sem este evento não havia como saber o volume.
      track('review_liked', { review_id: reviewId, source });
      queryClient.invalidateQueries({ queryKey: ['likes'] });
    },
  });
}

export function useUnlikeReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId }: LikeVars) => unlikeReview(reviewId),
    onMutate: () => hapticLight(),
    onSuccess: (_, { reviewId, source }) => {
      track('review_unliked', { review_id: reviewId, source });
      queryClient.invalidateQueries({ queryKey: ['likes'] });
    },
  });
}
