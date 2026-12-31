'use client';

import type { ReactNode } from 'react';
import CountryFlag from '@/components/CountryFlag';
import { openDetail } from '@/components/details';
import { useAllowed } from '@/components/useAllowed';
import { countryName } from '@/lib/country-flags';
import { useT } from '@/lib/i18n/react';

/** Eine Adresse, die überall dasselbe Fenster öffnet: was sie aufrief, woher sie kommt, sperren. */
export function AddressButton({
  ip,
  country,
  onOpen,
  children,
}: {
  ip: string;
  country?: string | null;
  /** Statt des gemeinsamen Fensters, wo die Seite schon eines hat. */
  onOpen?: (ip: string) => void;
  children?: ReactNode;
}) {
  const { t, locale } = useT();
  const allowed = useAllowed()('GET /api/haproxy/traffic/detail');
  const content = (
    <>
      {country && <CountryFlag code={country} title={countryName(country, locale)} />}
      <span className="mono">{children ?? ip}</span>
    </>
  );
  // `unknown` steht im Protokoll, wo es keine Verbindung gab.
  if (!allowed || !/[.:]/.test(ip)) return <span className="address-plain">{content}</span>;
  return (
    <button type="button" className="address-link" onClick={() => (onOpen ? onOpen(ip) : openDetail({ kind: 'address', value: ip }))} aria-label={t('Einzelheiten zu {name}', { name: ip })}>
      {content}
    </button>
  );
}

/** Ein Konto nach seiner E-Mail. Was keine ist (ein API-Key, der Zeitplan), steht als Text da. */
export function AccountButton({ email, children }: { email: string; children?: ReactNode }) {
  const { t } = useT();
  const allowed = useAllowed()('GET /api/users');
  if (!allowed || !email.includes('@')) return <>{children ?? email}</>;
  return (
    <button type="button" className="address-link" onClick={() => openDetail({ kind: 'account', value: email })} aria-label={t('Einzelheiten zu {name}', { name: email })}>
      {children ?? email}
    </button>
  );
}
