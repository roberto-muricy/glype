import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, SectionHeader } from '@/src/components/ui';
import { ScoreSlider } from './ScoreSlider';
import { useMyLibrary, useSetGameStatus } from '@/src/hooks/useLibrary';
import { reviewKeys, useCreateReview } from '@/src/hooks/useReviews';
import { getMyReview } from '@/src/services/reviews.service';
import { noteHappyMoment } from '@/src/lib/reviewPrompt';
import { captureException } from '@/src/lib/sentry';
import { track } from '@/src/lib/analytics';
import { sizedImageUrl } from '@/src/lib/imageUrl';
import { tokens } from '@/src/theme/tokens';
import { hapticError, hapticLight, hapticSuccess } from '@/src/utils/haptics';
import type { Game, UserGame } from '@/src/types/models';

/** Quantos jogos "Jogando" a Home mostra. */
const MAX_ITEMS = 10;
const CARD_WIDTH = 280;

/**
 * "Jogando agora", no topo da Home.
 *
 * Cada jogo com status "Jogando" vira um card com "Terminei" e "Larguei". É o
 * ciclo natural de um diário de jogos, e antes não aparecia em lugar nenhum
 * além da biblioteca. "Terminei" marca como zerado e já pede a nota, a menos
 * que a pessoa já tenha review do jogo. Quem não está jogando nada não vê a
 * seção.
 *
 * O status sai com `source: 'library'`: o check de `user_games.source` só
 * aceita library, game, discover e review, e um valor novo exigiria migration
 * antes do OTA. O `now_playing_action` diz que veio daqui.
 */
export function NowPlayingSection() {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const { data } = useMyLibrary('playing');
  const setStatus = useSetGameStatus();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [rating, setRating] = useState<Game | null>(null);

  const items = (data ?? []).filter((ug) => ug.game?.rawg_id).slice(0, MAX_ITEMS);
  if (items.length === 0 && !rating) return null;

  const cardWidth = items.length === 1 ? width - 40 : CARD_WIDTH;

  const change = async (ug: UserGame, status: 'played' | 'dropped') => {
    if (pendingId) return;
    setPendingId(ug.game_id);
    try {
      await setStatus.mutateAsync({ gameId: ug.game_id, status, source: 'library' });
      track('now_playing_action', {
        action: status === 'played' ? 'finished' : 'dropped',
        game_id: ug.game_id,
      });
      if (status === 'dropped') {
        hapticLight();
        return;
      }
      hapticSuccess();
      // Quem já tem review do jogo não precisa de outra nota.
      const existing = await queryClient
        .fetchQuery({
          queryKey: reviewKeys.myReview(ug.game_id),
          queryFn: () => getMyReview(ug.game_id),
        })
        .catch(() => null);
      if (!existing) setRating(ug.game);
    } catch (e) {
      hapticError();
      captureException(e, { scope: 'now_playing', status });
      Alert.alert(t('common.error'), t('home.nowPlayingError'));
    } finally {
      setPendingId(null);
    }
  };

  return (
    <>
      {items.length > 0 && (
        <>
          <SectionHeader title={t('home.nowPlaying')} className="mt-1" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            scrollEnabled={items.length > 1}
            contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingBottom: 4 }}
          >
            {items.map((ug) => (
              <NowPlayingCard
                key={ug.game_id}
                game={ug.game}
                width={cardWidth}
                busy={pendingId === ug.game_id}
                disabled={pendingId != null}
                onOpen={() => {
                  track('now_playing_action', { action: 'opened', game_id: ug.game_id });
                  router.push(`/game/${ug.game.rawg_id}` as never);
                }}
                onFinish={() => change(ug, 'played')}
                onDrop={() => change(ug, 'dropped')}
              />
            ))}
          </ScrollView>
        </>
      )}
      <FinishedScoreSheet game={rating} onClose={() => setRating(null)} />
    </>
  );
}

