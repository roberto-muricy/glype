import i18n from '@/src/i18n';

// Locale de data por idioma do app (o mesmo fallback do i18n: inglês).
const DATE_LOCALE: Record<string, string> = { pt: 'pt-BR', en: 'en-US', es: 'es-ES' };

/**
 * Formata um timestamp ISO em texto relativo curto, no idioma do app.
 * Ex. em pt: "agora", "há 5 min", "há 3 h", "há 2 d", "há 4 sem", "12 de mai."
 */
export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const diffSec = Math.floor((Date.now() - then) / 1000);

  if (diffSec < 60) return i18n.t('common.time.now');

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return i18n.t('common.time.minutes', { count: diffMin });

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return i18n.t('common.time.hours', { count: diffHour });

  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return i18n.t('common.time.days', { count: diffDay });

  const diffWeek = Math.floor(diffDay / 7);
  if (diffWeek < 5) return i18n.t('common.time.weeks', { count: diffWeek });

  // Mais de ~1 mês: data abreviada
  return new Date(iso).toLocaleDateString(DATE_LOCALE[i18n.language] ?? 'en-US', {
    day: '2-digit',
    month: 'short',
  });
}
