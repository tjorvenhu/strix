'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/components/AppShell';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import Skeleton from '@/components/Skeleton';
import { ChartCard } from '@/ui/charts/ChartCard';
import { TimeSeriesChart } from '@/ui/charts/TimeSeriesChart';
import { formatCountShort, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const RANGES = [
  { hours: 1, label: msgid('1 Std.') },
  { hours: 6, label: msgid('6 Std.') },
  { hours: 24, label: msgid('24 Std.') },
] as const;

const POLL_MS = 60_000;
const HEIGHT = 248;

interface SeriesRow {
  at: string;
  http2xx?: number | null;
  http3xx?: number | null;
  http4xx?: number | null;
  http5xx?: number | null;
}

/**
 * Anfragen nach Statusklasse, gestapelt: die Höhe ist das Aufkommen, die Farbe
 * sagt, wie es ausging. Fehler liegen oben. Einzelheiten stehen unter „Statistik".
 */
export default function TrafficChart() {
  const { apiFetch } = useApp();
  const { t, locale } = useT();
  const [hours, setHours] = useState<number>(1);
  const [rows, setRows] = useState<SeriesRow[] | null>(null);

  // Nach einem Wechsel des Zeitraums zählt nur die Antwort auf die letzte Anfrage.
  const requestId = useRef(0);
  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const res = await apiFetch(`/api/haproxy/stats?hours=${hours}`);
      const body = await res.json();
      if (id !== requestId.current) return;
      if (!res.ok || !body.success) throw new Error(body.error);
      setRows(body.data.series as SeriesRow[]);
    } catch {
      // Die letzten Werte bleiben stehen. Ohne welche sagt das leere Diagramm, dass nichts da ist.
      if (id === requestId.current) setRows((current) => current ?? []);
    }
  }, [apiFetch, hours]);

  useMountedLoad(load);
  usePolling(load, POLL_MS);

  const data = useMemo(() => (rows ?? []).map(({ at, ...rest }) => ({ t: Date.parse(at), ...rest })), [rows]);
  const series = useMemo(
    () => [
      { key: 'http2xx', name: t('2xx erfolgreich'), color: 'var(--viz-2xx)' },
      { key: 'http3xx', name: t('3xx weitergeleitet'), color: 'var(--viz-3xx)' },
      { key: 'http4xx', name: t('4xx Anfragefehler'), color: 'var(--viz-4xx)' },
      { key: 'http5xx', name: t('5xx Serverfehler'), color: 'var(--viz-5xx)' },
    ],
    [t]
  );
  const format = useCallback((value: number) => formatCountShort(locale, value), [locale]);

  return (
    <ChartCard
      title={t('Verkehr')}
      subtitle={t('Anfragen nach Statusklasse')}
      action={
        <div className="strix-form-actions">
          <Link className="btn btn-ghost btn-sm" href="/reverse-proxy/statistiken">
            {t('Zur Statistik')}
          </Link>
          <div className="segmented" role="group" aria-label={t('Zeitraum')}>
            {RANGES.map((range) => (
              <button
                key={range.hours}
                type="button"
                className={range.hours === hours ? 'active' : ''}
                aria-pressed={range.hours === hours}
                onClick={() => setHours(range.hours)}
              >
                {t(range.label)}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {rows === null ? (
        <Skeleton height={HEIGHT} />
      ) : (
        <TimeSeriesChart
          data={data}
          series={series}
          rangeMs={hours * 3_600_000}
          variant="area"
          stacked
          integers
          format={format}
          yWidth={44}
          height={HEIGHT}
        />
      )}
    </ChartCard>
  );
}
