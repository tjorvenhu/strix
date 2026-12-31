'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import Link from '@/ui/tool/Link';
import { useApp } from '@/components/AppShell';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import Skeleton from '@/components/Skeleton';
import TrafficSheet, { openingAt, type TrafficOpening } from '@/components/reverse-proxy/TrafficSheet';
import { useTargetNames } from '@/components/reverse-proxy/useTargetNames';
import MetricChart, { ChartCard } from '@/components/systems/MetricChart';
import Segmented from '@/ui/tool/Segmented';
import { STATS_FORMATS, STATUS_SERIES } from '@/app/(app)/reverse-proxy/statistiken/format';
import type { ChartPoint } from '@/lib/systems/series';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const RANGES = [
  { hours: 1, label: msgid('1 Std.') },
  { hours: 6, label: msgid('6 Std.') },
  { hours: 24, label: msgid('24 Std.') },
] as const;

const POLL_MS = 60_000;
const HEIGHT = 248;

type SeriesRow = { at: string } & Record<string, number | null>;

const OPENING_HOURS = 1;

/**
 * Anfragen nach Statusklasse, dasselbe Diagramm wie unter „Statistik". Nicht gestapelt:
 * im Stapel liegt die Linie einer Klasse ohne Anfragen auf der Summe der anderen, und
 * null Serverfehler sehen so hoch aus wie die erfolgreichen Anfragen.
 */
export default function TrafficChart() {
  const { apiFetch } = useApp();
  const { t, locale } = useT();
  const [hours, setHours] = useState<number>(OPENING_HOURS);
  const [rows, setRows] = useState<SeriesRow[] | null>(() => lastKept('dashboard-traffic') ?? null);
  // Nur der Zeitraum, mit dem die Übersicht aufgeht.
  useKeep('dashboard-traffic', hours === OPENING_HOURS ? rows : null);
  /** Wie breit ein Punkt der Zeitreihe ist. */
  const [bucketMinutes, setBucketMinutes] = useState(1);
  const [opening, setOpening] = useState<TrafficOpening | null>(null);
  const inspect = useCallback((at: number, key: string) => setOpening(openingAt(at, bucketMinutes, key)), [bucketMinutes]);
  const nameOf = useTargetNames();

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
      setBucketMinutes(body.data.bucketMinutes as number);
    } catch {
      // Die letzten Werte bleiben stehen. Ohne welche sagt das leere Diagramm, dass nichts da ist.
      if (id === requestId.current) setRows((current) => current ?? []);
    }
  }, [apiFetch, hours]);

  useMountedLoad(load);
  usePolling(load, POLL_MS);

  const data = useMemo<ChartPoint[]>(() => (rows ?? []).map(({ at, ...rest }) => ({ t: Date.parse(at), ...rest })), [rows]);

  return (
    <ChartCard
      title={t('Verkehr')}
      subtitle={t('Anfragen nach Statusklasse')}
      action={
        <div className="strix-form-actions">
          <Link className="btn btn-ghost btn-sm" href="/reverse-proxy/statistiken">
            {t('Zur Statistik')}
          </Link>
          <Segmented
            label={t('Zeitraum')}
            value={hours}
            options={RANGES.map((range) => ({ value: range.hours as number, label: t(range.label) }))}
            onChange={setHours}
          />
        </div>
      }
    >
      {rows === null ? (
        <Skeleton height={HEIGHT} />
      ) : (
        <MetricChart
          data={data}
          series={STATUS_SERIES[locale]}
          format={STATS_FORMATS[locale].countShort}
          rangeMs={hours * 3_600_000}
          integers
          area
          height={HEIGHT}
          grow
          onInspect={inspect}
        />
      )}
      {opening && <TrafficSheet nameOf={nameOf} scope="" opening={opening} onClose={() => setOpening(null)} />}
    </ChartCard>
  );
}
