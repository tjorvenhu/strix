'use client';

import type { ReactNode } from 'react';
import { CircleCheck, Network, ShieldCheck, Unplug } from 'lucide-react';
import { formatNumber } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { Roll } from '@/ui/primitives/Roll';
import type { StateFilter, TargetCounts } from './targetList';

/**
 * Die vier Kennzahlen über der Liste. Jede ist zugleich der Filter für das, was sie zählt: ein Klick
 * zeigt genau diese Ziele, ein zweiter wieder alle.
 */
export default function TargetSummary({
  counts,
  value,
  onChange,
}: {
  counts: TargetCounts;
  value: StateFilter;
  onChange: (next: StateFilter) => void;
}) {
  const { t, locale } = useT();
  // Ohne Filter ist keine hervorgehoben: ein Rahmen heißt, dass etwas ausgeblendet ist.
  const cards: { key: StateFilter; label: string; icon: ReactNode; value: number | null; sub?: string; tone?: string }[] = [
    { key: 'all', label: t('Ziele'), icon: <Network size={16} />, value: counts.all },
    {
      key: 'up',
      label: t('Erreichbar'),
      icon: <CircleCheck size={16} />,
      // Prüft HAProxy keins, ist „0 erreichbar“ eine Behauptung.
      value: counts.checked === 0 && counts.all > 0 ? null : counts.up,
      sub: counts.checked > 0 ? t('von {count} geprüften', { count: formatNumber(locale, counts.checked) }) : undefined,
      tone: counts.checked > 0 && counts.trouble === 0 ? 'ok' : undefined,
    },
    {
      key: 'trouble',
      label: t('Gestört'),
      icon: <Unplug size={16} />,
      value: counts.trouble,
      tone: counts.down > 0 ? 'danger' : counts.trouble > 0 ? 'warning' : undefined,
    },
    { key: 'protected', label: t('Geschützt'), icon: <ShieldCheck size={16} />, value: counts.protected },
  ];
  return (
    <div className="kpi-grid target-summary sys-block" role="group" aria-label={t('Ziele filtern')}>
      {cards.map((card) => {
        const active = value === card.key;
        return (
          <button
            key={card.key}
            type="button"
            className={`kpi${card.tone ? ` is-${card.tone}` : ''}${active && card.key !== 'all' ? ' is-active' : ''}`}
            aria-pressed={active}
            onClick={() => onChange(active ? 'all' : card.key)}
          >
            <span className="kpi-icon">{card.icon}</span>
            <span className="kpi-body">
              <span className="kpi-value">
                {card.value === null ? <small>{t('Unbekannt')}</small> : <Roll value={formatNumber(locale, card.value)} />}
                {card.sub && <small> {card.sub}</small>}
              </span>
              <span className="kpi-label">{card.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
