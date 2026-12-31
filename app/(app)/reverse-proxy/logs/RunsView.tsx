'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AccountButton } from '@/components/DetailLinks';
import { useTargetNames } from '@/components/reverse-proxy/useTargetNames';
import { targetHref } from '@/lib/haproxy/target-links';
import Link from '@/ui/tool/Link';
import RefreshButton from '@/components/RefreshButton';
import ErrorNote from '@/components/ErrorNote';
import {
  ScrollText, Eye, Plus, Pencil, Trash2, Settings2, FolderPlus,
  FolderMinus, Cable, ShieldCheck, FileInput, Undo2, PackageOpen, ArrowLeftRight,
} from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { usePolling } from '@/components/usePolling';
import { openRun, subscribeRunFinished } from '@/components/runs/runs';
import { errorText } from '@/components/errorText';
import Select from '@/components/Select';
import { ACTION_LABELS } from '@/components/reverse-proxy/runLabels';
import type { HaproxyAction, HaproxyStep, RunStatus } from '@/lib/types';
import { SkeletonTable } from '@/components/Skeleton';
import { MISSING, formatDateTime } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import Pager from '@/ui/tool/Pager';
import RunBadge from '@/components/runs/RunBadge';
import { RUN_STATUS_LABELS, formatClock } from '@/components/system/format';

/**
 * Was am Reverse-Proxy verändert wurde: der Reiter „Vorgänge".
 *
 * Die einzige Historie, die es dafür gibt. Die Zielliste daneben liest bei
 * jedem Aufruf `/etc/haproxy/haproxy.cfg` und zeigt damit den Stand von jetzt —
 * eine Weiche, die gestern gelöscht wurde, steht dort naturgemäß nicht mehr,
 * und dass sie je existiert hat, sagt danach nichts außer diesen Zeilen.
 * Deshalb tragen sie Domains und Ziele mit: nachschlagen ließe sich genau das
 * nicht mehr, worum es geht.
 *
 * Tabelle und keine Karten: hier wird verglichen und gefiltert, und ein Proxy
 * mit vierzig Diensten produziert im Jahr mehr Zeilen, als eine Kartenwand
 * trägt. Auf schmalem Platz wird jede Zeile trotzdem zur Karte
 * (`app/logs.css`): eine Tabelle, die seitlich scrollt, versteckt genau die
 * Spalte, nach der man sucht.
 */

interface RunView {
  $id: string;
  serverId: string;
  serverName: string;
  action: HaproxyAction;
  serviceId: string;
  renamedTo: string | null;
  domains: string | null;
  targets: string | null;
  status: RunStatus;
  startedAt: string;
  completedAt: string | null;
  duration: number | null;
  steps: HaproxyStep[];
  error: string | null;
  triggeredBy: string | null;
}

const ACTION_ICONS: Record<HaproxyAction, React.ReactNode> = {
  create: <Plus size={14} />,
  update: <Pencil size={14} />,
  delete: <Trash2 size={14} />,
  settings: <Settings2 size={14} />,
  'scope-add': <FolderPlus size={14} />,
  'scope-remove': <FolderMinus size={14} />,
  'stream-create': <Cable size={14} />,
  'stream-update': <Cable size={14} />,
  'stream-delete': <Cable size={14} />,
  certificate: <ShieldCheck size={14} />,
  import: <FileInput size={14} />,
  'version-restore': <Undo2 size={14} />,
  takeover: <PackageOpen size={14} />,
  'trial-end': <ArrowLeftRight size={14} />,
};

const PAGE_SIZE = 25;

/**
 * Eine Liste von Domains oder Zielen, wie der Lauf sie gespeichert hat
 * (`a, b, c`). Je Eintrag eine Zeile, gekürzt statt mitten in der Adresse
 * umgebrochen, höchstens zwei; die ganze Liste steht im Tooltip.
 */
const LIST_ROWS = 2;

/** `single`: der Name einer TCP-Weiterleitung, in dem ein Komma nichts trennt. */
function ItemList({ value, single = false, href }: { value: string | null; single?: boolean; /** Wohin jeder Eintrag führt. */ href?: string }) {
  const { t } = useT();
  if (!value) return <span className="strix-muted">{MISSING}</span>;
  const items = single ? [value] : value.split(/,\s*/).filter(Boolean);
  const rest = items.length - LIST_ROWS;
  return (
    <span className="logs-tip" data-tooltip={items.join('\n')}>
      {items.slice(0, LIST_ROWS).map((item, index) => (
        <span key={index} className="sys-trunc">
          {href ? <Link className="address-link is-inline" href={href}>{item}</Link> : item}
        </span>
      ))}
      {rest > 0 && <span className="detail-sub">{t('{count} weitere', { count: rest })}</span>}
    </span>
  );
}

