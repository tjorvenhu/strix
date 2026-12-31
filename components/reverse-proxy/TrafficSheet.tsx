'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  ListX,
  Activity, AlertTriangle, ArrowDownUp, ArrowLeft, Ban, ChevronRight, Loader2, RefreshCw, ShieldAlert, Timer, Undo2, X,
} from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useTabMotion } from '@/components/AreaTabs';
import { useConfirm } from '@/components/ConfirmDialog';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import CountryFlag from '@/components/CountryFlag';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { SkeletonChart, SkeletonKpis, SkeletonRows } from '@/components/Skeleton';
import MetricChart from '@/components/systems/MetricChart';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import { countryName } from '@/lib/country-flags';
import { NO_COUNTRY, readTimeFilter, timeFilter } from '@/lib/haproxy/access-log';
import type { AddressStanding } from '@/lib/haproxy/address-standing';
import { BLOCKLIST_SOURCES } from '@/lib/haproxy/blocklist-sources';
import Link from '@/ui/tool/Link';
import type { NetworkKind } from '@/lib/geoip/network-sources';
import { REJECTION_LABELS } from '@/lib/haproxy/rejections';
import {
  filterOf,
  openDimensions,
  ownTargetName,
  STATUS_CLASSES,
  statusColor,
  statusName,
  type Dimension,
  type Pin,
  type TrafficDetail,
  statusBadge,
} from '@/lib/haproxy/traffic-detail';
import {
  MISSING, formatBytes, formatCount, formatCountShort, formatDateTime, formatMs, formatShare, formatTime, msgid,
  type Locale, type Translator,
} from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { VIZ_COLORS, type ChartSeries } from '@/lib/systems/series';
import { BarList, type BarListItem } from '@/ui/charts/BarList';
import { ChartLegend } from '@/ui/charts/ChartTooltip';
import Kpi from '@/ui/tool/Kpi';
import { Overlay } from '@/ui/tool/Overlay';
import SearchField from '@/ui/tool/SearchField';

/**
 * Die Einzelheiten hinter der Statistik, in einem Fenster vom rechten Rand.
 *
 * Jede Zeile darin grenzt weiter ein: Deutschland, dann eine Adresse, dann 404. Jede
 * Eingrenzung ist eine Ebene, der Weg dorthin steht oben und führt zurück. Auf jeder
 * Ebene gibt es dieselben Reiter, ohne die, die nichts mehr aufteilen
 * (`openDimensions`).
 *
 * Eine Ebene ist ein Lauf über das Log. Was schon geladen ist, bleibt für die Dauer des
 * Fensters gemerkt: zurück geht ohne Warten.
 */

export type TrafficTab = Dimension | 'requests';

interface Level {
  pins: Pin[];
  tab: TrafficTab;
}

const TABS: { key: TrafficTab; label: string }[] = [
  { key: 'backend', label: msgid('Ziele') },
  { key: 'path', label: msgid('Pfade') },
  { key: 'ip', label: msgid('Adressen') },
  { key: 'country', label: msgid('Länder') },
  { key: 'status', label: msgid('Statuscodes') },
  { key: 'method', label: msgid('Methoden') },
  { key: 'requests', label: msgid('Letzte Anfragen') },
];

const CLASSES = [
  { key: 'http2xx', label: '2xx', color: 'var(--viz-2xx)' },
  { key: 'http3xx', label: '3xx', color: 'var(--viz-3xx)' },
  { key: 'http4xx', label: '4xx', color: 'var(--viz-4xx)' },
  { key: 'http5xx', label: '5xx', color: 'var(--viz-5xx)' },
  { key: 'httpOther', label: msgid('Andere'), color: 'var(--text-tertiary)' },
] as const;

/** So viele Zeilen stehen sofort da, der Rest auf Klick: ein Land hat Tausende Adressen. */
const PAGE = 100;
const POLL_MS = 120_000;

/** Die erste Ebene unter einer Eingrenzung: der erste Reiter, der noch etwas aufteilt. */
function firstTab(pins: Pin[], scope: string): TrafficTab {
  return openDimensions(filterOf(pins, scope))[0] ?? 'requests';
}

