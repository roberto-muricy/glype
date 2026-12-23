import { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Avatar, Badge, Button, Card, Skeleton, ActionSheet } from '@/src/components/ui';
import type { ActionSheetItem } from '@/src/components/ui';
import { ScoreBadge, ScoreSlider, ScoresAggregateBlock } from '@/src/components/domain';
import { useGameByRawgId, useGameDetail } from '@/src/hooks/useGames';
import {
  libraryKeys,
  useMyGameStatus,
  useSetGameStatus,
  useRemoveFromLibrary,
} from '@/src/hooks/useLibrary';
import { useCreateReview, useGameCommunity, useMyReview } from '@/src/hooks/useReviews';
import { ensureGame, type CommunityReview } from '@/src/services/reviews.service';
import { onReviewPublished } from '@/src/lib/pushPrompt';
import { captureException } from '@/src/lib/sentry';
import { hapticError, hapticLight, hapticSuccess } from '@/src/utils/haptics';
import { useGameStatusLabel } from '@/src/i18n/useGameStatusLabel';
import { tokens } from '@/src/theme/tokens';
import { CloseIcon, TrashIcon } from '@/src/components/ui/icons';
import type { Game, GameStatus } from '@/src/types/models';
import { sizedImageUrl } from '@/src/lib/imageUrl';

export default function GameDetailScreen() {
  const { rawgId } = useLocalSearchParams<{ rawgId: string }>();
  const router = useRouter();
  const { t } = useTranslation();

  const id = rawgId ? parseInt(rawgId, 10) : null;
  const { data: game, isLoading, isError, error } = useGameDetail(id);

  return (
    <View className="flex-1 bg-bg-primary">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 48 }}
        bounces
      >
        {/* ─── Hero ─── */}
        <View style={{ height: 320 }}>
          {isLoading ? (
            <Skeleton width="100%" height={320} className="rounded-none" />
          ) : game?.background_url ?? game?.cover_url ? (
            <Image
              source={{ uri: sizedImageUrl((game.background_url ?? game.cover_url)!, 1280) }}
              style={{ width: '100%', height: 320 }}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={200}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <LinearGradient
              colors={[tokens.color.brand.dark, tokens.color.bg.primary]}
              style={{ width: '100%', height: 320 }}
            />
          )}

          {/* Gradient bottom fade */}
          <LinearGradient
            colors={['transparent', tokens.color.bg.primary]}
            style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 160 }}
          />

          {/* Title over hero */}
          {!isLoading && game && (
            <View
              style={{ position: 'absolute', bottom: 0, left: 0, right: 0 }}
              className="px-5 pb-4"
            >
              <Text className="text-h1 text-text-primary" numberOfLines={2}>
                {game.title}
              </Text>
              {game.release_date && (
                <Text className="text-caption text-text-secondary mt-1">
                  {formatYear(game.release_date)}
                  {game.developer ? ` · ${game.developer}` : ''}
                </Text>
              )}
            </View>
          )}
        </View>

        {/* ─── Body ─── */}
        {isLoading && <LoadingSkeleton />}
        {isError && <ErrorBlock message={error instanceof Error ? error.message : t('gameDetail.errorLoading')} onRetry={() => {}} />}
        {!isLoading && !isError && game && <GameBody game={game} />}
      </ScrollView>

      {/* Close button — overlay fixo, sempre visível independente do scroll */}
      <SafeAreaView
        edges={['top']}
        pointerEvents="box-none"
        style={{ position: 'absolute', top: 0, left: 0, right: 0 }}
      >
        <View
          pointerEvents="box-none"
          className="flex-row justify-end px-4 pt-2"
        >
          <Pressable
            onPress={() => router.back()}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: 'rgba(0,0,0,0.55)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CloseIcon size={20} color={tokens.color.text.primary} />
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

// ─── GameBody ────────────────────────────────────────────────────────────────

