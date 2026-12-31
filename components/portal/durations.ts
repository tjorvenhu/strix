import { useT } from '@/lib/i18n/react';
import { PORTAL_MINUTES } from '@/lib/portal/rules';

/** Die Dauern einer Freischaltung für eine Auswahl: „15 Minuten“, „8 Stunden“. */
export function usePortalDurations(): { value: string; label: string }[] {
  const { plural } = useT();
  return PORTAL_MINUTES.map((minutes) => ({
    value: String(minutes),
    label:
      minutes < 60
        ? plural(minutes, { one: '{count} Minute', other: '{count} Minuten' })
        : plural(minutes / 60, { one: '{count} Stunde', other: '{count} Stunden' }),
  }));
}
