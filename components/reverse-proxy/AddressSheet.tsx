'use client';

import type { ReactNode } from 'react';
import CountryFlag from '@/components/CountryFlag';
import TrafficSheet, { type TrafficOpening } from '@/components/reverse-proxy/TrafficSheet';
import { useTargetNames } from '@/components/reverse-proxy/useTargetNames';
import { countryName } from '@/lib/country-flags';
import { useT } from '@/lib/i18n/react';

/** Alles über eine Adresse, von überall aus: was sie aufrief, warum sie abgewiesen wurde, sperren. */
export default function AddressSheet({ ip, onClose }: { ip: string; onClose: () => void }) {
  const nameOf = useTargetNames();
  const opening: TrafficOpening = { tab: 'ip', pin: { dim: 'ip', value: ip }, pinTab: 'requests' };
  return <TrafficSheet nameOf={nameOf} scope="" opening={opening} onClose={onClose} />;
}

/** Eine Adresse, die ihr Fenster öffnet. */
export function AddressButton({
  ip,
  country,
  onOpen,
  children,
}: {
  ip: string;
  country?: string | null;
  onOpen: (ip: string) => void;
  children?: ReactNode;
}) {
  const { t, locale } = useT();
  return (
    <button type="button" className="address-link" onClick={() => onOpen(ip)} aria-label={t('Einzelheiten zu {name}', { name: ip })}>
      {country && <CountryFlag code={country} title={countryName(country, locale)} />}
      <span className="mono">{children ?? ip}</span>
    </button>
  );
}