function GameBody({ game }: { game: Game }) {
  const { t } = useTranslation();
  const scoreSources = buildScoreSources(game);
  // UUID interno do jogo. Só LÊ o cadastro: chamar o ensure-game ao abrir
  // gravava na tabela `games` e esperava RAWG + IGDB (GLYPE-2). O cadastro só
  // é garantido quando a pessoa age (status ou nota).
  const { data: localGame } = useGameByRawgId(game.rawg_id);
  const [ensuredId, setEnsuredId] = useState<string | null>(null);
  const gameId = localGame?.id ?? ensuredId;

  const resolveGameId = async () => {
    if (gameId) return gameId;
    if (!game.rawg_id) return null;
    const id = await ensureGame(game.rawg_id);
    setEnsuredId(id);
    return id;
  };

  return (
    <View className="px-5 gap-6 mt-2">
      {/* Plataformas + Gêneros */}
      <View className="gap-3">
        {game.platforms.length > 0 && (
          <View className="flex-row flex-wrap gap-2">
            {game.platforms.map((p) => (
              <Badge key={p} label={p} variant="platform" />
            ))}
          </View>
        )}
        {game.genres.length > 0 && (
          <View className="flex-row flex-wrap gap-2">
            {game.genres.map((g) => (
              <Badge key={g} label={g} variant="external" />
            ))}
          </View>
        )}
      </View>

      {/* Status e nota: a ação principal fica antes de rolar */}
      <GameActions game={game} gameId={gameId} resolveGameId={resolveGameId} onGameId={setEnsuredId} />

      {/* Notas da crítica */}
      {scoreSources.length > 0 && (
        <ScoresAggregateBlock sources={scoreSources} />
      )}

      {/* O que a comunidade do Glype achou */}
      <CommunityBlock gameId={gameId} />

      {/* Publisher */}
      {game.publisher && (
        <View className="flex-row gap-4">
          {game.developer && game.developer !== game.publisher && (
            <InfoPair label={t('gameDetail.developer')} value={game.developer} />
          )}
          <InfoPair label={t('gameDetail.publisher')} value={game.publisher} />
        </View>
      )}

      {/* Descrição */}
      {game.description && <DescriptionBlock text={game.description} />}
    </View>
  );
}

// ─── sub-components ──────────────────────────────────────────────────────────

