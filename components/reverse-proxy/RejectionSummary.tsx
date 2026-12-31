'use client';

import { useMemo } from 'react';
import { REJECTION_LABELS, type RejectionKind } from '@/lib/haproxy/rejections';
import type { RejectionsView } from '@/lib/haproxy/rejections-read';
import { formatCount, formatCountShort, formatTime, type Locale } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { BarList } from '@/ui/charts/BarList';
import { TimeSeriesChart } from '@/ui/charts/TimeSeriesChart';
import { Roll } from '@/ui/primitives/Roll';

const TOP_REASONS = 4;

/** Der Zeitraum in Worten: 24 Stunden, oder ab wann das Log reicht. */
export function rejectionPeriod(data: Pick<RejectionsView, 'complete' | 'since'>, t: ReturnType<typeof useT>['t'], locale: Locale): string {
  return data.complete ? t('Letzte 24 Stunden') : t('Seit {time}', { time: formatTime(locale, data.since) });
}

/**
 * Wie viele abgewiesen wurden, wann und warum. Steht in der Übersicht und über der Liste
 * unter „Schutzregeln". Ein Klick auf einen Grund gehört der Seite drumherum.
 */
export default function RejectionSummary({
  data,
  onReason,
}: {
  data: RejectionsView;
  /** Fehlt es, sind die Gründe keine Knöpfe. */
  onReason?: (kind: RejectionKind) => void;
}) {
  const { t, locale } = useT();
  const series = useMemo(() => [{ key: 'count', name: t('Abgewiesen') }], [t]);
  const points = useMemo(() => data.hours.map(({ at, count }) => ({ t: Date.parse(at), count })), [data.hours]);
  const total = formatCount(locale, data.total);
  const hour = (at: number) => formatTime(locale, new Date(at).toISOString());

  const figures = [
    { label: t('Anfragen'), value: data.truncated ? t('über {count}', { count: total }) : total },
    { label: t('Adressen'), value: formatCount(locale, data.addresses) },
    ...(data.banned === null ? [] : [{ label: t('Gerade gesperrt'), value: formatCount(locale, data.banned) }]),
  ];

  return (
    <div className="defense">
      <dl className="defense__figures">
        {figures.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Roll value={value} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="defense__body">
        <TimeSeriesChart
          data={points}
          series={series}
          variant="bars"
          // Stunden als gleich breite Schritte: auf der Zeitachse ragte der erste Balken über den Rand.
          xType="category"
          xFormat={hour}
          tooltipTitle={(row) => t('{from} bis {to}', { from: hour(row.t), to: hour(row.t + 3_600_000) })}
          height={196}
          integers
          yWidth={44}
          format={(value) => formatCountShort(locale, value)}
        />
        <BarList
          items={data.reasons.slice(0, TOP_REASONS).map(({ kind, count }) => ({
            key: kind,
            label: t(REJECTION_LABELS[kind]),
            value: count,
          }))}
          total={data.total}
          share
          onSelect={onReason && ((kind) => onReason(kind as RejectionKind))}
        />
      </div>
    </div>
  );
}
