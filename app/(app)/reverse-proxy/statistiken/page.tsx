'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import RefreshButton from '@/components/RefreshButton';
import ErrorNote from '@/components/ErrorNote';
import PageHeading from '@/components/PageHeading';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  BarChart3, Loader2, RefreshCw, Activity, AlertTriangle,
  ArrowDownUp, ArrowRight, Timer, Users, ShieldBan, FileText,
} from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { usePolling } from '@/components/usePolling';
import { errorText } from '@/components/errorText';
import { SkeletonChart, SkeletonKpis, SkeletonRows } from '@/components/Skeleton';
import Select from '@/components/Select';
import { BarList, type BarListItem } from '@/ui/charts/BarList';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Kpi from '@/ui/tool/Kpi';
import CountryFlag from '@/components/CountryFlag';
import { countryName } from '@/lib/country-flags';
import MetricChart, { ChartCard } from '@/components/systems/MetricChart';
import { seriesColor } from '@/lib/systems/series';
import ConnectionsSheet from '@/components/reverse-proxy/ConnectionsSheet';
import LiveTraffic, { type LiveMetric } from '@/components/reverse-proxy/LiveTraffic';
import TrafficSheet, { openingAt, type TrafficOpening } from '@/components/reverse-proxy/TrafficSheet';
import { useTargetInfo } from '@/components/reverse-proxy/useTargetNames';
import type { StatsOverview } from '@/lib/haproxy/stats-overview';
import type { TrafficOverview } from '@/lib/haproxy/traffic';
import { timeFilter } from '@/lib/haproxy/access-log';
import { statusColor, statusName, type Dimension } from '@/lib/haproxy/traffic-detail';
import type { ChartPoint } from '@/lib/systems/series';
import { MISSING, formatBytes, formatCount, formatDateTime, formatShare, formatTime, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { STATS_FORMATS, STATUS_SERIES, seriesPerLocale } from './format';

/**
 * Die Auswertung des Reverse-Proxys.
 *
 * ── Zwei Quellen, zwei Geschwindigkeiten ──
 *
 * Die Seite zeigt zwei Dinge, die aus verschiedenen Richtungen kommen, und das
 * ist der Grund für ihren Aufbau:
 *
 *  - **Wie viel** lief, über die Zeit. Das kommt aus `haproxy_metrics`, also aus
 *    der Datenbank, und ist billig: ein Ladevorgang ist eine Abfrage. Oben
 *    stehen die Live-Kennzahlen (`LiveTraffic`, dieselben wie auf der
 *    Übersicht), die alle fünfzehn Sekunden fragen. Sie melden, wenn der
 *    Sammler eine neue Runde geschrieben hat, und erst dann lädt die Seite die
 *    Zeitreihe nach: der neue Punkt steht da, ohne dass ein Zeitraum von vierzehn
 *    Tagen alle fünfzehn Sekunden neu gelesen wird.
 *  - **Wer** zugegriffen hat: Adressen, Länder, Pfade. Das steht nur im
 *    Access-Log auf der Maschine, und ein Lauf liest dort bis zu 200 000 Zeilen.
 *    Beim Öffnen steht deshalb die letzte Auswertung da, die der Server noch hat,
 *    und eine neue kommt leise hinterher. Danach ein eigener, langsamer Takt
 *    (`TRAFFIC_POLL_MS`), und nie zwei Läufe gleichzeitig.
 *
 * Deshalb zwei Routen und zwei Ladezustände, sichtbar getrennt: der untere
 * Block trägt seinen eigenen Knopf und seinen eigenen Zeitstempel.
 *
 * Nachladen ist immer leise: kein Platzhalter, kein Spinner. Den gibt es nur
 * beim ersten Laden und beim Wechsel des Dienstes. Ein anderer Zeitraum tauscht
 * die Zahlen aus, ohne die Seite zu leeren.
 *
 * ── Warum der Zeitraum nur für die obere Hälfte gilt ──
 *
 * Weil die untere keinen hat. Das Access-Log wird über `tail` gelesen, also
 * über eine Zeilenzahl und nicht über ein Datum (Begründung in
 * `lib/haproxy/access-log.ts`). Welchen Zeitraum die gelesenen Zeilen abdecken,
 * steht deshalb IN der Auswertung und wird angezeigt, statt dass der Wähler
 * oben eine Deckung behauptet, die er nicht hat.
 *
 * ── Jede Zeile führt weiter ──
 *
 * Eine Adresse, ein Land, ein Status, eine Methode, ein Pfad: ein Klick öffnet die
 * Einzelheiten in einem Fenster vom Rand (`TrafficSheet`), „Alle anzeigen“ die ganze
 * Liste. Die Seite dahinter bleibt stehen, wie sie ist.
 */

/* ══════════════════════════════════════════════════════════════════════
 * Konstanten — stabil, weil MetricChart memoisiert ist
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * Wie oft das Access-Log neu ausgewertet wird, solange die Seite offen ist.
 *
 * Ein Lauf liest bis zu 200 000 Zeilen (`/api/haproxy/traffic`), das ist
 * Arbeit für die Maschine und keine Abfrage. Zwei Minuten, weil sich Länder,
 * Adressen und Pfade in kürzerer Zeit kaum verschieben und das Diagramm
 * darüber in Stunden rechnet. Ein verdeckter Tab fragt nicht (`usePolling`).
 */
const TRAFFIC_POLL_MS = 120_000;
/** Eine Auswertung, die beim Öffnen älter ist, wird gleich erneuert. */
const TRAFFIC_FRESH_MS = 30_000;

const METRICS: readonly LiveMetric[] = ['anfragen', 'menge', 'antwortzeit', 'verbindungen', 'fehler'];
const isMetric = (value: string): value is LiveMetric => (METRICS as readonly string[]).includes(value);

const RANGES = [
  { value: '6', label: msgid('Letzte 6 Stunden') },
  { value: '24', label: msgid('Letzte 24 Stunden') },
  { value: '72', label: msgid('Letzte 3 Tage') },
  { value: '168', label: msgid('Letzte 7 Tage') },
  { value: '336', label: msgid('Letzte 14 Tage') },
];

const TRAFFIC_SERIES = seriesPerLocale([
  { key: 'bytesOutKb', name: msgid('Ausgehend'), color: seriesColor(0) },
  { key: 'bytesInKb', name: msgid('Eingehend'), color: seriesColor(4) },
]);

const TIMING_SERIES = seriesPerLocale([
  { key: 'responseMs', name: msgid('Antwort des Ziels'), color: seriesColor(0) },
  { key: 'totalMs', name: msgid('Gesamt'), color: seriesColor(1) },
  { key: 'queueMs', name: msgid('Warteschlange'), color: seriesColor(3) },
]);

/** Eine einzelne Reihe fängt bei der ersten Farbe an, wie jede andere
 *  Einzelreihe im Werkzeug. */
const SESSION_SERIES = seriesPerLocale([
  { key: 'sessionsCurrent', name: msgid('Offene Verbindungen'), color: seriesColor(0) },
]);

const PROBLEM_SERIES = seriesPerLocale([
  { key: 'errors', name: msgid('Fehler'), color: seriesColor(3) },
  { key: 'denied', name: msgid('Abgewiesen'), color: seriesColor(2) },
  { key: 'retries', name: msgid('Wiederholt'), color: seriesColor(5) },
]);

const REQUEST_SERIES = seriesPerLocale([
  { key: 'count', name: msgid('Anfragen'), color: seriesColor(0) },
]);

/* ══════════════════════════════════════════════════════════════════════
 * Die Seite
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * `useSearchParams` verlangt eine Suspense-Grenze, sonst scheitert der Build an
 * dieser Seite. Dieselbe Hülle wie auf der Seite „Ziele“.
 */
/** Womit die Seite aufgeht. */
const OPENING_HOURS = '24';

export default function ReverseProxyStatsPage() {
  return (
    <Suspense fallback={<SkeletonRows />}>
      <StatsView />
    </Suspense>
  );
}

function StatsView() {
  const { apiFetch } = useApp();
  const seesShield = useAllowed()('GET /api/haproxy/shield');
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, plural, locale } = useT();
  const fmt = STATS_FORMATS[locale];

  const [hours, setHours] = useState(OPENING_HOURS);
  /**
   * Leer heißt: die Übersicht über alle Frontends. Gesetzt heißt: ein Dienst.
   *
   * Der Startwert kommt aus `?dienst=` — derselbe Parameter, mit dem auch die
   * Zertifikatsseite auf einen Eintrag zeigt. Er steht im Startwert und nicht
   * in einem Effekt: ein Effekt liefe erst nach dem ersten Ladevorgang, und der
   * hätte dann die Übersicht geholt, die niemand sehen wollte.
   */
  const wantedScope = searchParams.get('dienst') ?? '';
  const [scope, setScope] = useState(wantedScope);
  // Ein Link auf dieselbe Seite baut sie nicht neu auf: der Zustand folgt der Adresse, wie in `useArea`.
  const [seenScope, setSeenScope] = useState(wantedScope);
  if (wantedScope !== seenScope) {
    setSeenScope(wantedScope);
    setScope(wantedScope);
  }

  /**
   * Den Dienst wechseln — und die Adresse mitnehmen.
   *
   * Damit ist die Ansicht verlinkbar (der Knopf auf der Zielkarte zeigt genau
   * hierher) und der Zurück-Knopf des Browsers tut das Erwartbare. `replace`
   * und nicht `push`: wer durch fünf Dienste klickt, will danach mit einem
   * Schritt aus der Seite heraus und nicht durch fünf Zustände zurück.
   */
  const selectScope = useCallback(
    (next: string) => {
      setScope(next);
      router.replace(next ? `?dienst=${encodeURIComponent(next)}` : '/reverse-proxy/statistiken', {
        scroll: false,
      });
    },
    [router]
  );

  const { nameOf, onReserve, reload: reloadTargets } = useTargetInfo();
  /** Welche Ziele der Hinweis nennt: das gewählte, sonst alle. */
  const reserves = scope ? onReserve.filter((id) => id === scope) : onReserve;
  /** Mit dem Dienst, zu dem sie gehört: unter einem anderen Titel stünden die Zahlen falsch. */
  const [loaded, setLoaded] = useState<{ scope: string; stats: StatsOverview } | null>(() => lastKept('stats') ?? null);
  // Nur der Zeitraum, mit dem die Seite aufgeht: ein anderer stünde beim nächsten Öffnen unter der falschen Überschrift.
  useKeep('stats', hours === OPENING_HOURS && loaded?.stats.hours === Number(OPENING_HOURS) ? loaded : null);
  const stats = loaded?.scope === scope ? loaded.stats : null;
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [analysed, setAnalysed] = useState<{ scope: string; traffic: TrafficOverview } | null>(() => lastKept('traffic') ?? null);
  useKeep('traffic', analysed);
  const traffic = analysed?.scope === scope ? analysed.traffic : null;
  const [trafficLoading, setTrafficLoading] = useState(false);
  const [trafficError, setTrafficError] = useState('');

  /** Das Fenster mit den Einzelheiten. `null`: zu. */
  const [opening, setOpening] = useState<TrafficOpening | null>(null);
  const closeSheet = useCallback(() => setOpening(null), []);
  const bucketMinutes = stats?.bucketMinutes ?? 0;
  const inspect = useCallback((at: number, key: string) => setOpening(openingAt(at, bucketMinutes, key)), [bucketMinutes]);
  const inspectHour = useCallback(
    (at: number) => setOpening({ tab: 'backend', within: { dim: 'time', value: timeFilter('log', at, at + 3_600_000) } }),
    []
  );
  /** Das Fenster mit den offenen Verbindungen. Es bleibt gemerkt, während eine Adresse daraus offen ist. */
  const [connections, setConnections] = useState(false);
  /** Das Diagramm, auf das gerade eine Kachel zeigte. */
  const [pointed, setPointed] = useState<LiveMetric | null>(null);

  /**
   * Eine Kachel führt dorthin, wo ihr Wert steht: zum Verlauf, bei den Verbindungen dazu gleich zu
   * denen, die gerade offen sind, bei den Fehlern zu den Statuscodes.
   */
  const openMetric = useCallback((metric: LiveMetric) => {
    const place = metric === 'fehler' ? 'anfragen' : metric;
    setPointed(place);
    document.getElementById(`wert-${place}`)?.scrollIntoView({ block: 'center' });
    if (metric === 'verbindungen') setConnections(true);
    if (metric === 'fehler') setOpening({ tab: 'status' });
  }, []);

  /** `?wert=`: von einer Kachel der Übersicht. Erst wenn die Diagramme stehen, sonst gibt es nichts, wohin. */
  const wanted = searchParams.get('wert');
  const ready = stats !== null;
  useEffect(() => {
    if (!wanted || !ready) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('wert');
    window.history.replaceState(null, '', url);
    if (isMetric(wanted)) openMetric(wanted);
  }, [wanted, ready, openMetric]);

  const chart = (metric: LiveMetric) => ({ id: `wert-${metric}`, className: pointed === metric ? 'is-pointed' : undefined });

  /* ── Die Zeitreihe ── */

  // Dienst, Zeitraum und die Runden des Sammlers können sich überholen. Es
  // zählt die Antwort auf die letzte Anfrage, nicht die, die zuletzt ankommt.
  const statsRequest = useRef(0);

  const loadStats = useCallback(
    async () => {
      const id = ++statsRequest.current;
      try {
        const params = new URLSearchParams({ hours });
        if (scope) params.set('scope', scope);
        const res = await apiFetch(`/api/haproxy/stats?${params}`);
        const data = await res.json();
        if (id !== statsRequest.current) return;
        if (!data.success) throw new Error(data.error);
        setLoaded({ scope, stats: data.data as StatsOverview });
        setError('');
      } catch (err: unknown) {
        if (id === statsRequest.current) setError(errorText(err, t('Die Zeitreihe konnte nicht geladen werden.')));
      }
    },
    [apiFetch, hours, scope, t]
  );

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  // Kein eigener Takt: `LiveTraffic` meldet die neue Runde des Sammlers, und
  // genau dann gibt es einen neuen Punkt.
  const onRound = useCallback(() => {
    void loadStats();
    void reloadTargets();
  }, [loadStats, reloadTargets]);

  /** Eigener Zustand für den Knopf, damit die Liste stehen bleibt statt hinter
   *  einem Platzhalter zu verschwinden — siehe docs/oberflaeche.md. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    const started = Date.now();
    await loadStats();
    // Ohne Mindestdauer blitzt der Spinner bei einer schnellen Antwort nur auf,
    // und das sieht aus wie ein Fehler statt wie ein Ladevorgang.
    const rest = 400 - (Date.now() - started);
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
    setRefreshing(false);
  }, [loadStats]);

  /* ── Das Access-Log ── */

  /** Läuft gerade eine Auswertung? Dann startet der Takt keine zweite. */
  const trafficBusy = useRef(false);
  /** Wie bei der Zeitreihe: nach einem Wechsel des Dienstes gilt nur die Antwort auf die letzte Anfrage. */
  const trafficRequest = useRef(0);

  /** Gibt zurück, wie alt die Auswertung ist, oder `null`, wenn sie nicht mehr gefragt war. */
  const readTraffic = useCallback(
    async (fresh: boolean): Promise<number | null> => {
      const id = ++trafficRequest.current;
      trafficBusy.current = true;
      try {
        const params = new URLSearchParams();
        if (scope) params.set('scope', scope);
        const res = await apiFetch(
          `/api/haproxy/traffic?${params}`,
          fresh ? { headers: { 'Cache-Control': 'no-cache' } } : undefined
        );
        const data = await res.json();
        if (id !== trafficRequest.current) return null;
        if (!data.success) throw new Error(data.error);
        const next = data.data as TrafficOverview;
        setAnalysed({ scope, traffic: next });
        setTrafficError('');
        return Date.now() - Date.parse(next.collectedAt);
      } catch (err: unknown) {
        if (id !== trafficRequest.current) return null;
        throw err;
      } finally {
        // Ein überholter Lauf räumt nicht auf: der neuere läuft noch und tut es selbst.
        if (id === trafficRequest.current) trafficBusy.current = false;
      }
    },
    [apiFetch, scope]
  );

  const refreshTraffic = useCallback(async () => {
    // Leise gescheitert: die letzte Auswertung bleibt stehen, ihr Zeitstempel zeigt, wie alt sie ist.
    if (!trafficBusy.current) await readTraffic(true).catch(() => null);
  }, [readTraffic]);

  const failTraffic = useCallback(
    (err: unknown) => setTrafficError(errorText(err, t('Die Zugriffe konnten nicht ausgewertet werden.'))),
    [t]
  );

  /** Der Knopf: die Zahlen bleiben stehen, bis die neuen da sind. */
  const analyseAgain = useCallback(async () => {
    setTrafficLoading(true);
    await readTraffic(true).catch(failTraffic);
    setTrafficLoading(false);
  }, [readTraffic, failTraffic]);

  // Beim Öffnen und bei jedem Wechsel des Dienstes. NICHT
  // beim Zeitraum: der gilt für die Zeitreihe, das Log liest immer sein Fenster.
  useEffect(() => {
    readTraffic(false).then((age) => {
      if (age !== null && age > TRAFFIC_FRESH_MS) void refreshTraffic();
    }, failTraffic);
  }, [readTraffic, refreshTraffic, failTraffic]);

  usePolling(refreshTraffic, TRAFFIC_POLL_MS);

  /* ── Aus den Antworten Diagramme ── */

  const points = useMemo<ChartPoint[]>(
    () =>
      (stats?.series ?? []).map((row) => {
        const { at, ...rest } = row;
        return { t: Date.parse(at), ...rest };
      }),
    [stats]
  );

  const hourPoints = useMemo<ChartPoint[]>(
    () =>
      (traffic?.hours ?? []).map((entry) => ({
        t: Date.parse(entry.hour),
        count: entry.count,
      })),
    [traffic]
  );

  /** Der Zeitraum der Zahlen, die dastehen. Kurz nach einem Wechsel ist das noch der vorige. */
  const shownHours = stats?.hours ?? Number(hours);
  const rangeMs = shownHours * 3_600_000;
  const totals = stats?.totals ?? {};
  const known = (value: number | null | undefined, format: (value: number) => string) => (typeof value === 'number' ? format(value) : MISSING);
  const requests = totals.requests ?? null;
  const errorRate =
    requests && requests > 0 && totals.http5xx !== null && totals.http5xx !== undefined
      ? totals.http5xx / requests
      : null;
  const successRate =
    requests && requests > 0 && totals.http2xx !== null && totals.http2xx !== undefined
      ? (totals.http2xx + (totals.http3xx ?? 0)) / requests
      : null;

  return (
    <>
      <div className="page-header">
        <div>
          {/* Aus der Auswertung eines Dienstes führt der Rückweg zur Gesamtauswertung. */}
          <PageHeading
            title={scope ? t('Statistik: {scope}', { scope: nameOf(scope) }) : t('Statistik')}
            back={
              scope
                ? { label: t('Alle Dienste'), onClick: () => selectScope('') }
                : { label: t('Ziele'), href: '/reverse-proxy' }
            }
          />
          <p className="page-subtitle">
            {scope
              ? t('Nur dieser Dienst: Zahlen aus HAProxys Statistik, Zugriffe aus dem Log.')
              : t('Was über HAProxy läuft: Anfragen, Antwortzeiten, Menge und wer zugreift.')}
          </p>
        </div>
        {/* Der Zeitraum steht im Seitenkopf und nicht über den Diagrammen: er
            gilt für alles darunter. Siehe docs/oberflaeche.md. */}
        <div className="page-actions">
          {/* Auch in der Auswertung eines Dienstes, dort gibt es die Liste unten nicht. */}
          {(!stats || stats.services.length > 0) && (
            // Breit genug für lange Dienstnamen (dreißig Zeichen und mehr).
            <div style={{ minWidth: 300 }}>
              <Select
                value={scope}
                onChange={selectScope}
                options={[
                  { value: '', label: t('Alle Dienste') },
                  ...(stats?.services.map((service) => service.scope) ?? (scope ? [scope] : [])).map((value) => ({
                    value,
                    label: nameOf(value),
                  })),
                ]}
              />
            </div>
          )}
          <div style={{ minWidth: 180 }}>
            <Select
              value={hours}
              onChange={setHours}
              options={RANGES.map((range) => ({ value: range.value, label: t(range.label) }))}
            />
          </div>
          <RefreshButton busy={refreshing} onClick={refresh} />
        </div>
      </div>


      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      {reserves.length > 0 && (
        <div className="alert alert-warning sys-block">
          <span>
            {t('Läuft auf Reserve: {targets}. Kein gewöhnliches Ziel antwortet, die Zahlen kommen gerade von der Reserve.', {
              targets: reserves.map(nameOf).join(', '),
            })}
          </span>
        </div>
      )}

      {/* Neu eingehängt je Dienst: sonst meldete der Wechsel eine „neue Runde". */}
      <LiveTraffic key={scope} scope={scope || undefined} onOpen={openMetric} onRound={onRound} />

      {!stats ? (
        !error && (
          <>
            <SkeletonKpis count={6} />
            <div className="viz-grid">
              <SkeletonChart />
              <SkeletonChart />
            </div>
          </>
        )
      ) : (
        <>
          {/* `show stat` liefert Zählerstände, und aus einer einzigen Probe lässt sich keine
              Differenz bilden. Ohne diesen Satz sähen fünf leere Diagramme kaputt aus. */}
          {stats.samples < 2 && (
            <div className="alert alert-info sys-block">
              <Timer size={16} style={{ flexShrink: 0 }} />
              <span>
                <strong>{t('Die Zeitreihe fängt gerade erst an.')}</strong>{' '}
                {t('HAProxy liefert Zählerstände seit dem Start seines Prozesses, kein Fenster. Ein Balken ist immer die Differenz zweier Proben. Die offenen Verbindungen stehen deshalb schon da, Anfragen, Statuscodes und übertragene Menge ab der zweiten Runde. Erfasst wird jede Minute.')}
              </span>
            </div>
          )}

          {/* ── Kennzahlen ── Summen über den gewählten Zeitraum. Die Zeile
              darüber nennt ihn, sonst liest man sie neben den Live-Werten als
              dieselbe Art Zahl. */}
          <div className="live-kpis-head">
            <strong>{t(RANGES.find((range) => Number(range.value) === shownHours)?.label ?? RANGES[1].label)}</strong>
          </div>
          <div className="kpis-six sys-block">
            <div className="kpi-six-grid">
              <Kpi
                icon={<Activity size={16} />}
                label={t('Anfragen')}
                value={requests === null ? MISSING : fmt.count(requests)}
                sub={successRate === null ? undefined : t('{share} erfolgreich', { share: formatShare(locale, successRate, 1) })}
              />
              <Kpi
                icon={<AlertTriangle size={16} />}
                label={t('Serverfehler (5xx)')}
                value={known(totals.http5xx, fmt.count)}
                sub={errorRate === null ? undefined : formatShare(locale, errorRate, 1)}
                onClick={
                  totals.http5xx && points.length > 0
                    ? () => setOpening(openingAt(points[0].t, shownHours * 60 + stats.bucketMinutes, 'http5xx'))
                    : undefined
                }
              />
              <Kpi icon={<ArrowDownUp size={16} />} label={t('Ausgehend')} value={known(totals.bytesOutKb, fmt.kb)} />
              <Kpi icon={<Timer size={16} />} label={t('Ø Antwortzeit')} value={known(totals.responseMs, fmt.ms)} />
              <Kpi
                icon={<Users size={16} />}
                label={t('IP-Adressen')}
                value={traffic ? fmt.count(traffic.uniqueIps) : MISSING}
                sub={
                  traffic?.countries.length
                    ? plural(traffic.countries.length, { one: 'aus {count} Land', other: 'aus {count} Ländern' })
                    : undefined
                }
                onClick={traffic?.parsed ? () => setOpening({ tab: 'ip' }) : undefined}
              />
              <Kpi
                icon={<ShieldBan size={16} />}
                label={t('Abgewiesen')}
                value={known(totals.denied, fmt.count)}
                href={seesShield ? '/reverse-proxy/schutz?bereich=abgewiesen' : undefined}
              />
            </div>
          </div>

          {/* ── Die Zeitreihe ── */}
          <div className="viz-grid">
            {/* Linien und kein Stapel: gestapelt läge die Linie einer Klasse ohne Anfragen auf der
                Summe der anderen. Die Gesamtzahl steht als Kennzahl oben. */}
            <ChartCard
              {...chart('anfragen')}
              title={t('Anfragen nach Statusklasse')}
              subtitle={t(
                'Summe je {minutes} Minuten, je Klasse eine Linie. Das Gesamtaufkommen steht als Kennzahl oben.',
                { minutes: stats.bucketMinutes }
              )}
            >
              <MetricChart
                data={points}
                series={STATUS_SERIES[locale]}
                onInspect={inspect}
                format={fmt.countShort}
                integers
                rangeMs={rangeMs}
                area
              />
            </ChartCard>

            <ChartCard
              {...chart('menge')}
              title={t('Übertragene Menge')}
              subtitle={t(
                'Aus Sicht des Proxys: ausgehend ist, was an die Besucher ging. Zwei Richtungen, deshalb zwei Linien und kein Stapel: ihre Summe bedeutet nichts.'
              )}
            >
              <MetricChart
                data={points}
                series={TRAFFIC_SERIES[locale]}
                onInspect={inspect}
                format={fmt.kb}
                rangeMs={rangeMs}
                area
              />
            </ChartCard>

            <ChartCard
              {...chart('antwortzeit')}
              title={t('Antwortzeiten')}
              subtitle={
                scope
                  ? t('Gleitende Mittel über die letzten 1024 Antworten, wie HAProxy sie führt, keine Summen.')
                  : t(
                      'So lange brauchen die Ziele im Mittel für eine Antwort. Ziele mit vielen Anfragen zählen mehr.'
                    )
              }
            >
              <MetricChart
                data={points}
                series={TIMING_SERIES[locale]}
                onInspect={inspect}
                format={fmt.ms}
                rangeMs={rangeMs}
                area
              />
            </ChartCard>

            <ChartCard
              {...chart('verbindungen')}
              title={t('Offene Verbindungen')}
              action={
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConnections(true)}>
                  {t('Wer ist verbunden?')}
                </button>
              }
              subtitle={t('Momentanwert zum Zeitpunkt jeder Probe, nicht der Höchstwert dazwischen.')}
            >
              <MetricChart
                data={points}
                series={SESSION_SERIES[locale]}
                format={fmt.count}
                integers
                rangeMs={rangeMs}
                area
              />
            </ChartCard>

            <ChartCard
              title={t('Fehler, Abweisungen, Wiederholungen')}
              subtitle={t(
                'Abgewiesen heißt: von einer Regel gestoppt, etwa der Sperre auf Adressen. Wiederholt heißt: das erste Ziel antwortete nicht, HAProxy hat ein anderes versucht.'
              )}
            >
              {/* Drei unabhängige Größen, also drei Linien mit je eigener
                  Fläche: gestapelt läse man eine Gesamtzahl „Probleme", die
                  keine Bedeutung hat. */}
              <MetricChart
                data={points}
                series={PROBLEM_SERIES[locale]}
                format={fmt.countShort}
                integers
                rangeMs={rangeMs}
                area
              />
            </ChartCard>

            <ChartCard
              title={t('Zugriffe je Stunde')}
              subtitle={
                traffic?.from
                  ? t('Aus dem Access-Log, {from} bis {to}.', {
                      from: formatDateTime(locale, traffic.from),
                      to: traffic.to ? formatDateTime(locale, traffic.to) : MISSING,
                    })
                  : t('Aus dem Access-Log.')
              }
            >
              {!traffic && !trafficError ? (
                <div className="viz-empty">
                  <Loader2 size={16} className="spin" style={{ marginRight: 8 }} />
                  {t('Das Log wird ausgewertet…')}
                </div>
              ) : (
                <MetricChart
                  data={hourPoints}
                  series={REQUEST_SERIES[locale]}
                  onInspect={inspectHour}
                  format={fmt.countShort}
                  integers
                  rangeMs={24 * 3_600_000}
                  area
                />
              )}
            </ChartCard>
          </div>
        </>
      )}

      {/* ── Wer zugreift ── eigene Quelle, eigenes Tempo: wartet nicht auf die Zeitreihe. */}
      <TrafficSection
        traffic={traffic}
        busy={trafficLoading}
        error={trafficError}
        onReload={analyseAgain}
        onOpen={setOpening}
        scope={scope}
      />

      {!scope && stats && (
        <ServiceTable nameOf={nameOf} services={stats.services} onSelect={selectScope} hours={stats.hours} />
      )}

      {connections && !opening && (
        <ConnectionsSheet
          nameOf={nameOf}
          scope={scope}
          onAddress={(ip) => setOpening({ tab: 'ip', pin: { dim: 'ip', value: ip } })}
          onClose={() => setConnections(false)}
        />
      )}
      {opening && <TrafficSheet nameOf={nameOf} scope={scope} opening={opening} onClose={closeSheet} />}
    </>
  );
}

