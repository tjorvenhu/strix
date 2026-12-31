'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RefreshButton from '@/components/RefreshButton';
import ErrorNote from '@/components/ErrorNote';
import { FileText, Search } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { usePolling } from '@/components/usePolling';
import Select from '@/components/Select';
import { SkeletonTable } from '@/components/Skeleton';
import { AddressButton } from '@/components/reverse-proxy/AddressSheet';
import TrafficSheet, { type TrafficOpening } from '@/components/reverse-proxy/TrafficSheet';
import { useTargetNames } from '@/components/reverse-proxy/useTargetNames';
import type { Dimension } from '@/lib/haproxy/traffic-detail';
import { MISSING, formatBytes, formatCount, formatDate, formatDateTime, formatMs, formatTime, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { statusBadge } from '@/lib/haproxy/traffic-detail';
import SearchField from '@/ui/tool/SearchField';
import {
  LOG_FILTERS,
  LOG_LINE_STEPS,
  DEFAULT_LOG_LINES,
  type HaproxyLogView as LogView,
  type LogEntry,
  type LogFilter,
  type LogLevel,
} from '@/lib/haproxy/log-view';
import { logKeys } from './logKeys';

/**
 * Der Reiter „HAProxy-Log": die letzten Zeilen, die HAProxy selbst
 * geschrieben hat, also jede Anfrage und jede Meldung des Prozesses.
 *
 * `@/lib/haproxy/log-view` ist rein (nur `lib/shell` dahinter), deshalb
 * dürfen die Konstanten von dort hierher. Gelesen wird die Datei in der Route
 * `/api/haproxy/log`.
 *
 * Adresse, Ziel, Seite und Status öffnen dasselbe Fenster wie in der Statistik.
 *
 * Die Seite pollt, solange „Mitlaufen" an ist. Wer eine Zeile liest, schaltet
 * es ab, damit sie nicht unter dem Blick wegrutscht.
 */

const POLL_MS = 10_000;
const SEARCH_DELAY_MS = 350;

const FILTER_LABELS: Record<LogFilter, string> = {
  all: msgid('Alle Zeilen'),
  requests: msgid('Alle Anfragen'),
  '2xx': msgid('2xx: erfolgreich'),
  '3xx': msgid('3xx: Weiterleitung'),
  '4xx': msgid('4xx: Fehler des Clients'),
  '5xx': msgid('5xx: Fehler des Servers'),
  system: msgid('Meldungen von HAProxy'),
  problems: msgid('Nur Warnungen und Fehler'),
};

const LEVEL_LABELS: Record<LogLevel, string> = {
  notice: msgid('Hinweis'),
  warning: msgid('Warnung'),
  alert: msgid('Fehler'),
};

const LEVEL_CLASS: Record<LogLevel, string> = {
  notice: 'badge-neutral',
  warning: 'badge-warning',
  alert: 'badge-danger',
};

/** Die Auswertung zählt eine Seite ohne ihre Parameter. */
const pagePath = (path: string) => path.split('?')[0];

/** Gekürzt auf eine Zeile, der volle Text im Tooltip. */
function Trunc({ value, className }: { value: string; className?: string }) {
  return (
    <span className="logs-tip" data-tooltip={value}>
      <span className={className ? `sys-trunc ${className}` : 'sys-trunc'}>{value}</span>
    </span>
  );
}

export default function HaproxyLogView() {
  const { apiFetch } = useApp();
  const { t, locale } = useT();

  const [log, setLog] = useState<LogView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [filter, setFilter] = useState<LogFilter>('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [lines, setLines] = useState<number>(DEFAULT_LOG_LINES);
  const [live, setLive] = useState(true);

  // Tippen, Filter und Polling können sich überholen. Es zählt die Antwort auf
  // die letzte Anfrage, nicht die, die zuletzt ankommt.
  const requestId = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (quiet = false) => {
      const id = ++requestId.current;
      if (!quiet) setLoading(true);
      try {
        const params = new URLSearchParams({ lines: String(lines), filter });
        if (query) params.set('q', query);
        const res = await apiFetch(`/api/haproxy/log?${params}`);
        const data = await res.json();
        if (id !== requestId.current) return;
        if (data.success) {
          setLog(data.data);
          setError('');
        } else {
          setError(data.error ?? t('Das HAProxy-Log konnte nicht gelesen werden.'));
        }
      } catch {
        if (id === requestId.current) setError(t('Das HAProxy-Log konnte nicht gelesen werden.'));
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [apiFetch, lines, filter, query, t]
  );

  useEffect(() => {
    // Wie in jeder `page.tsx` (dort ist die Regel in eslint.config.mjs aus):
    // `load` setzt den Zustand erst nach dem Laden.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  usePolling(() => (live ? load(true) : undefined), POLL_MS);

  const narrowed = filter !== 'all' || query !== '';
  const nextStep = LOG_LINE_STEPS.find((step) => step > lines);

  return (
    <>
      <div className="logs-toolbar">
        <SearchField value={search} onChange={setSearch} placeholder={t('Im Log suchen…')} label={t('Im Log suchen')} />
        <div className="form-group">
          <label className="form-label" htmlFor="logFilter">{t('Anzeigen')}</label>
          <Select
            id="logFilter"
            value={filter}
            onChange={(value) => setFilter(value)}
            options={LOG_FILTERS.map((value) => ({ value, label: t(FILTER_LABELS[value]) }))}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="logLines">{t('Zeilen')}</label>
          <Select
            id="logLines"
            value={String(lines)}
            onChange={(value) => setLines(Number(value))}
            options={LOG_LINE_STEPS.map((step) => ({
              value: String(step),
              label: t('Die letzten {count}', { count: formatCount(locale, step) }),
            }))}
          />
        </div>
        <div className="logs-toolbar-end">
          <label className="logs-live">
            <span className="toggle-switch">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
              <span className="toggle-slider" />
            </span>
            {t('Mitlaufen')}
          </label>
          <RefreshButton busy={loading} onClick={() => void load()} />
        </div>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      {loading && !log ? (
        <SkeletonTable columns={4} rows={12} />
      ) : log ? (
        <LogBody
          log={log}
          narrowed={narrowed}
          onMore={nextStep ? () => setLines(nextStep) : null}
        />
      ) : null}
    </>
  );
}

function LogBody({
  log,
  narrowed,
  onMore,
}: {
  log: LogView;
  narrowed: boolean;
  onMore: (() => void) | null;
}) {
  const { t, plural, locale } = useT();
  const nameOf = useTargetNames();
  const [opening, setOpening] = useState<TrafficOpening | null>(null);
  const today = formatDate(locale, new Date());
  const keys = useMemo(() => logKeys(log.entries), [log.entries]);
  const open = useCallback(
    (dim: Dimension, value: string, backend?: string) =>
      setOpening({ tab: dim, pin: { dim, value, ...(backend ? { backend } : {}) }, ...(dim === 'ip' ? { pinTab: 'requests' as const } : {}) }),
    []
  );

  if (!log.exists) {
    const reason = !log.follower.started
      ? t('Der Mitschnitt des Logs läuft nicht, und die Datei {file} gibt es nicht. Strix startet den Mitschnitt mit dem Server und liest das Log über die Docker-Engine aus dem HAProxy-Container.', { file: log.file })
      : !log.follower.connected
        ? t('Der Mitschnitt ist nicht mit dem HAProxy-Container verbunden, und die Datei {file} gibt es noch nicht. Läuft HAProxy, und ist die Docker-Engine erreichbar?', { file: log.file })
        : t('Der Mitschnitt ist verbunden, HAProxy hat aber noch keine Zeile geschrieben. Die Datei {file} entsteht mit der ersten Zeile.', { file: log.file });
    return (
      <div className="empty-state">
        <FileText size={40} />
        <h3>{t('Kein HAProxy-Log')}</h3>
        <p>{reason}</p>
      </div>
    );
  }

  return (
    <>
      {!log.follower.connected && (
        <div className="alert alert-warning sys-block">
          {log.follower.started
            ? t('Der Mitschnitt ist gerade nicht mit dem HAProxy-Container verbunden. Die Zeilen unten sind der letzte Stand der Datei. Neue kommen erst wieder an, wenn er sich verbunden hat.')
            : t('Der Mitschnitt läuft nicht. Die Zeilen unten sind der letzte Stand der Datei, neue kommen nicht hinzu.')}
        </div>
      )}

      <div className="logs-meta">
        <span className={`badge-status ${log.follower.connected ? 'badge-success' : 'badge-warning'}`}>
          <span className="dot" />
          {log.follower.connected ? t('Mitschnitt verbunden') : t('Mitschnitt getrennt')}
        </span>
        <span>
          <span className="mono">{log.file}</span>
          {log.size !== null && <> · {formatBytes(locale, log.size)}</>}
        </span>
        <span>
          {narrowed
            ? plural(
                log.matched,
                {
                  one: 'Ein Treffer in den letzten {scanned} Zeilen',
                  other: '{count} Treffer in den letzten {scanned} Zeilen',
                },
                { scanned: formatCount(locale, log.scanned) }
              )
            : plural(log.scanned, { one: 'Die letzte Zeile', other: 'Die letzten {count} Zeilen' })}
        </span>
        {log.modifiedAt && (
          <span>{t('Zuletzt geschrieben: {time}', { time: formatDateTime(locale, log.modifiedAt) })}</span>
        )}
      </div>

      {log.scanned === 0 ? (
        <div className="empty-state">
          <FileText size={40} />
          <h3>{t('Das Log ist leer')}</h3>
          <p>{t('Die Datei {file} ist da, enthält aber noch keine Zeile.', { file: log.file })}</p>
        </div>
      ) : log.entries.length === 0 ? (
        <div className="empty-state">
          <Search size={40} />
          <h3>{t('Keine passende Zeile')}</h3>
          <p>
            {t('In den letzten {scanned} Zeilen passt keine zu Suche und Filter.', {
              scanned: formatCount(locale, log.scanned),
            })}
          </p>
        </div>
      ) : (
        <>
          <div className="table-wrap logs-table-wrap">
            <table className="table logs-table logs-runs">
              <colgroup>
                <col className="logs-col-time" />
                <col className="logs-col-client" />
                <col className="logs-col-flow" />
                <col />
                <col className="logs-col-code" />
                <col className="logs-col-duration" />
              </colgroup>
              <thead>
                <tr>
                  <th>{t('Zeit')}</th>
                  <th>{t('Client')}</th>
                  <th>{t('Ziel')}</th>
                  <th>{t('Anfrage')}</th>
                  <th>{t('Status')}</th>
                  <th className="logs-end">{t('Dauer')}</th>
                </tr>
              </thead>
              <tbody>
                {log.entries.map((entry, index) => (
                  <LogRow key={keys[index]} entry={entry} today={today} nameOf={nameOf} onOpen={open} />
                ))}
              </tbody>
            </table>
          </div>
          {opening && <TrafficSheet nameOf={nameOf} scope="" opening={opening} onClose={() => setOpening(null)} />}

          {onMore && log.scanned >= log.limit && (
            <div className="logs-more">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onMore}>
                {t('Mehr laden')}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function TimeCell({ time, today }: { time: string | null; today: string }) {
  const { t, locale } = useT();
  if (!time) {
    return (
      <td data-label={t('Zeit')}>
        <span className="strix-muted">{MISSING}</span>
      </td>
    );
  }
  const day = formatDate(locale, time);
  return (
    <td data-label={t('Zeit')}>
      <span className="logs-tip" data-tooltip={formatDateTime(locale, time)}>
        {formatTime(locale, time, true)}
      </span>
      {day !== today && <div className="detail-sub">{day}</div>}
    </td>
  );
}

/** Ein Eintrag kommt mit jedem Takt als neues Objekt. Sein Schlüssel trägt schon die ganze Zeile. */
const sameRow = (before: LogRowProps, after: LogRowProps) =>
  before.entry.time === after.entry.time &&
  before.entry.text === after.entry.text &&
  before.today === after.today &&
  before.nameOf === after.nameOf &&
  before.onOpen === after.onOpen;

interface LogRowProps {
  entry: LogEntry;
  /** Der heutige Tag, wie er dasteht: an Zeilen von heute fehlt das Datum. */
  today: string;
  nameOf: (backend: string) => string;
  onOpen: (dim: Dimension, value: string, backend?: string) => void;
}

/** Memoisiert: mit jedem Takt kommt die ganze Liste neu, die meisten Zeilen darin sind die alten. */
const LogRow = memo(function LogRow({
  entry,
  today,
  nameOf,
  onOpen,
}: LogRowProps) {
  const { t, locale } = useT();
  if (entry.kind === 'system' || entry.kind === 'raw') {
    return (
      <tr>
        <TimeCell time={entry.time} today={today} />
        <td colSpan={5} data-label={t('Meldung')}>
          <div className="logs-message">
            <span className={`badge-status ${entry.kind === 'system' ? LEVEL_CLASS[entry.level] : 'badge-neutral'}`}>
              {entry.kind === 'system' ? t(LEVEL_LABELS[entry.level]) : t('Meldung')}
            </span>
            <span className="mono">{entry.kind === 'system' ? entry.message : entry.text}</span>
          </div>
        </td>
      </tr>
    );
  }

  const flow =
    entry.kind === 'connection'
      ? entry.frontend
      : `${entry.frontend} → ${entry.backend ?? MISSING}${entry.server ? `/${entry.server}` : ''}`;

  const backend = entry.kind === 'connection' ? null : entry.backend;
  const page = entry.kind === 'request' ? entry.path : null;

  return (
    <tr>
      <TimeCell time={entry.time} today={today} />
      <td data-label={t('Client')}>
        <AddressButton ip={entry.clientIp} onOpen={(ip) => onOpen('ip', ip)} />
      </td>
      <td data-label={t('Ziel')}>
        {backend ? (
          <button type="button" className="address-link logs-tip" data-tooltip={flow} onClick={() => onOpen('backend', backend)}>
            <span className="sys-trunc">{nameOf(backend)}</span>
          </button>
        ) : (
          <Trunc value={flow} />
        )}
      </td>
      <td data-label={t('Anfrage')}>
        {entry.kind === 'request' ? (
          <span className="logs-tip" data-tooltip={entry.text}>
            <span className="sys-trunc">
              {entry.method && <span className="logs-method">{entry.method}</span>}
              {page === null ? (
                MISSING
              ) : (
                <button type="button" className="address-link is-inline" onClick={() => onOpen('path', pagePath(page), backend ?? undefined)}>
                  {`${entry.host ?? ''}${page}`}
                </button>
              )}
            </span>
          </span>
        ) : entry.kind === 'tcp' ? (
          <span className="logs-tip" data-tooltip={entry.text}>
            <span className="sys-trunc">
              <span className="logs-method">TCP</span>
              {entry.bytes !== null ? formatBytes(locale, entry.bytes) : MISSING}
            </span>
          </span>
        ) : (
          <Trunc value={entry.message} />
        )}
      </td>
      <td data-label={t('Status')}>
        {entry.kind === 'request' && entry.status !== null ? (
          <button
            type="button"
            className={`badge-status logs-status ${statusBadge(entry.status)}`}
            onClick={() => onOpen('status', String(entry.status))}
          >
            {entry.status}
          </button>
        ) : entry.kind === 'connection' ? (
          <span className="badge-status badge-danger">{t('Fehler')}</span>
        ) : (
          <span className="strix-muted">{MISSING}</span>
        )}
      </td>
      <td data-label={t('Dauer')} className="logs-end">
        {entry.kind !== 'connection' && entry.durationMs !== null ? (
          formatMs(locale, entry.durationMs)
        ) : (
          <span className="strix-muted">{MISSING}</span>
        )}
      </td>
    </tr>
  );
}, sameRow);
