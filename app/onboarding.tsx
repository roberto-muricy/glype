import { useEffect, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { Avatar, Button, Toast } from '@/src/components/ui';
import { SwipeDeck, type SwipeDirection } from '@/src/components/domain';
import { useUpdateProfile } from '@/src/hooks/useProfile';
import { useSuggestedUsers, useFollowUser, useUnfollowUser } from '@/src/hooks/useFeed';
import { useDiscoverQueue, useDismissGame, useWishlistFromDiscover } from '@/src/hooks/useDiscover';
import { track } from '@/src/lib/analytics';
import { tokens } from '@/src/theme/tokens';
import { genreLabel } from '@/src/utils/genres';
import { useAuthStore } from '@/src/stores/auth';
import { markOnboardingSeen } from '@/src/lib/onboardingSeen';
import { maybeAskForPush } from '@/src/lib/pushPrompt';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

// ─── Constants ────────────────────────────────────────────────────────────────

// O nome de cada gênero vem de `genreLabel`, o mesmo do perfil e da busca.
const GENRE_OPTIONS: { value: string; icon: IoniconName }[] = [
  { value: 'action', icon: 'flash-outline' },
  { value: 'role-playing-games-rpg', icon: 'color-wand-outline' },
  { value: 'adventure', icon: 'map-outline' },
  { value: 'shooter', icon: 'locate-outline' },
  { value: 'sports', icon: 'football-outline' },
  { value: 'racing', icon: 'car-sport-outline' },
  { value: 'indie', icon: 'color-palette-outline' },
  { value: 'strategy', icon: 'bulb-outline' },
  { value: 'puzzle', icon: 'extension-puzzle-outline' },
  { value: 'fighting', icon: 'fitness-outline' },
  { value: 'platformer', icon: 'walk-outline' },
  { value: 'horror', icon: 'skull-outline' },
];

const MIN_GENRES = 3;
const MIN_DISCOVER_SWIPES = 5;
const TOTAL_STEPS = 3;
// O passo dos jogos é opcional e não entra na contagem "Passo X de Y".
const COUNTED_STEPS = 2;

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function OnboardingScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const updateProfile = useUpdateProfile();
  const userId = useAuthStore((st) => st.session?.user.id ?? null);
  const setOnboardingSeen = useAuthStore((st) => st.setOnboardingSeen);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Busca as sugestões do passo "Encontre jogadores" já na abertura: a consulta
  // leva duas idas ao servidor, e começando só no último passo muita gente
  // tocava em "Começar" antes de a lista aparecer. O cache do React Query
  // entrega o resultado pronto ao StepFollow.
  useSuggestedUsers();

  const toggle = (value: string) => {
    setSelected((prev) =>
      prev.includes(value) ? prev.filter((g) => g !== value) : [...prev, value],
    );
    setError(null);
  };

  // Funil do onboarding: antes só existia um evento, no fim do passo 2, então
  // não dava para saber em qual passo as pessoas desistiam.
  useEffect(() => {
    track('onboarding_started');
  }, []);

  /** Passo concluído, seja avançando ou pulando. `count` é o que a pessoa fez
   *  no passo: gêneros escolhidos, swipes dados, perfis seguidos. */
  const trackStep = (
    stepNumber: 1 | 2 | 3,
    name: 'genres' | 'discover' | 'follow',
    skipped: boolean,
    count: number,
    extra?: Record<string, string | number | boolean>,
  ) => {
    track('onboarding_step_completed', { step: stepNumber, name, skipped, count, ...extra });
  };

  const finish = (lastStep: 1 | 2 | 3) => {
    track('onboarding_finished', { last_step: lastStep });
    // Sem a marca, quem pulou sem escolher gênero voltaria aqui a cada abertura.
    if (userId) markOnboardingSeen(userId);
    setOnboardingSeen(true);
    router.replace('/(tabs)');
  };

  const handleGenresContinue = async () => {
    if (selected.length < MIN_GENRES) {
      setError(t('onboarding.genresMinError', { count: MIN_GENRES }));
      return;
    }
    try {
      await updateProfile.mutateAsync({ favorite_genres: selected });
      trackStep(1, 'genres', false, selected.length);
      setStep(2); // discover swipe deck (opcional)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('profile.errorSaving'));
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-bg-primary" edges={['top', 'bottom']}>
      {/* ─── Progress bar ─── */}
      <View className="flex-row gap-2 px-6 pt-4 pb-2">
        {Array.from({ length: TOTAL_STEPS }).map((_, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: 3,
              borderRadius: 2,
              backgroundColor:
                i < step
                  ? tokens.color.brand.primary
                  : tokens.color.border.DEFAULT,
            }}
          />
        ))}
      </View>

      {step === 1 ? (
        <StepGenres
          selected={selected}
          onToggle={toggle}
          onContinue={handleGenresContinue}
          onSkip={() => {
            trackStep(1, 'genres', true, selected.length);
            finish(1);
          }}
          loading={updateProfile.isPending}
          error={error}
        />
      ) : step === 2 ? (
        <StepDiscover
          genres={selected}
          onContinue={(swipes) => {
            trackStep(2, 'discover', false, swipes);
            setStep(3);
          }}
          onSkip={(swipes) => {
            trackStep(2, 'discover', true, swipes);
            setStep(3);
          }}
        />
      ) : (
        <StepFollow
          onFinish={(followedCount, skipped, info) => {
            trackStep(3, 'follow', skipped, followedCount, info);
            finish(3);
            // Quem seguiu alguém tem motivo para querer saber quando seguirem de volta.
            if (followedCount > 0) maybeAskForPush('onboarding');
          }}
        />
      )}
    </SafeAreaView>
  );
}