/* ══════════════════════════════════════════════════════════════════════
 * Bausteine
 * ══════════════════════════════════════════════════════════════════════ */

/** So viele Zeilen stehen auf der Karte, der Rest im Fenster. */
const RANKED = 12;

/**
 * Eine Karte mit den häufigsten Einträgen einer Art. Jede Zeile öffnet ihre
 * Einzelheiten, der Knopf im Kopf die ganze Liste.
 */
function RankingCard({
  dim,
  title,
  subtitle,
  rows,
  onOpen,
}: {
  dim: Dimension;
  title: React.ReactNode;
  subtitle: React.ReactNode;
  rows: (Omit<BarListItem, 'value'> & { count: number })[];
  onOpen: (opening: TrafficOpening) => void;
}) {
  const { t } = useT();
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title">{title}</h3>
          <p className="card-subtitle">{subtitle}</p>
        </div>
        {rows.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen({ tab: dim })}>
            {t('Alle anzeigen')}
            <ArrowRight size={14} />
          </button>
        )}
      </div>
      <BarList
        items={rows.slice(0, RANKED).map(({ count, ...row }) => ({ ...row, value: count }))}
        onSelect={(value) => onOpen({ tab: dim, pin: { dim, value } })}
        emptyText={t('Keine Daten')}
      />
    </div>
  );
}