/** Von wo aus das Fenster aufgeht: eine Liste („alle Adressen“) oder gleich eine Zeile daraus. */
export interface TrafficOpening {
  tab: Dimension;
  pin?: Pin;
  /** Eine Eingrenzung davor, etwa der Zeitraum aus einem Diagramm. */
  within?: Pin;
  /** Der Reiter, mit dem die Zeile aufgeht. Ohne Angabe der erste, der sie aufteilt. */
  pinTab?: TrafficTab;
}

/** Ein Punkt der Zeitreihe: was in diesem Fenster lief, bei einer Statusklasse gleich nur sie. */
export function openingAt(at: number, widthMinutes: number, series: string): TrafficOpening {
  const within: Pin = { dim: 'time', value: timeFilter('rounds', at, at + widthMinutes * 60_000) };
  const status = STATUS_CLASSES[series];
  return status
    ? { tab: 'status', within, pin: { dim: 'status', value: status }, pinTab: 'requests' }
    : { tab: 'backend', within };
}

/**
 * Der Wechsel zwischen zwei Ebenen: der angeklickte Name wandert in die Überschrift, der
 * Inhalt gleitet hinterher (`ui/css/motion.css`, „Ebenen im Fenster“). Kann der Browser
 * das nicht oder will jemand keine Bewegung, wechselt es einfach.
 */
function glide(direction: 'in' | 'out', update: () => void, from?: Element | null): void {
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  const root = document.documentElement;
  const title = document.querySelector<HTMLElement>('.sheet__title');
  const source = from instanceof HTMLElement ? from : null;
  root.dataset.glide = direction;
  if (source && title) {
    // Ein Name darf nur einmal vorkommen: solange die Zeile ihn trägt, hat ihn die Überschrift nicht.
    title.style.viewTransitionName = 'none';
    source.style.viewTransitionName = 'sheet-title';
  }
  const transition = document.startViewTransition(() => {
    if (source) source.style.viewTransitionName = '';
    if (title) title.style.viewTransitionName = '';
    flushSync(update);
  });
  // Ein neuer Klick bricht den laufenden Wechsel ab. Das ist kein Fehler.
  transition.ready.catch(() => {});
  void transition.finished.catch(() => {}).then(() => {
    delete root.dataset.glide;
  });
}

function requestSeries(name: string): ChartSeries[] {
  return [{ key: 'count', name, color: VIZ_COLORS[0] }];
}

