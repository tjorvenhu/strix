'use client';

import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/**
 * Der Abschluss von Einrichtung und Umzug der Adresse: wo Strix jetzt steht, darunter der
 * Knopf dorthin und was dazu noch zu wissen ist.
 */
export function DoneAddress({ url, children }: { url: string; children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="strix-done">
      <div className="strix-done-address">
        <ShieldCheck size={24} strokeWidth={1.5} />
        <div>
          <small>{t('Neue Adresse')}</small>
          <strong>{url}</strong>
        </div>
      </div>
      {children}
    </div>
  );
}