/**
 * Der Access-Log-Block.
 *
 * Eigener Kopf mit eigenem Knopf und eigenem Zeitstempel, weil er eine eigene
 * Quelle und eine eigene Geschwindigkeit hat. Und weil er genau dann nichts
 * zeigen kann, wenn kein Log vorliegt — dann steht das dort und keine Null.
 */
function TrafficSection({
  traffic,
  busy,
  error,
  onReload,
  onOpen,
  scope,
}: {
  traffic: TrafficOverview | null;
  /** Der Knopf arbeitet. Die Zahlen bleiben dabei stehen. */
  busy: boolean;
  error: string;
  onReload: () => void;
  onOpen: (opening: TrafficOpening) => void;
  scope: string;
}) {
  const { t, plural, locale } = useT();

  return (
    <div className="sys-block">
      <div className="card-header" style={{ marginBottom: 12 }}>
        <div>
          <h2 className="card-title">
            {t('Zugriffe')}
            <InfoHint
              text={t('Aus dem Access-Log von HAProxy. Wird alle zwei Minuten neu ausgewertet, solange die Seite offen ist.')}
            />
          </h2>
          <p className="card-subtitle">
            {traffic
              ? t('{parsed} von {lines} gelesenen Zeilen ausgewertet, zuletzt {time}.', {
                  parsed: formatCount(locale, traffic.parsed),
                  lines: formatCount(locale, traffic.lines),
                  time: formatTime(locale, traffic.collectedAt, true),
                })
              : t('Aus dem Access-Log von HAProxy.')}
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={onReload} disabled={busy}>
          {busy ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
          {t('Neu auswerten')}
        </button>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      {traffic && !traffic.logFound && (
        <div className="alert alert-info sys-block">
          {t(
            'Es wurde kein HAProxy-Log gefunden. Strix schreibt das Log des HAProxy-Containers mit. Liegt dort nichts, hat HAProxy noch keine Anfrage protokolliert. Die Zahlen oben (aus HAProxys eigener Statistik) stimmen trotzdem.'
          )}
        </div>
      )}

      {!traffic ? (
        !error && (
          <div className="viz-grid">
            <SkeletonChart />
            <SkeletonChart />
          </div>
        )
      ) : traffic.parsed === 0 ? (
        <div className="empty-state">
          <FileText size={40} />
          <h3>{t('Keine auswertbaren Zeilen')}</h3>
          <p>
            {scope
              ? t('Für diesen Dienst stand im gelesenen Fenster des Logs keine Anfrage.')
              : t('Im gelesenen Fenster des Logs stand keine Anfrage, oder das Format ist keines, das sich lesen lässt.')}
          </p>
        </div>
      ) : (
        <>
          <div className="metrics-row">
            <RankingCard
              dim="country"
              title={
                <>
                  {t('Länder')}
                  {traffic.geoipAvailable && (
                    <InfoHint text={t('Die Auswertung nimmt die häufigsten Adressen, nicht alle.')} />
                  )}
                </>
              }
              subtitle={
                !traffic.geoipAvailable
                  ? t('Es ist keine Länder-Tabelle hinterlegt.')
                  : t('Aus {share} der Anfragen.', { share: formatShare(locale, traffic.countryCoverage, 1) })
              }
              rows={traffic.countries.map((entry) => ({
                key: entry.code,
                count: entry.count,
                label: countryName(entry.code, locale),
                icon: <CountryFlag code={entry.code} />,
              }))}
              onOpen={onOpen}
            />
            <RankingCard
              dim="ip"
              title={t('Adressen')}
              subtitle={plural(traffic.uniqueIps, {
                one: '{count} Adresse im Fenster.',
                other: '{count} verschiedene im Fenster.',
              })}
              rows={traffic.ips.map((entry) => ({
                key: entry.key,
                count: entry.count,
                label: <span className="mono">{entry.key}</span>,
                icon: entry.country ? (
                  <CountryFlag code={entry.country} title={countryName(entry.country, locale)} />
                ) : undefined,
              }))}
              onOpen={onOpen}
            />
          </div>

          <div className="metrics-row">
            <RankingCard
              dim="status"
              title={t('Statuscodes')}
              subtitle={t('Der genaue Code, nicht die Klasse.')}
              rows={traffic.statusCodes.map((entry) => {
                const name = statusName(entry.key);
                return {
                  key: entry.key,
                  count: entry.count,
                  label: entry.key === '-1' ? t('Keine Antwort') : name ? `${entry.key} ${t(name)}` : entry.key,
                  color: statusColor(entry.key),
                };
              })}
              onOpen={onOpen}
            />
            <RankingCard
              dim="method"
              title={t('Methoden')}
              subtitle={t('Womit angefragt wurde.')}
              rows={traffic.methods.map((entry) => ({
                key: entry.key,
                count: entry.count,
                label: <span className="mono">{entry.key}</span>,
              }))}
              onOpen={onOpen}
            />
          </div>

          {/* Pfade nur zu einem Dienst: über alle zusammen stünde `/` für dreißig
              verschiedene Websites. Die Zahlen je Dienst nennt sonst schon die Dienstliste. */}
          {scope && (
            <div className="metrics-row">
              <RankingCard
                dim="path"
                title={t('Pfade')}
                subtitle={t('Ohne Abfrageteil, sonst wäre jede Suche ein eigener Pfad.')}
                rows={traffic.paths.map((entry) => ({
                  key: entry.key,
                  count: entry.count,
                  title: entry.key,
                  label: <span className="mono">{entry.key}</span>,
                }))}
                onOpen={onOpen}
              />

              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">
                      {t('Dieser Dienst im Log')}
                      <InfoHint
                        text={t(
                          'Gezählt aus dem Log. Die Kurven oben zählt HAProxy selbst, deshalb können die Zahlen abweichen.'
                        )}
                      />
                    </h3>
                    <p className="card-subtitle">{t('Gezählt aus den Zeilen im gelesenen Fenster des Logs.')}</p>
                  </div>
                </div>
                {traffic.backends.length === 0 ? (
                  <div
                    style={{
                      padding: '32px 0',
                      textAlign: 'center',
                      color: 'var(--text-tertiary)',
                      fontSize: '0.875rem',
                    }}
                  >
                    {t('Keine Daten')}
                  </div>
                ) : (
                  <dl className="detail-grid">
                    <div>
                      <dt>{t('Anfragen')}</dt>
                      <dd>{formatCount(locale, traffic.backends[0].requests)}</dd>
                    </div>
                    <div>
                      <dt>{t('Übertragen')}</dt>
                      <dd>{formatBytes(locale, traffic.backends[0].bytes)}</dd>
                    </div>
                    <div>
                      <dt>{t('Erfolgreich (2xx)')}</dt>
                      <dd>{formatCount(locale, traffic.backends[0].http2xx)}</dd>
                    </div>
                    <div>
                      <dt>{t('Weitergeleitet (3xx)')}</dt>
                      <dd>{formatCount(locale, traffic.backends[0].http3xx)}</dd>
                    </div>
                    <div>
                      <dt>{t('Anfragefehler (4xx)')}</dt>
                      <dd>{formatCount(locale, traffic.backends[0].http4xx)}</dd>
                    </div>
                    <div>
                      <dt>{t('Serverfehler (5xx)')}</dt>
                      <dd>{formatCount(locale, traffic.backends[0].http5xx)}</dd>
                    </div>
                  </dl>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Die Dienste des Zeitraums.
 *
 * Aus der Zeitreihe und nicht aus der laufenden Konfiguration: ein Dienst, der
 * gestern gelöscht wurde, hatte gestern Verkehr, und man soll ihn ansehen
 * können. Ein Klick setzt `scope` und lädt beide Hälften neu.
 */
function ServiceTable({
  services,
  nameOf,
  onSelect,
  hours,
}: {
  services: StatsOverview['services'];
  nameOf: (backend: string) => string;
  onSelect: (scope: string) => void;
  hours: number;
}) {
  const { t, plural } = useT();
  if (services.length === 0) {
    return (
      <div className="empty-state">
        <BarChart3 size={40} />
        <h3>{t('Noch keine Messwerte')}</h3>
        <p>
          {t(
            'Die Zeitreihe wird jede Minute erfasst. Nach dem Start von Strix steht der erste Punkt nach zwei Runden: eine einzelne Probe ist ein Zählerstand, kein Zeitraum.'
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h3 className="card-title">
            {t('Dienste')}
            <InfoHint text={t('Ein Klick auf eine Zeile öffnet die Auswertung dieses Dienstes.')} />
          </h3>
          <p className="card-subtitle">
            {plural(hours, {
              one: 'Anfragen der letzten Stunde, je Ziel.',
              other: 'Anfragen der letzten {count} Stunden, je Ziel.',
            })}
          </p>
        </div>
      </div>
      <BarList
        items={services.map((service) => ({
          key: `${service.serverId}|${service.scope}`,
          label: nameOf(service.scope),
          title: nameOf(service.scope),
          value: service.requests,
        }))}
        onSelect={(key) => onSelect(key.slice(key.indexOf('|') + 1))}
      />
    </div>
  );
}