// ─── Step 1: Gêneros ──────────────────────────────────────────────────────────

function StepGenres({
  selected,
  onToggle,
  onContinue,
  onSkip,
  loading,
  error,
}: {
  selected: string[];
  onToggle: (v: string) => void;
  onContinue: () => void;
  onSkip: () => void;
  loading: boolean;
  error: string | null;
}) {
  const { t } = useTranslation();
  return (
    <ScrollView
      contentContainerStyle={{ flexGrow: 1, paddingBottom: 32 }}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View className="px-6 pt-6 pb-5">
        <Text className="text-caption text-text-tertiary uppercase tracking-widest mb-2">
          {t('onboarding.stepOf', { step: 1, total: COUNTED_STEPS })}
        </Text>
        <Text className="text-h1 text-text-primary">
          {t('onboarding.genresTitle')}
        </Text>
        <Text className="text-body text-text-secondary mt-2">
          {t('onboarding.genresSubtitle')}{' '}
          <Text className="text-text-tertiary">
            {t('onboarding.genresMin', { count: MIN_GENRES })}
          </Text>
        </Text>
      </View>

      {/* Genre grid */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, gap: 10 }}>
        {GENRE_OPTIONS.map((g) => {
          const isSelected = selected.includes(g.value);
          const label = genreLabel(g.value, t);
          return (
            <Pressable
              key={g.value}
              onPress={() => onToggle(g.value)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              accessibilityLabel={label}
              style={{
                width: '47%',
                borderRadius: tokens.radius.xl,
                borderWidth: 1.5,
                borderColor: isSelected ? tokens.color.brand.primary : tokens.color.border.DEFAULT,
                backgroundColor: isSelected ? tokens.color.brand.dark : tokens.color.bg.elevated,
                paddingVertical: 16,
                paddingHorizontal: 12,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <Ionicons
                name={g.icon}
                size={22}
                color={isSelected ? tokens.color.brand.primary : tokens.color.text.secondary}
              />
              <Text
                style={{
                  color: isSelected ? tokens.color.text.primary : tokens.color.text.body,
                  fontSize: tokens.fontSize['body-lg'],
                  fontFamily: isSelected ? tokens.fontFamily.medium : tokens.fontFamily.regular,
                  flex: 1,
                }}
              >
                {label}
              </Text>
              {isSelected && (
                // No canto, para não apertar o nome: em tela estreita ele
                // quebrava no meio ("Platafor/ma").
                <View
                  style={{
                    position: 'absolute',
                    top: 6,
                    right: 6,
                    width: 18,
                    height: 18,
                    borderRadius: 9,
                    backgroundColor: tokens.color.brand.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: '#fff', fontSize: 11, fontFamily: tokens.fontFamily.medium }}>✓</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      {/* Counter + error */}
      <View className="px-6 mt-4">
        <Text className="text-caption text-text-tertiary">
          {selected.length}{' '}
          {selected.length !== 1 ? t('profile.selectedPlural') : t('profile.selected')}
          {selected.length >= MIN_GENRES ? ' ✓' : ''}
        </Text>
        {error && (
          <View className="mt-2">
            <Toast variant="danger" title={error} />
          </View>
        )}
      </View>

      {/* Actions */}
      <View className="px-6 mt-6 gap-3">
        <Button
          label={
            loading
              ? t('common.saving')
              : selected.length < MIN_GENRES
                ? t('onboarding.selectMore', { count: MIN_GENRES - selected.length })
                : t('discover.continue')
          }
          size="lg"
          disabled={selected.length < MIN_GENRES || loading}
          loading={loading}
          onPress={onContinue}
        />
        <Button label={t('onboarding.skipForNow')} size="lg" variant="ghost" onPress={onSkip} />
      </View>
    </ScrollView>
  );
}

// ─── Step 2: Seguir pessoas ───────────────────────────────────────────────────

function StepFollow({
  onFinish,
}: {
  /** Quantos perfis a pessoa seguiu, se saiu pelo "Pular", e o que ela viu:
   *  `shown` sugestões na tela, `loaded` se a lista já tinha chegado e `ms`
   *  no passo. */
  onFinish: (
    followedCount: number,
    skipped: boolean,
    info: { shown: number; loaded: boolean; ms: number },
  ) => void;
}) {
  const { t } = useTranslation();
  const { data: users, isLoading } = useSuggestedUsers();
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  const [shownAt] = useState(() => Date.now());

  const finishStep = (skipped: boolean) =>
    onFinish(skipped ? 0 : followed.size, skipped, {
      shown: users?.length ?? 0,
      loaded: !isLoading,
      ms: Date.now() - shownAt,
    });
  const follow = useFollowUser();
  const unfollow = useUnfollowUser();

  const handleToggleFollow = (userId: string) => {
    if (followed.has(userId)) {
      unfollow.mutate(userId);
      setFollowed((prev) => { const s = new Set(prev); s.delete(userId); return s; });
    } else {
      follow.mutate(userId);
      setFollowed((prev) => new Set(prev).add(userId));
    }
  };

  return (
    <ScrollView
      contentContainerStyle={{ flexGrow: 1, paddingBottom: 32 }}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View className="px-6 pt-6 pb-5">
        <Text className="text-caption text-text-tertiary uppercase tracking-widest mb-2">
          {t('onboarding.stepOf', { step: 2, total: COUNTED_STEPS })}
        </Text>
        <Text className="text-h1 text-text-primary">
          {t('onboarding.followTitle')}
        </Text>
        <Text className="text-body text-text-secondary mt-2">
          {t('onboarding.followSubtitle')}
        </Text>
      </View>

      {/* User list */}
      {isLoading ? (
        <View className="items-center justify-center py-12">
          <ActivityIndicator color={tokens.color.brand.primary} />
        </View>
      ) : (users ?? []).length === 0 ? (
        <View className="items-center py-12 px-8">
          <Text
            style={{
              fontFamily: tokens.fontFamily.medium,
              fontSize: 36,
              color: tokens.color.brand.primary,
              marginBottom: 12,
            }}
          >
            G
          </Text>
          <Text className="text-body text-text-secondary text-center">
            {t('onboarding.followEmpty')}
          </Text>
        </View>
      ) : (
        <View className="px-5 gap-2">
          {(users ?? []).map((user) => {
            const isFollowed = followed.has(user.id);
            return (
              <View
                key={user.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: tokens.radius.xl,
                  backgroundColor: tokens.color.bg.elevated,
                  borderWidth: 1,
                  borderColor: isFollowed
                    ? tokens.color.brand.primary
                    : tokens.color.border.subtle,
                }}
              >
                <Avatar
                  name={user.display_name ?? user.username}
                  uri={user.avatar_url}
                  size="md"
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontFamily: tokens.fontFamily.medium,
                      fontSize: 15,
                      color: tokens.color.text.primary,
                    }}
                    numberOfLines={1}
                  >
                    {user.display_name ?? user.username}
                  </Text>
                  {(user.favorite_genres?.length ?? 0) > 0 && (
                    <Text
                      style={{
                        fontFamily: tokens.fontFamily.regular,
                        fontSize: 12,
                        color: tokens.color.text.secondary,
                        marginTop: 2,
                      }}
                      numberOfLines={1}
                    >
                      {user.favorite_genres.slice(0, 3).map((g) => genreLabel(g, t)).join(' · ')}
                    </Text>
                  )}
                </View>
                <Pressable
                  onPress={() => handleToggleFollow(user.id)}
                  accessibilityRole="button"
                  accessibilityLabel={t(
                    isFollowed ? 'onboarding.unfollowA11y' : 'onboarding.followA11y',
                    { name: user.username },
                  )}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 6,
                    borderRadius: 20,
                    backgroundColor: isFollowed ? 'transparent' : tokens.color.brand.primary,
                    borderWidth: 1,
                    borderColor: isFollowed ? tokens.color.border.DEFAULT : tokens.color.brand.primary,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: tokens.fontFamily.medium,
                      fontSize: 13,
                      color: isFollowed ? tokens.color.text.secondary : '#ffffff',
                    }}
                  >
                    {isFollowed ? t('common.following') : t('common.follow')}
                  </Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}

      {/* Actions */}
      <View className="px-6 mt-6 gap-3">
        {/* Enquanto a lista carrega, só "Pular": um "Começar" ali parecia o
            caminho natural e tirava a pessoa do passo sem ver ninguém. */}
        {!isLoading && (
          <Button
            label={
              followed.size > 0
                ? t('onboarding.startFollowing', { count: followed.size })
                : t('onboarding.start')
            }
            size="lg"
            onPress={() => finishStep(false)}
          />
        )}
        {followed.size === 0 && (
          <Button
            label={t('discover.skip')}
            size="lg"
            variant="ghost"
            onPress={() => finishStep(true)}
          />
        )}
      </View>
    </ScrollView>
  );
}

// ─── Step 2: Discover (swipe deck opcional) ──────────────────────────────────

function StepDiscover({
  genres,
  onContinue,
  onSkip,
}: {
  genres: string[];
  /** Recebe quantos swipes a pessoa deu, para o funil saber o esforço no passo. */
  onContinue: (swipes: number) => void;
  onSkip: (swipes: number) => void;
}) {
  const { t } = useTranslation();
  const { queue, isLoading, hasMore, prefetchMore, pop } = useDiscoverQueue(genres, 12);
  const dismissMutation = useDismissGame();
  const wishlistMutation = useWishlistFromDiscover();
  const [swipeCount, setSwipeCount] = useState(0);

  // Track open
  useEffect(() => {
    track('discover_opened', { source: 'onboarding' });
  }, []);

  // Prefetch
  useEffect(() => {
    if (queue.length <= 4 && hasMore && !isLoading) {
      prefetchMore();
    }
  }, [queue.length, hasMore, isLoading, prefetchMore]);

  const canContinue = swipeCount >= MIN_DISCOVER_SWIPES || queue.length === 0;

  const handleSwipe = async (
    game: { rawg_id: number | null },
    direction: SwipeDirection,
  ) => {
    if (game.rawg_id == null) {
      pop(game.rawg_id);
      return;
    }
    const position = swipeCount;
    setSwipeCount((c) => c + 1);
    if (direction === 'right') {
      wishlistMutation.mutate({ rawgId: game.rawg_id, position });
    } else if (direction === 'left') {
      dismissMutation.mutate({ rawgId: game.rawg_id, position });
    }
    // Up = ignora no onboarding (não abrimos detalhe pra não interromper)
    pop(game.rawg_id);
  };

  return (
    <View style={{ flex: 1, paddingHorizontal: 20 }}>
      <View style={{ marginBottom: 12 }}>
        <Text
          style={{
            fontFamily: tokens.fontFamily.medium,
            fontSize: 22,
            color: tokens.color.text.primary,
          }}
        >
          {t('discover.onboardingTitle')}
        </Text>
        <Text
          style={{
            fontFamily: tokens.fontFamily.regular,
            fontSize: 13,
            color: tokens.color.text.secondary,
            marginTop: 4,
          }}
        >
          {t('discover.onboardingSubtitle')}
        </Text>
      </View>

      {/* Deck */}
      <View style={{ flex: 1 }}>
        {isLoading && queue.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={tokens.color.brand.primary} />
          </View>
        ) : queue.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text
              style={{
                fontFamily: tokens.fontFamily.regular,
                fontSize: 14,
                color: tokens.color.text.secondary,
                textAlign: 'center',
              }}
            >
              {t('discover.emptyTitle')}
            </Text>
          </View>
        ) : (
          <SwipeDeck queue={queue} onSwipe={handleSwipe} />
        )}
      </View>

      {/* Footer */}
      <View style={{ paddingTop: 12, paddingBottom: 8, gap: 8 }}>
        {!canContinue && (
          <Text
            style={{
              fontFamily: tokens.fontFamily.regular,
              fontSize: 12,
              color: tokens.color.text.tertiary,
              textAlign: 'center',
            }}
          >
            {t('discover.swipesNeeded', { count: MIN_DISCOVER_SWIPES - swipeCount })}
          </Text>
        )}
        <Button
          label={t('discover.continue')}
          size="lg"
          onPress={() => onContinue(swipeCount)}
          disabled={!canContinue}
        />
        <Button
          label={t('discover.skip')}
          size="lg"
          variant="ghost"
          onPress={() => onSkip(swipeCount)}
        />
      </View>
    </View>
  );
}
