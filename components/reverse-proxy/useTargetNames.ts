'use client';

/**
 * Aus dem Namen eines Backends die Domain machen, die jemand eingetragen hat.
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
  const { apiFetch } = useApp();
  const { t } = useT();
  const [domains, setDomains] = useState<ReadonlyMap<string, string>>(new Map());

  useMountedLoad(
    useCallback(async () => {
      try {
        const res = await apiFetch('/api/haproxy/services');
        const answer = await res.json();
        if (!answer.success) return;
        const services = (answer.data as ProxyRow[]).flatMap((proxy) => proxy.services);
        setDomains(
          new Map(
            services.flatMap(({ id, domains: [first], routes }) =>
              first
                ? [[id, first] as const, ...routes.map(({ name, paths }) => [routeBackendFor(id, name), `${first}${paths[0] ?? ''}`] as const)]
                : []
            )
          )
        );
      } catch {
        // Ohne die Domains stehen die Namen aus HAProxy da.
      }
    }, [apiFetch])
  );

  return useCallback(
    (backend) => {
      const own = ownTargetName(backend);
      return own ? t(own) : (domains.get(backend) ?? backend);
    },
    [domains, t]
  );
}
