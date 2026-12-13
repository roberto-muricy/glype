// Tela própria antes da janela de permissão do sistema.
//
// Explica o que vai chegar: um resumo por dia, sem propaganda. "Ativar" abre a
// janela do sistema; "Agora não" fecha sem abrir, para não gastar o único
// pedido que o iOS permite. Quem decide quando ela aparece é
// `src/lib/pushPrompt.ts`; ela fica montada no layout raiz.

import { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut, SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/src/components/ui';
import { track } from '@/src/lib/analytics';
import { requestPushPermission } from '@/src/lib/push';
import { usePushPromptStore } from '@/src/lib/pushPrompt';
import { tokens } from '@/src/theme/tokens';

export function PushPromptSheet() {
  const { t } = useTranslation();
  const trigger = usePushPromptStore((s) => s.trigger);
  const hide = usePushPromptStore((s) => s.hide);

  useEffect(() => {
    if (trigger) track('push_prompt_shown', { trigger });
  }, [trigger]);

  const answer = (choice: 'enable' | 'later') => {
    if (!trigger) return;
    track('push_prompt_answered', { answer: choice, trigger });
    hide();
    // A janela do sistema depois que a nossa fechou.
    if (choice === 'enable') setTimeout(() => requestPushPermission(trigger), 350);
  };

  const later = () => answer('later');

  return (
    <Modal
      transparent
      visible={trigger != null}
      animationType="none"
      statusBarTranslucent
      onRequestClose={later}
    >
      <View style={{ flex: 1 }}>
        <Animated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(150)}
          style={StyleSheet.absoluteFill}
        >
          <Pressable
            style={styles.backdrop}
            onPress={later}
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
            <View className="px-5 pt-5 pb-2 gap-4">
              <View style={styles.icon}>
                <Ionicons name="notifications" size={26} color={tokens.color.brand.primary} />
              </View>
              <View className="gap-2">
                <Text className="text-h2 text-text-primary">
                  {trigger === 'onboarding' ? t('push.titleOnboarding') : t('push.title')}
                </Text>
                <Text className="text-body text-text-secondary">{t('push.body')}</Text>
              </View>
              <Button label={t('push.enable')} onPress={() => answer('enable')} />
              <Pressable
                onPress={later}
                accessibilityRole="button"
                hitSlop={8}
                className="items-center pb-2"
              >
                <Text className="text-body text-text-secondary">{t('push.notNow')}</Text>
              </Pressable>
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
  icon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.bg.surface,
  },
});
