'use client';

import { useCallback, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useT } from '@/lib/i18n/react';
// Nur der Typ: die Datei dahinter erreicht `lib/db`.
import type { SettingsView } from '@/lib/settings';

/** Die Antwort auf `PATCH /api/settings`. */
interface SaveResult {
  settings: SettingsView;
  acme: { ok: boolean; detail: string } | null;
  /** Der Lauf, der HAProxy nachzieht. `null`: keiner nötig. */
  runId: string | null;
}

/** Die Einstellungen lesen und teilweise ändern. `patch` wirft mit der Meldung des Servers. */
export function useSettings() {
  const { apiFetch } = useApp();
  const { t } = useT();
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const res = await apiFetch('/api/settings', { cache: 'no-store' });
      const body = await res.json();
      if (!body.success) throw new Error(body.error);
      setSettings(body.data as SettingsView);
      setError('');
    } catch {
      setError(t('Die Einstellungen konnten nicht geladen werden.'));
    }
  }, [apiFetch, t]);

  useMountedLoad(reload);

  const patch = useCallback(
    async (payload: Record<string, unknown>): Promise<SaveResult> => {
      const res = await apiFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!body.success) throw new Error(body.error || t('Die Einstellung ließ sich nicht speichern.'));
      const result = body.data as SaveResult;
      setSettings(result.settings);
      return result;
    },
    [apiFetch, t]
  );

  return { settings, setSettings, error, reload, patch };
}
