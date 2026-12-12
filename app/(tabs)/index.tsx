import { useCallback, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  Text,
  View,
  Pressable,
  type ViewStyle,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { EmptyState, SectionHeader, Skeleton, Button, Avatar, Toast } from '@/src/components/ui';
import { GameCard, ReviewCard, CollectionCard, FeaturedGameCard } from '@/src/components/domain';
import { NowPlayingSection } from '@/src/components/domain/NowPlayingSection';
import { useTrendingGames, useRecommendations, useCollection, useGameDetail } from '@/src/hooks/useGames';
import { COLLECTIONS } from '@/src/config/collections';
import { activeFeaturedGame } from '@/src/config/featured';
import { activePsPlusMonth } from '@/src/config/psPlus';
import { track } from '@/src/lib/analytics';
import type { CollectionDef } from '@/src/config/collections';
import { useCommunityFeed, useCommunityWeekGames, useFeed } from '@/src/hooks/useFeed';
import { useUnreadCount } from '@/src/hooks/useNotifications';
import { useMyLibrary } from '@/src/hooks/useLibrary';
import { BellIcon } from '@/src/components/ui/icons';
import { Ionicons } from '@expo/vector-icons';
import { useBatchLikes, useLikeReview, useUnlikeReview, type LikeSource } from '@/src/hooks/useLikes';
import { useBatchCommentCounts } from '@/src/hooks/useComments';
import { useAuthStore } from '@/src/stores/auth';
import { tokens } from '@/src/theme/tokens';
import { hapticLight } from '@/src/utils/haptics';
import type { FeedItem, Game } from '@/src/types/models';
import { gameScore10 } from '@/src/utils/score';

export default function HomeScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const profile = useAuthStore((s) => s.profile);
  const genres = profile?.favorite_genres ?? [];

  const trending = useTrendingGames(12);
  const recommendations = useRecommendations(genres, 12);
  const feed = useFeed(15);
  // Quem não segue ninguém (ou segue quem parou de escrever) via "Nenhuma
  // review ainda". Agora vê as reviews recentes da comunidade no lugar.
  const followingEmpty = feed.isSuccess && feed.data.length === 0;
  const community = useCommunityFeed(15, followingEmpty);
  const communityWeek = useCommunityWeekGames(30);
  const myLibrary = useMyLibrary();
  // Sem os jogos que a pessoa já tem: no topo da semana quase sempre estão os
  // mesmos de "Em alta" (GTA V, RDR2), e a linha vira só repetição.
  const myGameIds = new Set((myLibrary.data ?? []).map((ug) => ug.game_id));
  const weekGames = myLibrary.isSuccess
    ? (communityWeek.data ?? []).filter((w) => !myGameIds.has(w.game.id!)).slice(0, 12)
    : [];

  const isRefreshing =
    trending.isFetching ||
    recommendations.isFetching ||
    feed.isFetching ||
    (followingEmpty && community.isFetching);
  const [showRefreshedToast, setShowRefreshedToast] = useState(false);
  const wasRefreshing = useRef(false);

  const onRefresh = useCallback(() => {
    hapticLight();
    wasRefreshing.current = true;
    trending.refetch();
    recommendations.refetch();
    feed.refetch();
    communityWeek.refetch();
    if (followingEmpty) community.refetch();
  }, [trending, recommendations, feed, communityWeek, community, followingEmpty]);

  // Show toast when refresh completes
  if (wasRefreshing.current && !isRefreshing) {
    wasRefreshing.current = false;
    if (!showRefreshedToast) {
      setShowRefreshedToast(true);
      setTimeout(() => setShowRefreshedToast(false), 2000);
    }
  }

  const featured = activeFeaturedGame();
  const psPlus = activePsPlusMonth();
  const greeting = getGreeting(t);
  const firstName = profile?.display_name?.split(' ')[0] ?? profile?.username ?? '';

  return (
    <SafeAreaView className="flex-1 bg-bg-primary" edges={['top']}>
      {showRefreshedToast && (
        <View style={{ position: 'absolute', top: 56, left: 20, right: 20, zIndex: 99 }}>
          <Toast variant="success" title={t('home.feedRefreshed')} />
        </View>
      )}
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            tintColor={tokens.color.brand.primary}
          />
        }
      >
        {/* ─── Header ─── */}
        <View className="px-5 pt-4 pb-2 flex-row items-center justify-between">
          <View>
            <Text className="text-caption text-text-tertiary uppercase tracking-widest">
              {greeting}
            </Text>
            <Text className="text-h1 text-text-primary mt-0.5">
              {firstName ? t('home.hello', { name: firstName }) : 'Glype'}
            </Text>
          </View>
          <NotificationBell onPress={() => router.push('/notifications' as never)} />
        </View>

        {/* ─── Jogando agora: some quando não há jogo com status "Jogando" ─── */}
        <NowPlayingSection />

        {/* ─── Jogo em destaque (src/config/featured.ts) ─── */}
        {featured && (
          <FeaturedGameCard
            rawgId={featured.rawgId}
            onPress={() => {
              track('featured_game_opened', { rawg_id: featured.rawgId });
              router.push(`/game/${featured.rawgId}` as never);
            }}
          />
        )}

        {/* ─── Descobrir (swipe deck) ─── */}
        <DiscoverPromoCard onPress={() => router.push('/discover' as never)} />

        {/* ─── PS Plus do mês (src/config/psPlus.ts) ─── */}
        {psPlus && (
          <>
            <SectionHeader title={t('home.psPlus')} className="mt-2" />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={listContentStyle}
            >
              {psPlus.rawgIds.map((rawgId) => (
                <RawgGameCard
                  key={rawgId}
                  rawgId={rawgId}
                  onPress={() => {
                    track('home_game_opened', { section: 'ps_plus', rawg_id: rawgId });
                    router.push(`/game/${rawgId}` as never);
                  }}
                />
              ))}
            </ScrollView>
          </>
        )}

        {/* ─── Em Alta ─── */}
        <SectionHeader
          title={t('home.trending')}
          rightSlot={
            <Pressable
              onPress={() => router.push('/(tabs)/search')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('common.seeMore')}
            >
              <Text className="text-caption text-brand-primary">{t('common.seeMore')}</Text>
            </Pressable>
          }
        />

        {trending.isError ? (
          <ErrorRow onRetry={() => trending.refetch()} />
        ) : (
          <HorizontalGameList
            games={trending.data?.results}
            loading={trending.isLoading}
            onPress={(game) =>
              router.push(`/game/${game.rawg_id}` as never)
            }
          />
        )}

        {/* ─── Para Você ─── */}
        <SectionHeader
          title={genres.length > 0 ? t('home.forYou') : t('home.popular')}
          className="mt-4"
          rightSlot={
            genres.length === 0 ? (
              <Pressable
                onPress={() => router.push('/(tabs)/profile')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('home.personalize')}
              >
                <Text className="text-caption text-brand-primary">{t('home.personalize')}</Text>
              </Pressable>
            ) : undefined
          }
        />

        {recommendations.isError ? (
          <ErrorRow onRetry={() => recommendations.refetch()} />
        ) : (
          <HorizontalGameList
            games={recommendations.data?.results}
            loading={recommendations.isLoading}
            onPress={(game) =>
              router.push(`/game/${game.rawg_id}` as never)
            }
          />
        )}

        {/* ─── Na comunidade esta semana: muda sozinho, sem curadoria ─── */}
        {weekGames.length > 0 && (
          <>
            <SectionHeader title={t('home.communityWeek')} className="mt-4" />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={listContentStyle}
            >
              {weekGames.map(({ game, people }) => (
                <GameCard
                  key={game.id}
                  title={game.title}
                  genre={t('home.communityWeekPeople', { count: people })}
                  coverUrl={game.cover_url}
                  score={gameScore10(game) ?? undefined}
                  size="sm"
                  onPress={() => {
                    track('home_game_opened', { section: 'community_week', rawg_id: game.rawg_id });
                    router.push(`/game/${game.rawg_id}` as never);
                  }}
                />
              ))}
            </ScrollView>
          </>
        )}

        {/* ─── Coleções curadas ─── */}
        <SectionHeader title={t('home.collections')} className="mt-4" />
        <View style={{ height: 220 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingBottom: 4 }}
          >
            {COLLECTIONS.map((col) => (
              <CollectionPreviewCard
                key={col.id}
                collection={col}
                onPress={() => router.push(`/collection/${col.id}` as never)}
              />
            ))}
          </ScrollView>
        </View>

        {/* ─── Feed dos seguidos; vazio, vira o feed da comunidade ─── */}
        {feed.isLoading || (followingEmpty && community.isLoading) ? (
          <>
            <SectionHeader title={t('home.following')} className="mt-4" />
            <View className="px-5 gap-3">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} width="100%" height={120} className="rounded-xl" />
              ))}
            </View>
          </>
        ) : !followingEmpty && (feed.data?.length ?? 0) > 0 ? (
          <>
            <SectionHeader title={t('home.following')} className="mt-4" />
            <FeedList
              items={feed.data!}
              source="feed"
              onGamePress={(rawgId) => router.push(`/game/${rawgId}` as never)}
              onUserPress={(userId) => router.push(`/profile/${userId}` as never)}
              onReviewPress={(reviewId) => router.push(`/review/${reviewId}` as never)}
            />
          </>
        ) : (community.data?.length ?? 0) > 0 ? (
          <>
            <SectionHeader
              title={t('home.fromCommunity')}
              className="mt-4"
              rightSlot={
                <Pressable
                  onPress={() => router.push('/(tabs)/search' as never)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('home.findPlayers')}
                >
                  <Text className="text-caption text-brand-primary">{t('home.findPlayers')}</Text>
                </Pressable>
              }
            />
            <FeedList
              items={community.data!}
              source="community"
              onGamePress={(rawgId) => router.push(`/game/${rawgId}` as never)}
              onUserPress={(userId) => router.push(`/profile/${userId}` as never)}
              onReviewPress={(reviewId) => router.push(`/review/${reviewId}` as never)}
            />
          </>
        ) : (
          <>
            <SectionHeader title={t('home.following')} className="mt-4" />
            <EmptyState
              title={t('home.noReviewsYet')}
              subtitle={t('home.noReviewsSubtitle')}
              action={
                <Button
                  label={t('home.findPlayers')}
                  size="sm"
                  variant="secondary"
                  onPress={() => router.push('/(tabs)/search' as never)}
                />
              }
            />
          </>
        )}

        {/* Dica de personalização se sem gêneros favoritos */}
        {!recommendations.isLoading && genres.length === 0 && (
          <View className="mx-5 mt-2 rounded-xl bg-bg-surface border border-border-accent p-4">
            <Text className="text-body text-text-primary font-medium">
              {t('home.personalizeTitle')}
            </Text>
            <Text className="text-caption text-text-secondary mt-1">
              {t('home.personalizeSubtitle')}
            </Text>
            <View className="mt-3">
              <Button
                label={t('home.goToProfile')}
                size="sm"
                variant="secondary"
                onPress={() => router.push('/(tabs)/profile')}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── sub-components ──────────────────────────────────────────────────────────

function HorizontalGameList({
  games,
  loading,
  onPress,
}: {
  games: Game[] | undefined;
  loading: boolean;
  onPress: (game: Game) => void;
}) {
  if (loading) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEnabled={false}
        contentContainerStyle={listContentStyle}
      >
        {Array.from({ length: 5 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </ScrollView>
    );
  }

  if (!games || games.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={listContentStyle}
    >
      {games.map((game) => (
        <GameCard
          key={game.rawg_id ?? game.slug ?? game.title}
          title={game.title}
          genre={game.genres[0]}
          coverUrl={game.cover_url}
          score={
            gameScore10(game) ?? undefined
          }
          size="sm"
          onPress={() => onPress(game)}
        />
      ))}
    </ScrollView>
  );
}

/** Capa de um jogo do catálogo pelo `rawg_id` (cache de 7 dias do games-detail). */
function RawgGameCard({ rawgId, onPress }: { rawgId: number; onPress: () => void }) {
  const { data: game, isLoading, isError } = useGameDetail(rawgId);
  if (isLoading) return <SkeletonCard />;
  if (isError || !game) return null;
  return (
    <GameCard
      title={game.title}
      genre={game.genres[0]}
      coverUrl={game.cover_url}
      score={gameScore10(game) ?? undefined}
      size="sm"
      onPress={onPress}
    />
  );
}

function SkeletonCard() {
  return (
    <View style={{ width: 130 }}>
      <Skeleton width={130} height={160} className="rounded-xl" />
      <View className="mt-2 gap-1.5">
        <Skeleton width={100} height={10} />
        <Skeleton width={70} height={8} />
      </View>
    </View>
  );
}

function ErrorRow({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <View className="px-5 py-3 flex-row items-center gap-3">
      <Text className="text-caption text-text-secondary flex-1">
        {t('home.couldNotLoadGames')}
      </Text>
      <Button label={t('common.retry')} size="sm" variant="ghost" onPress={onRetry} />
    </View>
  );
}

// ─── FeedList ────────────────────────────────────────────────────────────────

function FeedList({
  items,
  source,
  onGamePress,
  onUserPress,
  onReviewPress,
}: {
  items: FeedItem[];
  source: LikeSource;
  onGamePress: (rawgId: number) => void;
  onUserPress: (userId: string) => void;
  onReviewPress: (reviewId: string) => void;
}) {
  const reviewIds = items.map((i) => i.id);
  const { data: likesMap } = useBatchLikes(reviewIds);
  const { data: commentsMap } = useBatchCommentCounts(reviewIds);
  const like = useLikeReview();
  const unlike = useUnlikeReview();

  return (
    <View className="px-5 gap-3">
      {items.map((item, index) => {
        const likeData = likesMap?.[item.id];
        const commentsCount = commentsMap?.[item.id] ?? 0;
        return (
          <Animated.View
            key={item.id}
            entering={FadeInDown.delay(index * 60).duration(350).springify()}
          >
          <FeedCard
            item={item}
            liked={likeData?.liked ?? false}
            likesCount={likeData?.count ?? 0}
            commentsCount={commentsCount}
            onGamePress={onGamePress}
            onUserPress={onUserPress}
            onReviewPress={onReviewPress}
            onLikePress={() =>
              likeData?.liked
                ? unlike.mutate({ reviewId: item.id, source })
                : like.mutate({ reviewId: item.id, source })
            }
          />
          </Animated.View>
        );
      })}
    </View>
  );
}

// ─── FeedCard ────────────────────────────────────────────────────────────────

const MAX_PLAYTIME_SHOWN = 2000;

function FeedCard({
  item,
  liked,
  likesCount,
  commentsCount,
  onGamePress,
  onUserPress,
  onReviewPress,
  onLikePress,
}: {
  item: FeedItem;
  liked: boolean;
  likesCount: number;
  commentsCount: number;
  onGamePress: (rawgId: number) => void;
  onUserPress: (userId: string) => void;
  onReviewPress: (reviewId: string) => void;
  onLikePress: () => void;
}) {
  return (
    <View>
      {item.game && (
        <Pressable
          onPress={() => item.game.rawg_id && onGamePress(item.game.rawg_id)}
          className="flex-row items-center gap-2 mb-2"
          accessibilityRole="button"
          accessibilityLabel={item.game.title}
        >
          <Text className="text-caption text-text-tertiary uppercase tracking-wide">
            {item.game.title}
          </Text>
        </Pressable>
      )}
      <Pressable onPress={() => onReviewPress(item.id)} accessibilityRole="button">
      <ReviewCard
        variant="compact"
        user={{
          username: item.user.display_name ?? item.user.username,
          avatarUrl: item.user.avatar_url,
          onPress: () => onUserPress(item.user.id),
        }}
        score={item.score}
        body={item.body}
        liked={liked}
        likesCount={likesCount}
        onLikePress={onLikePress}
        commentsCount={commentsCount}
        onCommentPress={() => onReviewPress(item.id)}
        tags={[
          ...(item.completed ? [{ label: 'Completou', variant: 'success' as const }] : []),
          ...(item.has_spoiler ? [{ label: 'Spoiler', variant: 'danger' as const }] : []),
          // Acima de 2.000 h é número digitado por engano (há reviews com milhões).
          ...(item.playtime_hours && item.playtime_hours <= MAX_PLAYTIME_SHOWN
            ? [{ label: `${item.playtime_hours}h`, variant: 'neutral' as const }]
            : []),
        ]}
      />
      </Pressable>
    </View>
  );
}

// ─── NotificationBell ────────────────────────────────────────────────────────

function NotificationBell({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const { data: unreadCount } = useUnreadCount();
  const count = unreadCount ?? 0;

  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? t('home.notificationsNew', { count }) : t('home.notifications')}
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: tokens.color.bg.elevated,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <BellIcon size={20} color={tokens.color.text.primary} />
      {count > 0 && (
        <View
          style={{
            position: 'absolute',
            top: 4,
            right: 4,
            minWidth: 16,
            height: 16,
            borderRadius: 8,
            paddingHorizontal: 4,
            backgroundColor: tokens.color.semantic.danger,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: tokens.color.bg.primary,
          }}
        >
          <Text
            style={{
              fontFamily: tokens.fontFamily.monoMedium,
              fontSize: 9,
              color: '#fff',
            }}
          >
            {count > 9 ? '9+' : count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

// ─── CollectionPreviewCard ───────────────────────────────────────────────────
// Wrapper que carrega os primeiros 3 jogos da coleção pra mostrar as capas.

function CollectionPreviewCard({
  collection,
  onPress,
}: {
  collection: CollectionDef;
  onPress: () => void;
}) {
  const { data, isLoading } = useCollection(collection.id, 3);
  return (
    <CollectionCard
      collection={collection}
      previewGames={data?.results}
      loading={isLoading}
      onPress={onPress}
    />
  );
}

// ─── helpers ─────────────────────────────────────────────────────────────────

const listContentStyle: ViewStyle = {
  paddingHorizontal: 20,
  gap: 12,
  paddingBottom: 4,
};

// ─── DiscoverPromoCard ───────────────────────────────────────────────────────
// Atalho para o swipe deck, logo abaixo da saudação. Era um bloco azul sólido
// entre as listas de capas e quebrava o ritmo da Home; virou uma linha fina
// com contorno azul.

function DiscoverPromoCard({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <View className="mx-5 mt-3 mb-1">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={t('discover.homeCardTitle')}
        accessibilityHint={t('discover.homeCardSubtitle')}
      >
        {/* Com o NativeWind, `style` em função no Pressable é descartado: o
            estilo fica no View de dentro. */}
        {({ pressed }) => (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingHorizontal: 16,
              paddingVertical: 11,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: tokens.color.brand.primary,
              backgroundColor: pressed ? tokens.color.bg.elevated : 'transparent',
            }}
          >
            <Ionicons name="sparkles" size={16} color={tokens.color.brand.light} />
            <Text
              style={{
                flex: 1,
                fontFamily: tokens.fontFamily.medium,
                fontSize: 14,
                color: tokens.color.text.primary,
              }}
            >
              {t('discover.homeCardTitle')}
            </Text>
            <Ionicons name="arrow-forward" size={16} color={tokens.color.brand.light} />
          </View>
        )}
      </Pressable>
    </View>
  );
}

function getGreeting(t: (key: string) => string): string {
  const hour = new Date().getHours();
  if (hour < 12) return t('home.greetingMorning');
  if (hour < 18) return t('home.greetingAfternoon');
  return t('home.greetingEvening');
}
