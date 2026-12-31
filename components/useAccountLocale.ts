'use client';

import { useCallback, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { errorText } from '@/components/errorText';
import { useToast } from '@/components/Toast';
import type { Locale } from '@/lib/i18n/locale';
import { useT } from '@/lib/i18n/react';

/**
 * Die Sprache des eigenen Kontos wechseln, für den Knopf in der Kopfzeile und die Kontoseite.
 *
 * Erst speichern, dann umschalten: `reload()` holt die Sitzung mit der neuen Sprache, sonst stellte
 * `AppShell` auf die alte zurück. Das Cookie setzt die Route.
 */
export function useAccountLocale(): { saving: boolean; choose: (next: Locale) => Promise<void> } {
  const { apiFetch, reload } = useApp();
  const { notify } = useToast();
  const { t, locale, setLocale } = useT();
  const [saving, setSaving] = useState(false);

  const choose = useCallback(
    async (next: Locale) => {
      if (next === locale) return;
      setSaving(true);
      try {
        const res = await apiFetch('/api/account/locale', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ locale: next }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('Die Sprache ließ sich nicht speichern.'));
        await reload();
        setLocale(next);
      } catch (err: unknown) {
        notify({
          variant: 'error',
          title: t('Speichern fehlgeschlagen'),
          message: errorText(err, t('Die Sprache ließ sich nicht speichern.')),
        });
      } finally {
        setSaving(false);
      }
    },
    [apiFetch, reload, notify, t, locale, setLocale]
  );

  return { saving, choose };
}