function NowPlayingCard({
  game,
  width,
  busy,
  disabled,
  onOpen,
  onFinish,
  onDrop,
}: {
  game: Game;
  width: number;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
  onFinish: () => void;
  onDrop: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View
      style={{ width }}
      className="flex-row gap-3 rounded-xl bg-bg-surface border border-border-subtle p-3"
    >
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={game.title}>
        <Image
          source={{ uri: sizedImageUrl(game.cover_url, 640) ?? undefined }}
          style={{ width: 64, height: 86, borderRadius: 8, backgroundColor: tokens.color.bg.elevated }}
          contentFit="cover"
          transition={150}
        />
      </Pressable>
      <View className="flex-1 justify-between">
        <Pressable onPress={onOpen} accessibilityRole="button">
          <Text className="text-body text-text-primary font-medium" numberOfLines={2}>
            {game.title}
          </Text>
        </Pressable>
        <View className="flex-row gap-2">
          <Button
            label={t('home.finished')}
            size="sm"
            onPress={onFinish}
            loading={busy}
            disabled={disabled}
            className="flex-1"
          />
          <Button
            label={t('home.dropped')}
            size="sm"
            variant="secondary"
            onPress={onDrop}
            disabled={disabled}
          />
        </View>
      </View>
    </View>
  );
}

/** Nota depois do "Terminei". O texto fica para o editor, opcional. */
function FinishedScoreSheet({ game, onClose }: { game: Game | null; onClose: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const createReview = useCreateReview();
  const [score, setScore] = useState<number | null>(null);

  const close = () => {
    setScore(null);
    onClose();
  };

  const save = async () => {
    if (!game?.rawg_id || score == null || createReview.isPending) return;
    try {
      await createReview.mutateAsync({
        rawgId: game.rawg_id,
        flow: 'home',
        draft: {
          score,
          body: null,
          playtime_hours: null,
          completed: true,
          has_spoiler: false,
          is_public: true,
        },
      });
      hapticSuccess();
      noteHappyMoment('review_created');
      close();
    } catch (e) {
      hapticError();
      captureException(e, { scope: 'now_playing_score', rawg_id: game.rawg_id });
      Alert.alert(t('common.error'), t('gameDetail.errorSavingScore'));
    }
  };

  const writeReview = () => {
    if (!game?.rawg_id) return;
    const initial = score != null ? `&initialScore=${score}` : '';
    const rawgId = game.rawg_id;
    close();
    router.push(`/review/new?rawgId=${rawgId}${initial}` as never);
  };

  return (
    <Modal
      transparent
      visible={game != null}
      animationType="none"
      statusBarTranslucent
      onRequestClose={close}
    >
      <View style={{ flex: 1 }}>
        <Animated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(150)}
          style={StyleSheet.absoluteFill}
        >
          <Pressable
            style={styles.backdrop}
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
          />
        </Animated.View>
        <Animated.View
          entering={SlideInDown.duration(260)}
          exiting={SlideOutDown.duration(200)}
          style={styles.sheetWrapper}
        >
          <SafeAreaView edges={['bottom']} style={styles.sheet}>
            <View style={styles.handle} />
            <View className="px-5 pt-4 pb-2 gap-4">
              <View>
                <Text className="text-h2 text-text-primary" numberOfLines={2}>
                  {t('home.finishedTitle', { title: game?.title ?? '' })}
                </Text>
                <Text className="text-caption text-text-secondary mt-1">
                  {t('home.finishedSubtitle')}
                </Text>
              </View>
              <ScoreSlider value={score} onValueChange={setScore} />
              <Button
                label={t('gameDetail.saveScore')}
                onPress={save}
                disabled={score == null}
                loading={createReview.isPending}
              />
              <View className="flex-row justify-between pb-2">
                <Pressable onPress={writeReview} accessibilityRole="button" hitSlop={8}>
                  <Text className="text-body text-brand-primary">{t('gameDetail.writeWithText')}</Text>
                </Pressable>
                <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
                  <Text className="text-body text-text-secondary">{t('home.notNow')}</Text>
                </Pressable>
              </View>
            </View>
          </SafeAreaView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  sheetWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  sheet: {
    backgroundColor: tokens.color.bg.elevated,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: tokens.color.border.subtle,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: tokens.color.border.DEFAULT,
    alignSelf: 'center',
    marginTop: 8,
  },
});
