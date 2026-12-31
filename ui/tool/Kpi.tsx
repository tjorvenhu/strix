'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { formatNumber } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { Roll } from '../primitives/Roll';

export type KpiTone = 'ok' | 'warning' | 'danger';

interface KpiFigures {
  icon: ReactNode;
  label: string;
  /** Eine Anzahl oder ein fertiger Text. `null` heißt unbekannt und steht auch so da. */
  value: string | number | null;
  /** Einheit, klein direkt hinter der Zahl. */
  unit?: string;
  /** Klein dahinter, wovon die Zahl ein Teil ist: „von 8 geprüften“. */
  sub?: string;
}

/** Der Inhalt einer Kachel. Für sich nur, wo die Kachel noch mehr trägt (`LiveTraffic`). */
export function KpiFigures({ icon, label, value, unit, sub }: KpiFigures) {
  const { t, locale } = useT();
  return (
    <>
      <span className="kpi-icon">{icon}</span>
      <span className="kpi-body">
        <span className="kpi-value">
          {value === null ? <small>{t('Unbekannt')}</small> : <Roll value={typeof value === 'number' ? formatNumber(locale, value) : value} />}
          {value !== null && unit && <small>{unit}</small>}
          {value !== null && sub && (
            <>
              {' '}
              <small className="kpi-sub">{sub}</small>
            </>
          )}
        </span>
        <span className="kpi-label">{label}</span>
      </span>
    </>
  );
}

/**
 * Eine Kennzahl. Mit `href` ist die Kachel ein Link, mit `onClick` ein Knopf, sonst nur Auskunft.
 * `pressed` macht den Knopf zum Filter, `active` zeigt, dass er gerade etwas ausblendet.
 */
export default function Kpi({
  href,
  onClick,
  tone,
  active = false,
  pressed,
  ...figures
}: KpiFigures & {
  href?: string;
  onClick?: () => void;
  tone?: KpiTone;
  active?: boolean;
  pressed?: boolean;
}) {
  const className = `kpi${tone && figures.value !== null ? ` is-${tone}` : ''}${active ? ' is-active' : ''}`;
  const body = <KpiFigures {...figures} />;
  if (href) return <Link href={href} className={className}>{body}</Link>;
  if (!onClick) return <div className={className}>{body}</div>;
  return (
    <button type="button" className={className} aria-pressed={pressed} onClick={onClick}>
      {body}
    </button>
  );
}