export default function RunsView() {
  const { apiFetch } = useApp();
  const { t, locale } = useT();
  // Nur Ziele, die es noch gibt, haben hier einen anderen Namen als ihre Kennung.
  const nameOf = useTargetNames();

  const [runs, setRuns] = useState<RunView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [actionFilter, setActionFilter] = useState('');
  // `?status=error`: die Kennzahl der Übersicht führt gleich zu dem, was sie zählt.
  const wantedStatus = useSearchParams().get('status') ?? '';
  const [statusFilter, setStatusFilter] = useState(Object.hasOwn(RUN_STATUS_LABELS, wantedStatus) ? wantedStatus : '');
  const [page, setPage] = useState(0);

  // Filter, Blättern und Polling können sich überholen: es zählt die Antwort auf die letzte Anfrage.
  const requestId = useRef(0);

  const load = useCallback(
    async (quiet = false) => {
      const id = ++requestId.current;
      if (!quiet) setLoading(true);
      try {
        const params = new URLSearchParams({
          limit: String(PAGE_SIZE),
          offset: String(page * PAGE_SIZE),
        });
        if (actionFilter) params.set('action', actionFilter);
        if (statusFilter) params.set('status', statusFilter);

        const res = await apiFetch(`/api/haproxy/runs?${params}`);
        const data = await res.json();
        if (id !== requestId.current) return;
        if (!res.ok || !data.success) throw new Error(data.error);
        setRuns(data.data);
        setError('');
      } catch (err: unknown) {
        if (id === requestId.current) setError(errorText(err, t('Die Vorgänge konnten nicht geladen werden.')));
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [apiFetch, actionFilter, statusFilter, page, t]
  );

  useEffect(() => {
    // Wie in jeder `page.tsx` (dort ist die Regel in eslint.config.mjs aus):
    // `load` setzt den Zustand erst nach dem Laden.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Ein laufender Vorgang schreibt hierhin, während die Seite offen ist.
  usePolling(() => load(true), 20_000);

  // Das Fenster eines Laufs hat sein Ende gesehen: die Zeile gleich nachziehen.
  useEffect(
    () =>
      subscribeRunFinished((run) => {
        if (run.kind === 'haproxy') load(true);
      }),
    [load]
  );

  return (
    <>
      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      <div className="logs-toolbar">
        <div className="form-group">
          <label className="form-label" htmlFor="filterAction">{t('Vorgang')}</label>
          <Select
            id="filterAction"
            value={actionFilter}
            onChange={(v) => {
              setActionFilter(v);
              setPage(0);
            }}
            /* Aus derselben Karte wie die Etiketten in der Tabelle: zwei Listen
               für dieselben Wörter wären zwei, von denen eine einen neuen
               Vorgang nicht kennt — und der Filter zeigte ihn dann nie an. */
            options={[
              { value: '', label: t('Alle Vorgänge') },
              ...(Object.keys(ACTION_LABELS) as HaproxyAction[]).map((action) => ({
                value: action,
                label: t(ACTION_LABELS[action]),
              })),
            ]}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="filterStatus">{t('Status')}</label>
          <Select
            id="filterStatus"
            value={statusFilter}
            onChange={(v) => {
              setStatusFilter(v);
              setPage(0);
              // Sonst stellte ein Neuladen den Filter aus der Adresse wieder ein.
              if (wantedStatus) window.history.replaceState(null, '', '/reverse-proxy/logs');
            }}
            options={[
              { value: '', label: t('Alle Status') },
              ...(Object.keys(RUN_STATUS_LABELS) as RunStatus[]).map((status) => ({
                value: status,
                label: t(RUN_STATUS_LABELS[status]),
              })),
            ]}
          />
        </div>
        <div className="logs-toolbar-end">
          {/* Nicht onClick={load}: der Klick würde sein MouseEvent als `quiet`
              übergeben und den Ladezustand unterdrücken, den der Knopf zeigt. */}
          <RefreshButton busy={loading} onClick={() => void load()} />
        </div>
      </div>

      {loading && runs.length === 0 ? (
        <SkeletonTable columns={6} rows={10} />
      ) : runs.length === 0 ? (
        // Nach einem gescheiterten Laden steht nur die Meldung oben: ob es Einträge gibt, ist dann unbekannt.
        error ? null : page > 0 ? (
          /* „Weiter“ kennt die Gesamtzahl nicht: ist sie ein Vielfaches der
             Seitengröße, führt der Knopf auf eine leere Seite. */
          <div className="empty-state">
            <ScrollText size={40} />
            <h3>{t('Keine weiteren Vorgänge')}</h3>
            <p>{t('Die Einträge enden auf einer früheren Seite.')}</p>
          </div>
        ) : (
          <div className="empty-state">
            <ScrollText size={40} />
            <h3>{t('Keine Vorgänge')}</h3>
            <p>
              {actionFilter || statusFilter
                ? t('Für diesen Filter gibt es keine Einträge.')
                : t('Sobald ein Ziel angelegt, geändert oder entfernt wurde, steht der Vorgang hier.')}
            </p>
          </div>
        )
      ) : (
        <div className="table-wrap logs-table-wrap">
          <table className="table logs-table logs-runs">
            {/* „Ausgelöst von" steht unter dem Vorgang und die Dauer unter dem
                Zeitpunkt: neun Spalten passten neben der Seitenleiste nur mit
                seitlichem Scrollen in die Breite. */}
            <colgroup>
              <col className="logs-col-when" />
              <col className="logs-col-action" />
              <col />
              <col />
              <col className="logs-col-status" />
              <col className="logs-col-details" />
            </colgroup>
            <thead>
              <tr>
                <th>{t('Zeitpunkt')}</th>
                <th>{t('Vorgang')}</th>
                <th>{t('Ziel')}</th>
                <th>{t('Leitet an')}</th>
                <th>{t('Status')}</th>
                <th className="logs-end">
                  <span className="sr-only">{t('Details')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.$id}>
                  <td data-label={t('Zeitpunkt')}>
                    {formatDateTime(locale, run.startedAt)}
                    <div className="detail-sub">
                      {t('Dauer')}: {run.duration === null ? MISSING : formatClock(run.duration * 1000)}
                    </div>
                  </td>
                  <td data-label={t('Vorgang')}>
                    <span className="logs-action">
                      {ACTION_ICONS[run.action]}
                      {t(ACTION_LABELS[run.action])}
                    </span>
                    {run.triggeredBy && (
                      <div className="detail-sub" data-tooltip={t('Ausgelöst von')}>
                        <AccountButton email={run.triggeredBy} />
                      </div>
                    )}
                  </td>
                  <td data-label={t('Ziel')}>
                    {/* Die Kennung steht nur, wo es keine Domain gibt: eine Gruppe, ein Port, eine Einstellung. */}
                    {run.domains ? <ItemList value={run.domains} single={run.action.startsWith('stream-')} href={nameOf(run.serviceId) === run.serviceId ? undefined : targetHref(run.serviceId)} /> : <strong>{run.serviceId}</strong>}
                    {!run.domains && run.renamedTo && <div className="detail-sub">→ {run.renamedTo}</div>}
                  </td>
                  <td data-label={t('Leitet an')}>
                    <ItemList value={run.targets} />
                  </td>
                  <td data-label={t('Status')}>
                    <RunBadge status={run.status} />
                  </td>
                  <td data-label="actions" className="logs-end">
                    <button
                      className="btn btn-ghost btn-icon btn-sm"
                      data-tooltip={t('Schritte ansehen')}
                      data-tooltip-pos="left"
                      aria-label={t('Schritte ansehen')}
                      onClick={() => openRun({ kind: 'haproxy', id: run.$id, details: true })}
                    >
                      <Eye size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Außerhalb der Tabelle: von einer leeren Seite hinter der ersten führt nur „Zurück“ wieder weg. */}
      {(runs.length > 0 || page > 0) && (
        <Pager
          page={page + 1}
          onBack={page > 0 ? () => setPage((p) => p - 1) : undefined}
          onNext={runs.length === PAGE_SIZE ? () => setPage((p) => p + 1) : undefined}
        />
      )}
    </>
  );
}