export default function TrafficSheet({
  scope,
  opening,
  nameOf,
  onClose,
}: {
  /** Der Dienst, für den die Seite gerade steht. Leer: alle. */
  scope: string;
  opening: TrafficOpening;
  /** Der Name eines Ziels, wie ihn jemand kennt: seine Domain. */
  nameOf: (backend: string) => string;
  onClose: () => void;
}) {
  const { apiFetch } = useApp();
  const { t, plural, locale } = useT();
  const [levels, setLevels] = useState<Level[]>(() => {
    const { tab, within, pin, pinTab } = opening;
    const steps: Level[] = [{ pins: [], tab }];
    if (within) steps.push({ pins: [within], tab });
    if (pin) {
      const pins = within ? [within, pin] : [pin];
      steps.push({ pins, tab: pinTab ?? firstTab(pins, scope) });
    }
    return steps;
  });
  const [data, setData] = useState<Record<string, TrafficDetail>>({});
  /** Mit seiner Ebene: wer schon weitergeklickt hat, liest nicht den Fehler der vorigen. */
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  const level = levels[levels.length - 1];
  const key = useMemo(() => new URLSearchParams({ ...filterOf(level.pins, scope) }).toString(), [level.pins, scope]);
  const detail = data[key] ?? null;
  const error = failed?.key === key ? failed.text : '';

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/haproxy/traffic/detail?${key}`);
      const answer = await res.json();
      if (!res.ok || !answer.success) throw new Error(answer.error);
      setData((before) => ({ ...before, [key]: answer.data as TrafficDetail }));
      setFailed(null);
    } catch (err: unknown) {
      setFailed({ key, text: errorText(err, t('Die Zugriffe konnten nicht ausgewertet werden.')) });
    }
  }, [apiFetch, key, t]);

  const known = detail !== null;
  useMountedLoad(useCallback(() => (known ? undefined : load()), [known, load]));
  usePolling(load, POLL_MS);
  // Nach dem Sperren oder Freigeben sagt der Kopf sofort, was gilt.
  useEffect(() => subscribeRunFinished((ref) => void (ref.kind === 'haproxy' && load())), [load]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const goTo = useCallback((next: Level[], direction: 'in' | 'out', from?: Element | null) => {
    glide(
      direction,
      () => {
        setLevels(next);
        body.current?.scrollTo(0, 0);
      },
      from
    );
  }, []);

  function narrow(pin: Pin, from?: Element | null) {
    const pins = [...level.pins, pin];
    goTo([...levels, { pins, tab: firstTab(pins, scope) }], 'in', from);
  }

  function setTab(tab: TrafficTab) {
    setLevels((before) => [...before.slice(0, -1), { ...before[before.length - 1], tab }]);
  }

  const last = level.pins[level.pins.length - 1];
  const filter = filterOf(level.pins, scope);
  const open = openDimensions(filter);
  const tabs = TABS.filter((tab) => {
    if (tab.key === 'requests') return true;
    return open.includes(tab.key) && !(tab.key === 'country' && detail?.countries === null);
  });
  const tab = tabs.some((entry) => entry.key === level.tab) ? level.tab : tabs[0].key;
  const motion = useTabMotion(tab);
  const counts: Partial<Record<TrafficTab, number>> = detail
    ? {
        backend: detail.backends.length,
        path: detail.uniquePaths,
        ip: detail.uniqueIps,
        country: detail.countries?.filter((entry) => entry.key !== NO_COUNTRY).length,
        status: detail.statusCodes.length,
        method: detail.methods.length,
      }
    : {};

  return (
    <Overlay className="sheet-overlay" onDismiss={onClose} label={t('Einzelheiten zu den Zugriffen')}>
      <section className="sheet">
        <header className="sheet__head">
          {levels.length > 1 && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => goTo(levels.slice(0, -1), 'out')}
              aria-label={t('Eine Ebene zurück')}
              data-tooltip={t('Eine Ebene zurück')}
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="sheet__heading">
            <h2 className="sheet__title">
              {last ? (
                <PinLabel pin={last} locale={locale} nameOf={nameOf} country={detail?.origin?.country} full />
              ) : (
                nameOf(scope) || t('Alle Zugriffe')
              )}
              {detail?.standing && <Standing standing={detail.standing} onLeave={onClose} />}
              {/* Was schon als Sperrliste dasteht, nicht noch einmal. */}
              {detail?.origin?.kinds.filter((kind) => !detail.standing?.lists.some(({ id }) => id === kind)).map((kind) => (
                <span key={kind} className="badge-status badge-neutral" data-tooltip={t(KIND_LABELS[kind].text)}>
                  {t(KIND_LABELS[kind].label)}
                </span>
              ))}
            </h2>
            {detail?.origin && <p className="sheet__origin">{originText(detail.origin, locale, t)}</p>}
            <p className="sheet__sub">
              {detail?.from && detail.to
                ? t('{from} bis {to}', {
                    from: formatDateTime(locale, detail.firstSeen ?? detail.from),
                    to: formatDateTime(locale, detail.lastSeen ?? detail.to),
                  })
                : t('Aus dem Access-Log')}
            </p>
          </div>
          {detail && last && (last.dim === 'ip' || (last.dim === 'country' && last.value !== NO_COUNTRY)) && (
            <BlockButton pin={last} blockedBy={detail.blockedBy} />
          )}
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => void refresh()}
            disabled={refreshing || !detail}
            aria-label={t('Aktualisieren')}
            data-tooltip={t('Aktualisieren')}
          >
            {refreshing ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
          </button>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </header>

        {levels.length > 1 && (
          <nav className="sheet__trail" aria-label={t('Eingrenzung')}>
            {levels.map((entry, index) => {
              const pin = entry.pins[entry.pins.length - 1];
              const label = pin ? <PinLabel pin={pin} locale={locale} nameOf={nameOf} /> : nameOf(scope) || t('Alle Zugriffe');
              const current = index === levels.length - 1;
              return (
                <span className="sheet__crumb" key={index}>
                  {index > 0 && <ChevronRight size={14} aria-hidden="true" />}
                  <button
                    type="button"
                    className="sheet__chip"
                    aria-current={current || undefined}
                    disabled={current}
                    onClick={() => goTo(levels.slice(0, index + 1), 'out')}
                  >
                    {label}
                  </button>
                </span>
              );
            })}
          </nav>
        )}

        <div className="sheet__body" ref={body}>
          {error && !detail ? (
            <div className="alert alert-danger">
              <ErrorNote text={error} />
            </div>
          ) : !detail ? (
            <div className="sheet__level">
              <SkeletonKpis count={4} />
              <SkeletonChart />
              <SkeletonRows count={5} />
            </div>
          ) : detail.requests === 0 ? (
            <div className="empty-state">
              <Activity size={40} />
              <h3>{t('Keine Zugriffe')}</h3>
              <p>
                {detail.logStart
                  ? t('Das Log reicht nur bis {time} zurück.', { time: formatDateTime(locale, detail.logStart) })
                  : t('Im gelesenen Teil des Logs steht dazu keine Anfrage.')}
              </p>
            </div>
          ) : (
            // Der Schlüssel baut den Inhalt je Ebene neu auf: so zeichnet er sich, und die Suche beginnt leer.
            <div className="sheet__level" key={key}>
              {error && (
                <div className="alert alert-danger">
                  <ErrorNote text={error} />
                </div>
              )}
              {detail.logStart && (
                <div className="alert alert-info">
                  {t('Das Log reicht nur bis {time} zurück.', { time: formatDateTime(locale, detail.logStart) })}
                </div>
              )}
              <Summary detail={detail} onNarrow={narrow} />
              <div className={`tabs sheet__tabs ${motion}`} role="tablist">
                {tabs.map(({ key: name, label }) => (
                  <button
                    key={name}
                    type="button"
                    role="tab"
                    aria-selected={tab === name}
                    className={`tab ${tab === name ? 'active' : ''}`}
                    onClick={() => setTab(name)}
                  >
                    {t(label)}
                    {counts[name] !== undefined && (
                      <span className="sheet__count">{formatCountShort(locale, counts[name])}</span>
                    )}
                  </button>
                ))}
              </div>
              <div className="sheet__panel">
                {tab === 'requests' ? (
                  <Requests detail={detail} nameOf={nameOf} showIp={!filter.ip} onIp={(ip, from) => narrow({ dim: 'ip', value: ip }, from)} />
                ) : (
                  <Breakdown
                    nameOf={nameOf}
                    key={tab}
                    dim={tab}
                    detail={detail}
                    showBackend={!filter.backend}
                    onSelect={narrow}
                  />
                )}
              </div>
              <p className="sheet__note">
                {filter.time
                  ? t('Aus dem Log. Die Zeitreihe zählt HAProxy selbst, einzelne Anfragen können abweichen.')
                  : plural(detail.lines, {
                      one: 'Aus der letzten Zeile des Logs.',
                      other: 'Aus den letzten {count} Zeilen des Logs.',
                    })}
              </p>
            </div>
          )}
        </div>
      </section>
    </Overlay>
  );
}

/** Diese Adresse oder dieses Land für alle Websites sperren, oder die Sperre aufheben. */
function BlockButton({ pin, blockedBy }: { pin: Pin; blockedBy: string | null }) {
  const { apiFetch } = useApp();
  const confirm = useConfirm();
  const { t, locale } = useT();
  const allowed = useAllowed();
  const country = pin.dim === 'country';
  // Steht die Adresse nicht selbst in der Liste, sondern ihr Netz, fällt das ganze Netz weg.
  const entry = blockedBy ?? pin.value;
  const name = country ? countryName(pin.value, locale) : entry;
  const blocked = blockedBy !== null;

  function ask() {
    void confirm({
      title: blocked ? t('{name} wieder zulassen?', { name }) : t('{name} sperren?', { name }),
      message: blocked
        ? entry !== pin.value && !country
          ? t('Die Sperre gilt für das ganze Netz {name} und wird ganz aufgehoben.', { name })
          : t('Alle Websites sind von dort wieder erreichbar.')
        : country
          ? t('Alle Besucher aus diesem Land bekommen 403, auf jeder Website.')
          : t('Diese Adresse bekommt 403, auf jeder Website. Aufheben geht jederzeit hier oder unter Zugriff.'),
      confirmLabel: blocked ? t('Zulassen') : t('Zugriff sperren'),
      variant: 'warning',
      onConfirm: async () => {
        const res = await apiFetch('/api/haproxy/blocks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [country ? 'country' : 'ip']: entry, blocked: !blocked }),
        });
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error);
        startRun({
          kind: 'haproxy',
          id: body.data.runId as string,
          label: blocked ? t('{name} zulassen', { name }) : t('{name} sperren', { name }),
        });
      },
    });
  }

  return (
    <span className="sheet__block">
      {blocked && <span className="badge-status badge-danger">{t('Gesperrt')}</span>}
      {allowed('POST /api/haproxy/blocks') && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={ask}>
          {blocked ? <Undo2 size={14} /> : <Ban size={14} />}
          {blocked ? t('Zulassen') : t('Zugriff sperren')}
        </button>
      )}
    </span>
  );
}

/** Aus öffentlichen Listen: ohne Marke heißt es nicht, dass jemand kein VPN benutzt. */
const KIND_LABELS: Record<NetworkKind, { label: string; text: string }> = {
  search: { label: msgid('Suchmaschine'), text: msgid('An der eigenen Adresse erkannt, nicht am Namen des Browsers') },
  relay: { label: 'iCloud Privat-Relay', text: msgid('Ein Mensch mit iPhone oder Mac, dessen Adresse Apple verbirgt') },
  tor: { label: 'Tor', text: msgid('Ausgang des Tor-Netzes') },
  vpn: { label: 'VPN', text: msgid('Netz eines bekannten VPN-Anbieters') },
  hosting: { label: msgid('Rechenzentrum'), text: msgid('Ein Server oder Cloud-Dienst, kein privater Anschluss') },
};

/** Land und Betreiber des Netzes. Zu einer Adresse im eigenen Netz kennt der Datensatz beides nicht. */
const EFFECT_TEXT: Record<AddressStanding['lists'][number]['effect'], string> = {
  block: msgid('Steht auf dieser Sperrliste und bekommt an jedem Ziel 403.'),
  check: msgid('Steht auf dieser Liste und löst erst die Aufgabe der Bot-Prüfung.'),
  none: msgid('Steht auf dieser Liste, kommt aber über eine Ausnahme durch.'),
};

/** Auf welchen Sperrlisten eine Adresse steht, und ob sie gerade auf Zeit gesperrt ist. */
function Standing({ standing, onLeave }: { standing: AddressStanding; onLeave: () => void }) {
  const { t } = useT();
  const linked = useAllowed()('GET /api/haproxy/shield');
  const { lists, bannedFor } = standing;
  return (
    <>
      {bannedFor !== null && (
        <span className="badge-status badge-danger" data-tooltip={t('Durch die Schutzregeln, nach Treffern oder auffälligem Verhalten.')}>
          <ShieldAlert size={12} aria-hidden="true" />
          {t('Gesperrt, noch {minutes} Min.', { minutes: Math.max(1, Math.ceil(bannedFor / 60)) })}
        </span>
      )}
      {lists.map(({ id, effect }) => {
        const badge = {
          className: `badge-status ${effect === 'block' ? 'badge-danger' : effect === 'check' ? 'badge-warning' : 'badge-neutral'}`,
          'data-tooltip': t(EFFECT_TEXT[effect]),
          children: (
            <>
              <ListX size={12} aria-hidden="true" />
              {t('Sperrliste: {name}', { name: t(BLOCKLIST_SOURCES.find((source) => source.id === id)?.label ?? id) })}
            </>
          ),
        };
        return linked ? <Link key={id} href="/reverse-proxy/schutz?bereich=sperrlisten" onClick={onLeave} {...badge} /> : <span key={id} {...badge} />;
      })}
    </>
  );
}

function originText(origin: NonNullable<TrafficDetail['origin']>, locale: Locale, t: Translator['t']): string {
  const { country, operator } = origin;
  if (!country && !operator) return t('Land und Betreiber unbekannt');
  return [
    country ? countryName(country, locale) : t('Land unbekannt'),
    operator ? `${operator.name} (AS${operator.asn})` : t('Betreiber unbekannt'),
  ].join(' · ');
}

/** Der Name einer Eingrenzung. `full`: mit dem, was in der Überschrift Platz hat, `country`: das Land einer Adresse. */
function PinLabel({
  pin,
  locale,
  nameOf,
  country,
  full = false,
}: {
  pin: Pin;
  locale: Locale;
  nameOf: (backend: string) => string;
  country?: string | null;
  full?: boolean;
}): ReactNode {
  const { t } = useT();
  if (pin.dim === 'time') return timeText(pin.value, locale, t);
  if (pin.dim === 'country') {
    if (pin.value === NO_COUNTRY) return t('Ohne Land');
    return (
      <>
        <CountryFlag code={pin.value} /> {countryName(pin.value, locale)}
      </>
    );
  }
  if (pin.dim === 'status') {
    const name = statusName(pin.value);
    return (
      <>
        <span className="sheet__status" style={{ background: statusColor(pin.value) }} aria-hidden="true" />
        {pin.value === '-1'
          ? t('Keine Antwort')
          : pin.value === 'other'
            ? t('Andere')
            : full && name
              ? `${pin.value} ${t(name)}`
              : pin.value}
      </>
    );
  }
  if (pin.dim === 'ip') {
    return (
      <>
        {country && <CountryFlag code={country} title={countryName(country, locale)} />}
        <span className="mono">{pin.value}</span>
      </>
    );
  }
  return pin.dim === 'path' ? <span className="mono">{pin.value}</span> : nameOf(pin.value);
}

/** Ein Zeitraum aus einem Diagramm: „31.12.2026, 04:20 bis 04:30“. */
function timeText(value: string, locale: Locale, t: Translator['t']): string {
  const { from, to } = readTimeFilter(value);
  const [start, end] = [new Date(from), new Date(to)];
  const sameDay = start.toDateString() === end.toDateString();
  return t('{from} bis {to}', {
    from: formatDateTime(locale, start),
    to: sameDay ? formatTime(locale, end) : formatDateTime(locale, end),
  });
}

/** Oben auf jeder Ebene: vier Zahlen, die Statusklassen als ein Band, der Verlauf. */
function Summary({ detail, onNarrow }: { detail: TrafficDetail; onNarrow: (pin: Pin) => void }) {
  const { t, locale } = useT();
  const failed = detail.classes.http4xx + detail.classes.http5xx;
  const series = useMemo(() => requestSeries(t('Anfragen')), [t]);
  const format = useCallback((value: number) => formatCountShort(locale, value), [locale]);
  const points = useMemo(
    () => detail.hours.map((entry) => ({ t: Date.parse(entry.hour), count: entry.count })),
    [detail.hours]
  );
  const shown = CLASSES.filter((entry) => detail.classes[entry.key] > 0);
  const step = detail.byMinute ? 60_000 : 3_600_000;
  const inspect = (at: number) => onNarrow({ dim: 'time', value: timeFilter('log', at, at + step) });

  return (
    <>
      <div className="kpi-grid sheet__kpis">
        <Kpi icon={<Activity size={16} />} label={t('Anfragen')} value={formatCount(locale, detail.requests)} />
        <Kpi
          icon={<AlertTriangle size={16} />}
          label={t('Fehler (4xx und 5xx)')}
          value={formatShare(locale, failed / detail.requests, 1)}
        />
        <Kpi icon={<ArrowDownUp size={16} />} label={t('Übertragen')} value={formatBytes(locale, detail.bytes)} />
        <Kpi
          icon={<Timer size={16} />}
          label={t('Ø Dauer')}
          value={detail.avgMs === null ? MISSING : formatMs(locale, detail.avgMs)}
        />
      </div>

      <div className="class-band">
        <div className="class-band__bar" aria-hidden="true">
          {shown.map((entry) => (
            <span key={entry.key} style={{ flexGrow: detail.classes[entry.key], background: entry.color }} />
          ))}
        </div>
        <ChartLegend
          items={shown.map((entry) => ({
            key: entry.key,
            name: t(entry.label),
            color: entry.color,
            value: formatCount(locale, detail.classes[entry.key]),
          }))}
          onSelect={shown.length > 1 ? (key) => onNarrow({ dim: 'status', value: STATUS_CLASSES[key] }) : undefined}
        />
      </div>

      {points.length > 1 && (
        <section className="viz-card">
          <h3 className="viz-card__title">{detail.byMinute ? t('Zugriffe je Minute') : t('Zugriffe je Stunde')}</h3>
          <MetricChart
            data={points}
            series={series}
            format={format}
            integers
            rangeMs={24 * 3_600_000}
            height={150}
            area
            onInspect={inspect}
          />
        </section>
      )}
    </>
  );
}

interface Row extends BarListItem {
  pin: Pin;
  /** Wonach die Suche schaut. */
  text: string;
}

/** Eine Aufteilung: alles, was die Auswertung kennt, mit Suche. Jede Zeile führt weiter. */
function Breakdown({
  dim,
  detail,
  showBackend,
  nameOf,
  onSelect,
}: {
  dim: Dimension;
  detail: TrafficDetail;
  nameOf: (backend: string) => string;
  showBackend: boolean;
  onSelect: (pin: Pin, from?: Element | null) => void;
}) {
  const { t, plural, locale } = useT();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const rows = useMemo<Row[]>(() => {
    const row = (value: string, count: number, more: Partial<Row> = {}): Row => ({
      key: value,
      value: count,
      label: value,
      text: value,
      pin: { dim, value },
      ...more,
    });
    switch (dim) {
      case 'backend':
        return detail.backends.map((entry) =>
          row(entry.key, entry.count, {
            label: nameOf(entry.key),
            text: nameOf(entry.key),
            detail:
              entry.errors > 0
                ? t('{count} Fehler', { count: formatCount(locale, entry.errors) })
                : undefined,
          })
        );
      case 'path':
        return detail.paths.map((entry) => {
          const address = `${entry.host ?? ''}${entry.key}`;
          return row(entry.key, entry.count, {
            key: `${entry.backend}\t${entry.key}`,
            label: <span className="mono">{address}</span>,
            title: address,
            detail: showBackend && !entry.host ? nameOf(entry.backend) : undefined,
            text: showBackend ? `${address} ${nameOf(entry.backend)}` : address,
            pin: { dim, value: entry.key, backend: entry.backend },
          });
        });
      case 'ip':
        return detail.ips.map((entry) =>
          row(entry.key, entry.count, {
            label: <span className="mono">{entry.key}</span>,
            icon: entry.country ? <CountryFlag code={entry.country} title={countryName(entry.country, locale)} /> : undefined,
            text: `${entry.key} ${entry.country ? countryName(entry.country, locale) : ''}`,
          })
        );
      case 'country':
        return (detail.countries ?? []).map((entry) => {
          const name = entry.key === NO_COUNTRY ? t('Ohne Land') : countryName(entry.key, locale);
          return row(entry.key, entry.count, {
            label: name,
            icon: entry.key === NO_COUNTRY ? undefined : <CountryFlag code={entry.key} />,
            text: `${name} ${entry.key}`,
          });
        });
      case 'status':
        return detail.statusCodes.map((entry) => {
          const name = statusName(entry.key);
          const label = entry.key === '-1' ? t('Keine Antwort') : name ? `${entry.key} ${t(name)}` : entry.key;
          return row(entry.key, entry.count, { label, text: label, color: statusColor(entry.key) });
        });
      case 'method':
        return detail.methods.map((entry) => row(entry.key, entry.count));
    }
  }, [dim, detail, showBackend, locale, nameOf, t]);

  const needle = query.trim().toLowerCase();
  const hits = needle ? rows.filter((entry) => entry.text.toLowerCase().includes(needle)) : rows;
  const left = hits.length - limit;

  return (
    <>
      {rows.length > 8 && (
        <SearchField
          className="sheet__search"
          value={query}
          onChange={(next) => {
            setQuery(next);
            setLimit(PAGE);
          }}
          placeholder={t('Suchen')}
        />
      )}
      <BarList
        items={hits.slice(0, limit)}
        max={rows[0]?.value}
        total={detail.requests}
        share
        onSelect={(key, element) => {
          const hit = rows.find((entry) => entry.key === key);
          if (hit) onSelect(hit.pin, element.querySelector('.viz-bars__label'));
        }}
        emptyText={needle ? t('Nichts gefunden') : t('Keine Daten')}
      />
      {left > 0 && (
        <button type="button" className="btn btn-secondary btn-sm sheet__more" onClick={() => setLimit(limit + PAGE * 5)}>
          {plural(left, { one: '{count} weitere anzeigen', other: '{count} weitere anzeigen' })}
        </button>
      )}
    </>
  );
}

/** Die neuesten Anfragen, eine Zeile je Anfrage. */
function Requests({
  detail,
  nameOf,
  showIp,
  onIp,
}: {
  detail: TrafficDetail;
  nameOf: (backend: string) => string;
  showIp: boolean;
  onIp: (ip: string, from: Element) => void;
}) {
  const { t, plural, locale } = useT();
  const [limit, setLimit] = useState(PAGE);
  const left = detail.entries.length - limit;
  return (
    <>
      <ul className="request-list">
        {detail.entries.slice(0, limit).map((entry, index) => (
          <li key={`${entry.time}-${index}`} style={{ '--i': Math.min(index, 12) } as CSSProperties}>
            <span className={`badge-status ${statusBadge(entry.status)}`}>{entry.status ?? MISSING}</span>
            <span className="request-list__main">
              <span className="mono request-list__path" data-tooltip={`${entry.host ?? ''}${entry.path ?? ''}` || undefined} data-tooltip-cut>
                {[entry.method, `${entry.host ?? ''}${entry.path ?? ''}`].filter(Boolean).join(' ') || MISSING}
              </span>
              <span className="request-list__meta">
                {entry.time && <span>{formatTime(locale, entry.time, true)}</span>}
                {entry.rejection && (
                  <span className="request-list__why">
                    <ShieldAlert size={12} aria-hidden="true" />
                    {t(REJECTION_LABELS[entry.rejection.kind])}
                    {entry.rejection.match && <span className="mono">{entry.rejection.match}</span>}
                  </span>
                )}
                {entry.backend && !ownTargetName(entry.backend) && <span>{nameOf(entry.backend)}</span>}
                {entry.durationMs !== null && <span>{formatMs(locale, entry.durationMs)}</span>}
                {showIp && (
                  <button
                    type="button"
                    className="text-link mono"
                    onClick={(event) => onIp(entry.clientIp, event.currentTarget)}
                    aria-label={t('Einzelheiten zu {name}', { name: entry.clientIp })}
                  >
                    {entry.clientIp}
                  </button>
                )}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {left > 0 && (
        <button type="button" className="btn btn-secondary btn-sm sheet__more" onClick={() => setLimit(limit + PAGE * 5)}>
          {plural(left, { one: '{count} weitere anzeigen', other: '{count} weitere anzeigen' })}
        </button>
      )}
      {left <= 0 && detail.entries.length < detail.requests && (
        <p className="sheet__note">
          {t('Die neuesten {shown} von {total} Anfragen.', {
            shown: formatCount(locale, detail.entries.length),
            total: formatCount(locale, detail.requests),
          })}
        </p>
      )}
    </>
  );
}
