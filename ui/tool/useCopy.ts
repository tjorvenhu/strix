'use client';

import { useCallback } from 'react';
import { useT } from '@/lib/i18n/react';
import { useToast } from './Toast';

/**
 * Kopiert in die Zwischenablage und meldet es als Toast. Ohne HTTPS gibt es
 * `navigator.clipboard` nicht, und das ist bei einer internen Installation der Normalfall:
 * dann wirft schon der Zugriff, und die Meldung sagt, was bleibt (`failed`, sonst von Hand markieren).
 */
export function useCopy(): (text: string, failed?: string) => Promise<void> {
  const { t } = useT();
  const { notify } = useToast();
  return useCallback(
    async (text, failed) => {
      try {
        await navigator.clipboard.writeText(text);
        notify({ variant: 'success', message: t('Kopiert') });
      } catch {
        notify({ variant: 'error', message: failed ?? t('Kopieren nicht möglich. Bitte von Hand markieren.') });
      }
    },
    [notify, t]
  );
}
