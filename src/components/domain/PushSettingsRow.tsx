// Linha "Notificações" do perfil: liga e desliga o resumo diário.
//
// Ligada = permissão do sistema dada e `profiles.push_enabled` verdadeiro.
// Desligar só muda o perfil (o servidor para de enviar); a permissão do
// sistema fica como está. Se o sistema bloqueou e não deixa perguntar de novo,
// a linha abre os ajustes do aparelho. Nos binários sem o módulo nativo, ela
// não aparece.

import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking, Pressable, Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useUpdateProfile } from '@/src/hooks/useProfile';
import { track } from '@/src/lib/analytics';
import {
  getPushPermission,
  isPushAvailable,
  requestPushPermission,
  type PushPermission,
} from '@/src/lib/push';
import { captureException } from '@/src/lib/sentry';
import { useAuthStore } from '@/src/stores/auth';
import { tokens } from '@/src/theme/tokens';

export function PushSettingsRow() {
  const { t } = useTranslation();
  const profile = useAuthStore((s) => s.profile);
  const updateProfile = useUpdateProfile();
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const available = isPushAvailable();

  const refresh = useCallback(() => {
    getPushPermission().then(setPermission);
  }, []);

  // A pessoa pode ter mudado a permissão nos ajustes e voltado.
  useEffect(() => {
    if (!available) return;
    refresh();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [available, refresh]);

  if (!available || !permission) return null;

  const blocked = !permission.granted && !permission.canAskAgain;
  const on = permission.granted && profile?.push_enabled !== false;
  const busy = updateProfile.isPending;

  const openSettings = () => {
    Linking.openSettings().catch(() =>
      Alert.alert(t('common.error'), t('common.couldNotOpenLink')),
    );
  };

  const setEnabled = async (next: boolean) => {
    try {
      if (next && !permission.granted) {
        if (!permission.canAskAgain) return openSettings();
        const granted = await requestPushPermission('profile');
        refresh();
        if (!granted) return;
      }
      if ((profile?.push_enabled !== false) !== next) {
        await updateProfile.mutateAsync({ push_enabled: next });
      }
      track('push_setting_changed', { enabled: next });
    } catch (e) {
      captureException(e, undefined, { area: 'push_setting' });
      Alert.alert(t('common.error'), t('profile.notificationsError'));
    }
  };

  return (
    <>
      <View className="h-px bg-border-subtle mx-4" />
      <Pressable
        onPress={blocked ? openSettings : () => setEnabled(!on)}
        disabled={busy}
        accessibilityRole="switch"
        accessibilityState={{ checked: on, disabled: busy }}
        accessibilityLabel={t('profile.notifications')}
        accessibilityHint={blocked ? t('profile.notificationsBlocked') : undefined}
        className="flex-row items-center gap-3 px-4 py-3 active:bg-bg-surface"
      >
        <Ionicons name="notifications-outline" size={20} color={tokens.color.text.secondary} />
        <View className="flex-1">
          <Text className="text-body text-text-primary">{t('profile.notifications')}</Text>
          {blocked && (
            <Text className="text-caption text-text-tertiary mt-0.5">
              {t('profile.notificationsBlocked')}
            </Text>
          )}
        </View>
        <Switch
          value={on}
          onValueChange={blocked ? openSettings : setEnabled}
          disabled={busy}
          trackColor={{ false: tokens.color.border.DEFAULT, true: tokens.color.brand.primary }}
          thumbColor="#FFFFFF"
          ios_backgroundColor={tokens.color.border.DEFAULT}
        />
      </Pressable>
    </>
  );
}
