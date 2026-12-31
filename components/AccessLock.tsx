'use client';

import type { ReactNode } from 'react';
import { useAllowed, type Action } from '@/components/useAllowed';

/**
 * Ein Formular für alle, die es lesen, aber nicht alle, die es ändern dürfen: ohne das Recht sind die
 * Felder gesperrt und die Knöpfe weg (`.form-lock`). Reiter und Filter gehören nicht hinein.
 */
export default function AccessLock({ action, children }: { action: Action; children: ReactNode }) {
  const open = useAllowed()(action);
  return (
    <fieldset className="form-lock" disabled={!open}>
      {children}
    </fieldset>
  );
}
