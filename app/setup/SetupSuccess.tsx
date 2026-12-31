'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { AuthCard } from '@/ui/auth/AuthCard';
import { useT } from '@/lib/i18n/react';
import type { SetupView } from '@/lib/setup';
import { DoneAddress } from './DoneAddress';

/** Das Ende der Einrichtung: dieselbe Karte wie jeder Schritt, mit der neuen Adresse. */
export function SetupSuccess({ setup, progress }: { setup: SetupView; progress: ReactNode }) {
  const { t } = useT();
  const domain = setup.domain ?? '';
  const url = `https://${domain}`;

  return (
    <AuthCard standalone className="strix-setup" title={t('Alles eingerichtet')} subtitle={t('Unter der neuen Adresse melden Sie sich einmal neu an.')}>
      {progress}
      <DoneAddress url={url}>
        <a className="auth-submit" href={url}>
          {t('Zur Anmeldung')}
          <ArrowRight size={16} />
        </a>
        {setup.login === 'set' && (
          <p className="auth-hint">
            <a href={`${url}/users?bereich=anbieter`}>{t('Danach die Anmeldung über den Anbieter ausprobieren')}</a>
          </p>
        )}
        {setup.exposure === 'internal' && (
          <p className="auth-hint">
            {t('Öffnet sie sich nicht, fehlt {domain} im DNS-Server Ihres Netzes.', { domain })}
          </p>
        )}
        <p className="auth-footer">
          <Link href="/dashboard">{t('Weiter mit der bisherigen Adresse')}</Link>
        </p>
      </DoneAddress>
    </AuthCard>
  );
}
