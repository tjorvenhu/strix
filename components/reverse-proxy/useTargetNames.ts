'use client';

/**
 * Aus dem Namen eines Backends die Domain oder den Namen machen, den jemand eingetragen hat.
 *
 * Statistik und Log kennen nur den Namen aus `haproxy.cfg` (`shop_example_org`).
 * Bis die Ziele geladen sind, und für entfernte Ziele, bleibt es bei diesem Namen.
 */

import { useCallback, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useT } from '@/lib/i18n/react';
import { routeBackendFor } from '@/lib/haproxy/config';
import { ownTargetName } from '@/lib/haproxy/traffic-detail';
import type { ProxyRow } from './types';

export function useTargetNames(): (backend: string) => string {
  return useTargetInfo().nameOf;
}

/** Dazu, wer gerade auf seiner Reserve läuft. `reload` liest beides neu. */
export function useTargetInfo(): { nameOf: (backend: string) => string; onReserve: string[]; reload: () => Promise<void> } {
  const { apiFetch } = useApp();
  const { t } = useT();
  const [domains, setDomains] = useState<ReadonlyMap<string, string>>(new Map());
  const [onReserve, setOnReserve] = useState<string[]>([]);

  const reload = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/services');
      const answer = await res.json();
      if (!answer.success) return;
      const proxies = answer.data as ProxyRow[];
      const services = proxies.flatMap((proxy) => proxy.services);
      setOnReserve(proxies.flatMap((proxy) => proxy.onReserve ?? []));
      setDomains(
        new Map([
          ...proxies.flatMap((proxy) => proxy.streams).flatMap(({ id, name, port, domains: [first] }) => {
            const known = name || (port === null ? first : t('Port {port} (TCP)', { port }));
            return known ? [[id, known] as const] : [];
          }),
          ...services.flatMap(({ id, domains: [first], routes }) =>
            first
              ? [[id, first] as const, ...routes.map(({ name, paths }) => [routeBackendFor(id, name), `${first}${paths[0] ?? ''}`] as const)]
              : []
          ),
        ])
      );
    } catch {
      // Ohne die Domains stehen die Namen aus HAProxy da.
    }
  }, [apiFetch, t]);
  useMountedLoad(reload);

  const nameOf = useCallback(
    (backend: string) => {
      const own = ownTargetName(backend);
      return own ? t(own) : (domains.get(backend) ?? backend);
    },
    [domains, t]
  );
  return { nameOf, onReserve, reload };
}
