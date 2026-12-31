'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Lock } from 'lucide-react';
import { pageNeeds } from '@/components/Sidebar';
import { useAllowed } from '@/components/useAllowed';
import { useT } from '@/lib/i18n/react';

/** Eine Seite, die das Konto nicht lesen darf, kommt gar nicht erst: über ein Lesezeichen gäbe es sonst nur Fehler. */
export default function PageGate({ children }: { children: ReactNode }) {
  const allowed = useAllowed();
  const { t } = useT();
  const needs = pageNeeds(usePathname());
  if (!needs || allowed(needs)) return children;
  return (
    <div className="card">
      <div className="empty-state">
        <Lock size={40} />
        <h1>{t('Diese Seite ist für Ihr Konto nicht freigegeben')}</h1>
        <p>{t('Was ein Konto darf, legt jemand mit „Alles“ unter „Benutzer“ fest.')}</p>
      </div>
    </div>
  );
}
