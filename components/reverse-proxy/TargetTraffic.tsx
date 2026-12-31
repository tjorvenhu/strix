'use client';

import Link from '@/ui/tool/Link';
import type { ReactNode } from 'react';
import { errorTone } from '@/lib/haproxy/stats-live';
import { formatBytes, formatCount, formatMs, formatShare, MISSING } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { Sparkline } from '@/ui/charts/Sparkline';
import type { TargetRow } from './targetList';

const HOUR_MS = 3_600_000;

function statsHref(id: string): string {
  return `/reverse-proxy/statistiken?dienst=${encodeURIComponent(id)}`;
}

/** Die Zahlen eines Ziels, in Worten. Ein Port kennt keine Statuscodes, dort zählt die Menge. */
function useFigures(row: TargetRow): { count: string; outcome: ReactNode; response: string | null } | null {
  const { t, plural, locale } = useT();
  const { traffic } = row;
  if (!traffic || traffic.requests === null) return null;
  const tone = errorTone(traffic.errorShare);
  return {
    count: plural(
      traffic.requests,
      row.stream
        ? { one: '{count} Verbindung', other: '{count} Verbindungen' }
        : { one: '{count} Anfrage', other: '{count} Anfragen' },
      { count: formatCount(locale, traffic.requests) }
    ),
    outcome: row.stream ? (
      traffic.bytesKb === null ? null : t('{size} übertragen', { size: formatBytes(locale, traffic.bytesKb * 1024) })
    ) : traffic.errorShare === null ? null : (
      <span className={tone ? `is-${tone}` : undefined}>{t('{share} Fehler', { share: formatShare(locale, traffic.errorShare, 1) })}</span>
    ),
    // Eine Weiterleitung beantwortet HAProxy selbst, da misst niemand.
    response: row.service && !row.service.redirect && traffic.responseMs !== null ? formatMs(locale, traffic.responseMs) : null,
  };
}

/** Verlauf, Anfragen und Fehler der letzten 24 Stunden. Ein Klick öffnet die Statistik dieses Ziels. */
export function TrafficCell({ row, since }: { row: TargetRow; since: string | null }) {
  const { t } = useT();
  const figures = useFigures(row);
  if (!figures || !since || !row.traffic) return <span className="strix-muted">{MISSING}</span>;
  const from = Date.parse(since);
  const tone = errorTone(row.traffic.errorShare);
  return (
    <Link className="target-traffic" href={statsHref(row.id)} data-tooltip={t('Statistik öffnen')}>
      <span className="target-traffic__line">
        <Sparkline
          points={row.traffic.hours.map((value, hour) => ({ t: from + (hour + 0.5) * HOUR_MS, value }))}
          from={from}
          to={from + row.traffic.hours.length * HOUR_MS}
          height={28}
          tone={tone ?? 'accent'}
        />
      </span>
      <span className="target-traffic__figures">
        <span>{figures.count}</span>
        <small>{figures.outcome}</small>
      </span>
    </Link>
  );
}

export function ResponseCell({ row }: { row: TargetRow }) {
  const figures = useFigures(row);
  return figures?.response ? <span className="target-response">{figures.response}</span> : <span className="strix-muted">{MISSING}</span>;
}

/** Dieselben Zahlen in einer Zeile, am Fuß der Karte. */
export function TrafficLine({ row }: { row: TargetRow }) {
  const { t } = useT();
  const figures = useFigures(row);
  if (!figures) return null;
  return (
    <Link className="target-card__traffic" href={statsHref(row.id)} data-tooltip={t('Statistik öffnen')}>
      <span>{t('24 Std.')}</span>
      <span>{figures.count}</span>
      {figures.outcome}
      {figures.response && <span>{figures.response}</span>}
    </Link>
  );
}
