'use client';

import { useCallback, useEffect, useState } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import { useApp } from '@/components/AppShell';
import { errorText } from '@/components/errorText';
import { subscribeRunFinished } from '@/components/runs/runs';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import type { RejectionsView } from '@/lib/haproxy/rejections-read';
import { useT } from '@/lib/i18n/react';

const POLL_MS = 30_000;

/** Wer in den letzten 24 Stunden abgewiesen wurde. Die Übersicht und „Schutzregeln" lesen dasselbe. */
export function useRejections(): { data: RejectionsView | null; error: string } {
  const { apiFetch } = useApp();
  const { t } = useT();
  const [data, setData] = useState<RejectionsView | null>(() => lastKept('rejections') ?? null);
  useKeep('rejections', data);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/shield/rejections');
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      setData(body.data as RejectionsView);
      setError('');
    } catch (err) {
      setError(errorText(err, t('Das Log ließ sich nicht auswerten.')));
    }
  }, [apiFetch, t]);

  useMountedLoad(load);
  usePolling(load, POLL_MS);
  useEffect(() => subscribeRunFinished((ref) => void (ref.kind === 'haproxy' && load())), [load]);

  return { data, error };
}
