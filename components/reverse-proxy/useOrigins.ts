'use client';

import { useCallback, useState } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import { useApp } from '@/components/AppShell';
import { errorText } from '@/components/errorText';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import type { OriginGroup } from '@/lib/haproxy/origins';
import type { OriginsView } from '@/lib/haproxy/origins-read';
import { useT } from '@/lib/i18n/react';

export type Origins = OriginsView & { you: { ip: string; group: OriginGroup } | null };

/** Woher die Besucher der letzten 24 Stunden kamen. */
export function useOrigins(): { data: Origins | null; error: string } {
  const { apiFetch } = useApp();
  const { t } = useT();
  const [data, setData] = useState<Origins | null>(() => lastKept('origins') ?? null);
  useKeep('origins', data);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/origins');
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      setData(body.data as Origins);
      setError('');
    } catch (err) {
      setError(errorText(err, t('Die Auswertung konnte nicht geladen werden.')));
    }
  }, [apiFetch, t]);

  useMountedLoad(load);
  usePolling(load, 60_000);
  return { data, error };
}
