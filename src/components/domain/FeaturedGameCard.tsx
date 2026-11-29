import { Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/src/components/ui';
import { useGameDetail } from '@/src/hooks/useGames';
import { sizedImageUrl } from '@/src/lib/imageUrl';
import { tokens } from '@/src/theme/tokens';

const CARD_HEIGHT = 200;

/**
 * Destaque do topo da Home (ver src/config/featured.ts). Título e imagem vêm
 * do catálogo. Se o jogo não carregar, o card some em vez de mostrar erro:
 * é um extra, não pode ocupar a Home com uma mensagem de falha.
 */
export function FeaturedGameCard({ rawgId, onPress }: { rawgId: number; onPress: () => void }) {
  const { t } = useTranslation();
  const { data: game, isLoading, isError } = useGameDetail(rawgId);

  if (isLoading) {
    return (
      <View className="mx-5 mt-3">
        <Skeleton width="100%" height={CARD_HEIGHT} className="rounded-2xl" />
      </View>
    );
  }

  if (isError || !game) return null;

  const image = sizedImageUrl(game.background_url ?? game.cover_url, 1280);

  return (
    <View className="mx-5 mt-3">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${t('featured.badge')}: ${game.title}`}
        accessibilityHint={t('featured.cta')}
      >
        {/* Estilo num View de dentro: com o NativeWind, `style` em função no
            Pressable é descartado e o card perdia altura e layout. */}
        {({ pressed }) => (
          <View
            style={{
              height: CARD_HEIGHT,
              borderRadius: 16,
              overflow: 'hidden',
              backgroundColor: tokens.color.bg.elevated,
              opacity: pressed ? 0.9 : 1,
            }}
          >
            {image ? (
              <Image
                source={{ uri: image }}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={200}
                accessibilityIgnoresInvertColors
              />
            ) : (
              <LinearGradient
                colors={[tokens.color.brand.dark, tokens.color.bg.primary]}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                }}
              />
            )}

            {/* Escurece a metade de baixo para o texto ficar legível em qualquer capa */}
            <LinearGradient
              colors={['transparent', 'rgba(0,0,0,0.85)']}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: CARD_HEIGHT * 0.7,
              }}
            />

            <View
              style={{
                position: 'absolute',
                top: 12,
                left: 12,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: tokens.color.brand.primary,
              }}
            >
              <Ionicons name="star" size={10} color="#fff" />
              <Text
                style={{
                  fontFamily: tokens.fontFamily.monoMedium,
                  fontSize: 10,
                  letterSpacing: 1,
                  color: '#fff',
                  textTransform: 'uppercase',
                }}
              >
                {t('featured.badge')}
              </Text>
            </View>

            <View
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                bottom: 14,
                flexDirection: 'row',
                alignItems: 'flex-end',
                gap: 12,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text
                  numberOfLines={2}
                  style={{
                    fontFamily: tokens.fontFamily.medium,
                    fontSize: 22,
                    lineHeight: 26,
                    color: tokens.color.text.primary,
                  }}
                >
                  {game.title}
                </Text>
                <Text
                  numberOfLines={2}
                  style={{
                    fontFamily: tokens.fontFamily.regular,
                    fontSize: 13,
                    color: tokens.color.text.body,
                    marginTop: 2,
                  }}
                >
                  {t('featured.subtitle')}
                </Text>
              </View>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.15)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.3)',
                }}
              >
                <Text
                  style={{
                    fontFamily: tokens.fontFamily.medium,
                    fontSize: 13,
                    color: '#fff',
                  }}
                >
                  {t('featured.cta')}
                </Text>
                <Ionicons name="arrow-forward" size={14} color="#fff" />
              </View>
            </View>
          </View>
        )}
      </Pressable>
    </View>
  );
}
