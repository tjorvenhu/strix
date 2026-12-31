'use client';

import { useCallback } from 'react';
import { useApp } from '@/components/AppShell';
import { allows, needOf, type HttpMethod } from '@/lib/access';

/** Eine Handlung, geschrieben wie ihre Anfrage: `PATCH /api/settings`. */
export type Action = `${HttpMethod} /api/${string}`;

/**
 * Ob das angemeldete Konto eine Handlung darf. Gefragt wird die Tabelle, nach der auch der Server
 * entscheidet (`lib/access.ts`): ein Knopf ist zu sehen, genau wenn seine Anfrage durchgeht.
 */
export function useAllowed(): (action: Action) => boolean {
  const { access } = useApp().session;
  return useCallback(
    (action) => {
      const [method, path] = action.split(' ');
      return allows(access, needOf(method, path));
    },
    [access]
  );
}