function DescriptionBlock({ text }: { text: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 280;
  const displayed = isLong && !expanded ? text.slice(0, 280).trimEnd() + '…' : text;

  return (
    <View>
      <Text className="text-body-lg text-text-body leading-relaxed">{displayed}</Text>
      {isLong && (
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={expanded ? t('gameDetail.showLess') : t('gameDetail.showMore')}
        >
          <Text className="text-body text-brand-primary mt-1">
            {expanded ? t('gameDetail.showLess') : t('gameDetail.showMore')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function InfoPair({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1">
      <Text className="text-section uppercase text-brand-muted">{label}</Text>
      <Text className="text-body text-text-primary mt-0.5">{value}</Text>
    </View>
  );
}

function LoadingSkeleton() {
  return (
    <View className="px-5 gap-6 mt-2">
      <View className="gap-2">
        <Skeleton width="100%" height={20} />
        <Skeleton width="60%" height={14} />
      </View>
      <Skeleton width="100%" height={160} className="rounded-xl" />
      <View className="gap-2">
        <Skeleton width="100%" height={12} />
        <Skeleton width="100%" height={12} />
        <Skeleton width="75%" height={12} />
      </View>
      <Skeleton width="100%" height={48} className="rounded-xl" />
    </View>
  );
}

function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <View className="px-5 mt-6 items-center gap-3">
      <Text className="text-body text-text-secondary text-center">{message}</Text>
      <Button label={t('common.retry')} size="sm" variant="secondary" onPress={onRetry} />
    </View>
  );
}

// ─── GameActions ─────────────────────────────────────────────────────────────
//
// Status em três botões e nota na própria página. Antes eram dois botões,
// "Adicionar à biblioteca" (abria uma lista) e "Escrever review" (abria o
// editor). O editor era aberto ~790 vezes por mês, quase sempre daqui, e em
// 291 delas a pessoa saía sem nota nem texto: para quem só queria marcar o
// jogo, o caminho passava por uma tela que pedia uma review.

const STATUS_ROW: GameStatus[] = ['wishlist', 'playing', 'played'];
const STATUS_OPTIONS: GameStatus[] = ['playing', 'played', 'wishlist', 'dropped'];

const STATUS_ICON: Record<GameStatus, keyof typeof Ionicons.glyphMap> = {
  playing: 'game-controller-outline',
  played: 'trophy-outline',
  wishlist: 'bookmark-outline',
  dropped: 'pause-circle-outline',
};

const STATUS_ICON_SELECTED: Record<GameStatus, keyof typeof Ionicons.glyphMap> = {
  playing: 'game-controller',
  played: 'trophy',
  wishlist: 'bookmark',
  dropped: 'pause-circle',
};

function GameActions({
  game,
  gameId,
  resolveGameId,
  onGameId,
}: {
  game: Game;
  gameId: string | null;
  resolveGameId: () => Promise<string | null>;
  onGameId: (id: string) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const GAME_STATUS_LABEL = useGameStatusLabel();
  const STATUS_HINT: Record<GameStatus, string> = {
    playing: t('gameStatus.hintPlaying'),
    played: t('gameStatus.hintPlayedShort'),
    wishlist: t('gameStatus.hintWishlistShort'),
    dropped: t('gameStatus.hintDroppedShort'),
  };

  const { data: currentStatus } = useMyGameStatus(gameId);
  const { data: myReview } = useMyReview(gameId);
  const setStatus = useSetGameStatus();
  const remove = useRemoveFromLibrary();
  const createReview = useCreateReview();

  const [sheetOpen, setSheetOpen] = useState(false);
  // Quem não marcou "Zerado" nem "Largado" abre a nota pelo link.
  const [rateOpen, setRateOpen] = useState(false);
  const [score, setScore] = useState<number | null>(null);

  const status = currentStatus ?? null;
  const busy = setStatus.isPending || remove.isPending;

  const handleSetStatus = async (next: GameStatus) => {
    if (next === status || busy) return;
    hapticLight();
    try {
      const id = await resolveGameId();
      if (!id) return;
      await setStatus.mutateAsync({ gameId: id, status: next, source: 'game' });
      // Mostra o novo status na hora, sem esperar a releitura.
      queryClient.setQueryData(libraryKeys.gameStatus(id), next);
    } catch (e) {
      hapticError();
      captureException(e, { scope: 'game_set_status', rawg_id: game.rawg_id });
      Alert.alert(t('common.error'), t('gameStatus.errorSaving'));
    }
  };

  const handleRemove = () => {
    if (!gameId) return;
    remove.mutate(gameId, {
      onSuccess: () => queryClient.setQueryData(libraryKeys.gameStatus(gameId), null),
    });
  };

  const handleSaveScore = async () => {
    if (score == null || !game.rawg_id || createReview.isPending) return;
    try {
      const review = await createReview.mutateAsync({
        rawgId: game.rawg_id,
        flow: 'quick',
        draft: {
          score,
          body: null,
          playtime_hours: null,
          completed: status === 'played',
          has_spoiler: false,
          is_public: true,
        },
      });
      // Jogo que ainda não estava no banco: sem o id, a página nunca encontraria
      // a review e o "Salvar nota" ficaria na tela (Sentry GLYPE-R).
      onGameId(review.game_id);
      hapticSuccess();
      onReviewPublished();
    } catch (e) {
      hapticError();
      captureException(e, { scope: 'game_quick_score', rawg_id: game.rawg_id });
      Alert.alert(t('common.error'), t('gameDetail.errorSavingScore'));
    }
  };

  // O editor carrega a review existente sozinho; sem review, leva a nota escolhida.
  const openEditor = () => {
    if (!game.rawg_id) return;
    const initial = !myReview && score != null ? `&initialScore=${score}` : '';
    router.push(`/review/new?rawgId=${game.rawg_id}${initial}` as never);
  };

  const sheetActions: ActionSheetItem[] = STATUS_OPTIONS.map((s) => {
    const selected = status === s;
    return {
      label: GAME_STATUS_LABEL[s],
      sublabel: STATUS_HINT[s],
      selected,
      icon: (
        <Ionicons
          name={STATUS_ICON[s]}
          size={22}
          color={selected ? tokens.color.brand.primary : tokens.color.text.secondary}
        />
      ),
      onPress: () => handleSetStatus(s),
    };
  });
  if (status) {
    sheetActions.push({
      label: t('gameStatus.removeFromLibrary'),
      icon: <TrashIcon size={20} color={tokens.color.semantic.danger} />,
      destructive: true,
      onPress: handleRemove,
    });
  }

  const showRating = !myReview && (status === 'played' || status === 'dropped' || rateOpen);

  return (
    <View className="gap-3">
      <View className="flex-row gap-2">
        {STATUS_ROW.map((s) => (
          <StatusButton
            key={s}
            label={GAME_STATUS_LABEL[s]}
            icon={status === s ? STATUS_ICON_SELECTED[s] : STATUS_ICON[s]}
            selected={status === s}
            disabled={busy}
            onPress={() => handleSetStatus(s)}
          />
        ))}
        <Pressable
          onPress={() => setSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t('gameDetail.moreStatusOptions')}
          className={`w-12 items-center justify-center rounded-xl border ${
            status === 'dropped' ? 'border-brand-primary bg-brand-primary/10' : 'border-border bg-bg-elevated'
          }`}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={status === 'dropped' ? tokens.color.brand.primary : tokens.color.text.secondary}
          />
        </Pressable>
      </View>

      {status === 'dropped' && (
        <Text className="text-caption text-text-secondary">
          {t('gameStatus.currently', { status: GAME_STATUS_LABEL.dropped })}
        </Text>
      )}

      {myReview ? (
        <Card variant="default" padding="md">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-3 flex-1">
              <ScoreBadge score={myReview.score} size="sm" />
              <View className="flex-1">
                <Text className="text-section uppercase text-brand-muted">{t('review.yourScore')}</Text>
                {myReview.body ? (
                  <Text className="text-body text-text-body" numberOfLines={2}>
                    {myReview.body}
                  </Text>
                ) : (
                  <Text className="text-caption text-text-secondary">{t('gameDetail.addTextHint')}</Text>
                )}
              </View>
            </View>
            <Button
              label={myReview.body ? t('review.edit') : t('gameDetail.writeReview')}
              size="sm"
              variant="secondary"
              onPress={openEditor}
            />
          </View>
        </Card>
      ) : showRating ? (
        <Card variant="default" padding="md" className="gap-4">
          <Text className="text-section uppercase text-brand-muted">{t('gameDetail.yourScoreQuestion')}</Text>
          <ScoreSlider value={score} onValueChange={setScore} />
          <Button
            label={t('gameDetail.saveScore')}
            onPress={handleSaveScore}
            disabled={score == null}
            loading={createReview.isPending}
          />
          <Pressable onPress={openEditor} accessibilityRole="button" hitSlop={8} className="items-center">
            <Text className="text-body text-brand-primary">{t('gameDetail.writeWithText')}</Text>
          </Pressable>
        </Card>
      ) : (
        <Pressable
          onPress={() => setRateOpen(true)}
          accessibilityRole="button"
          hitSlop={8}
          className="self-start"
        >
          <Text className="text-body text-brand-primary">{t('gameDetail.rateIt')}</Text>
        </Pressable>
      )}

      <ActionSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={status ? t('gameStatus.statusInLibrary') : t('gameStatus.addToLibrary')}
        subtitle={
          status
            ? t('gameStatus.currently', { status: GAME_STATUS_LABEL[status] })
            : t('gameStatus.howToMark')
        }
        actions={sheetActions}
      />
    </View>
  );
}

function StatusButton({
  label,
  icon,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const color = selected ? tokens.color.brand.primary : tokens.color.text.secondary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      className={`flex-1 items-center justify-center gap-1 rounded-xl border py-3 ${
        selected ? 'border-brand-primary bg-brand-primary/10' : 'border-border bg-bg-elevated'
      }`}
    >
      <Ionicons name={icon} size={20} color={color} />
      <Text
        className={`text-caption font-medium ${selected ? 'text-brand-primary' : 'text-text-body'}`}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// ─── CommunityBlock ──────────────────────────────────────────────────────────

const COMMUNITY_PREVIEW = 3;

function CommunityBlock({ gameId }: { gameId: string | null }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { data, isLoading } = useGameCommunity(gameId);
  const [expanded, setExpanded] = useState(false);

  if (gameId && isLoading) {
    return <Skeleton width="100%" height={96} className="rounded-xl" />;
  }

  const count = data?.count ?? 0;
  const reviews = data?.reviews ?? [];
  const visible = expanded ? reviews : reviews.slice(0, COMMUNITY_PREVIEW);

  return (
    <View className="gap-3">
      <Text className="text-section uppercase text-brand-muted">{t('gameDetail.community')}</Text>

      {data?.average != null ? (
        <View className="flex-row items-baseline gap-2">
          <Text
            className="text-h1 text-text-primary"
            style={{ fontFamily: tokens.fontFamily.monoMedium }}
          >
            {data.average.toFixed(1)}
          </Text>
          <Text className="text-body text-text-secondary">
            {t('gameDetail.communityScore', { count })}
          </Text>
        </View>
      ) : (
        <Text className="text-body text-text-secondary">
          {count === 0 ? t('gameDetail.communityEmpty') : t('gameDetail.communityFew', { count })}
        </Text>
      )}

      {visible.map((r) => (
        <CommunityReviewCard
          key={r.id}
          review={r}
          onPress={() => router.push(`/review/${r.id}` as never)}
          onUserPress={() => router.push(`/profile/${r.user.id}` as never)}
        />
      ))}

      {reviews.length > COMMUNITY_PREVIEW && (
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          accessibilityRole="button"
          hitSlop={8}
          className="self-start"
        >
          <Text className="text-body text-brand-primary">
            {expanded ? t('gameDetail.showLess') : t('gameDetail.moreReviews')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function CommunityReviewCard({
  review,
  onPress,
  onUserPress,
}: {
  review: CommunityReview;
  onPress: () => void;
  onUserPress: () => void;
}) {
  const { t } = useTranslation();
  const name = review.user.display_name || review.user.username;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t('gameDetail.openReviewBy', { name })}>
      <Card variant="default" padding="md" className="gap-2">
        <View className="flex-row items-center justify-between">
          <Pressable
            onPress={onUserPress}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={name}
            className="flex-row items-center gap-2 flex-1"
          >
            <Avatar name={name} uri={review.user.avatar_url} size="sm" />
            <Text className="text-body font-medium text-text-primary" numberOfLines={1}>
              {name}
            </Text>
            {review.followed && (
              <Text className="text-caption text-text-tertiary">· {t('gameDetail.youFollow')}</Text>
            )}
          </Pressable>
          <ScoreBadge score={review.score} size="sm" />
        </View>
        {review.has_spoiler ? (
          <Text className="text-body text-text-secondary italic">{t('gameDetail.spoilerHidden')}</Text>
        ) : (
          <Text className="text-body-lg text-text-body" numberOfLines={4}>
            {review.body}
          </Text>
        )}
      </Card>
    </Pressable>
  );
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function buildScoreSources(game: Game) {
  const sources = [];
  if (game.metacritic_score != null) {
    sources.push({ source: 'Metacritic', score: game.metacritic_score, max: 100 });
  }
  if (game.rawg_rating != null && game.rawg_rating > 0) {
    // rawg_id negativo = jogo que veio da IGDB; a nota é dela, na escala da RAWG.
    const source = game.rawg_id != null && game.rawg_id < 0 ? 'IGDB' : 'RAWG';
    sources.push({ source, score: game.rawg_rating, max: 5 });
  }
  return sources;
}

function formatYear(dateStr: string): string {
  const year = dateStr.slice(0, 4);
  return year ?? dateStr;
}
