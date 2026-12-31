'use client';

import Select from '@/components/Select';
import type { SelectOption } from '@/ui/tool/Select';
import { ProviderLogo } from './ProviderName';
import { DNS_PROVIDER_INFOS } from '@/lib/dns/provider-info';
import type { DnsProviderId } from '@/lib/dns/zones';
import { useT } from '@/lib/i18n/react';

/**
 * Die Wahl des DNS-Anbieters, mit Suche und Zeichen: im Assistenten, unter „DNS“ und bei den
 * Zugangsdaten für Zertifikate. Ein Dutzend Karten nebeneinander wäre eine Wand.
 */
export default function ProviderPicker<Extra extends string = never>({
  id,
  value,
  onChange,
  own,
  hidden = [],
  extra = [],
  disabled = false,
}: {
  id: string;
  value: DnsProviderId | NoInfer<Extra> | null;
  onChange: (next: DnsProviderId | NoInfer<Extra>) => void;
  /** Ob auch Nameserver zur Wahl stehen, die man selbst betreibt. */
  own: boolean;
  /** Anbieter, für die es hier nichts mehr zu tun gibt. */
  hidden?: readonly DnsProviderId[];
  /** Was außer einem Anbieter zur Wahl steht, am Ende. */
  extra?: readonly SelectOption<Extra>[];
  disabled?: boolean;
}) {
  const { t } = useT();
  const options: SelectOption<DnsProviderId | Extra>[] = [
    ...DNS_PROVIDER_INFOS.filter((info) => (own || !info.own) && !hidden.includes(info.id)).map((info) => ({
      value: info.id,
      label: info.label,
      icon: <ProviderLogo provider={info.id} size={20} />,
      ...(info.own ? { hint: t('Eigener Nameserver') } : {}),
    })),
    ...extra,
  ];
  return (
    <Select
      id={id}
      value={value}
      onChange={onChange}
      options={options}
      searchable
      searchPlaceholder={t('Anbieter suchen')}
      placeholder={t('Anbieter wählen')}
      disabled={disabled}
    />
  );
}
