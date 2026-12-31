'use client';

import { useCallback } from 'react';
import { useApp } from '@/components/AppShell';

/**
 * Eine Anfrage an Strix, die die Daten liefert oder mit der Meldung der Route wirft. Als Parameter
 * dort, wo ein Baustein auch im Assistenten steht: der hat kein `apiFetch`. Muss stabil sein.
 */
export type Send = <T>(path: string, init: { method: string; body?: string }) => Promise<T>;

export function useSend(): Send {
  const { apiFetch } = useApp();
  return useCallback(
    async (path, init) => {
      const res = await apiFetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error);
      return data.data;
    },
    [apiFetch]
  );
}
