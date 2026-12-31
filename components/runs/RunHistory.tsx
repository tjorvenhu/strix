'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { AccountButton } from '@/components/DetailLinks';
import { useNow } from '@/components/useNow';
import { runDuration } from '@/components/system/format';
import { formatDateTime } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { HaproxyStep, RunStatus } from '@/lib/types';
import RunBadge, { RunToggle } from './RunBadge';
import RunStepList from './RunStepList';

interface HistoryRun {
  $id: string;
  status: RunStatus;
  startedAt: string;
  completedAt: string | null;
  error: string | null;
  steps: HaproxyStep[];
}

export interface HistoryColumn<R> {
  key: string;
  label: string;
  cell: (run: R) => ReactNode;
  /** Zahlen stehen rechtsbündig. */
  numeric?: boolean;
}

interface Props<R extends HistoryRun> {
  /** Der neueste zuerst. */
  runs: R[];
  /** Was diese Art von Lauf außer Zeitpunkt, Status, Dauer und Auslöser zu sagen hat. */
  columns: HistoryColumn<R>[];
  triggeredBy: (run: R) => string;
  /** Die Schritte, die noch kommen, der erste läuft gerade. */
  pending?: (run: R) => readonly string[];
  empty: { icon: ReactNode; title: string; text: string };
}

/**
 * Die Historie von Läufen, für Updates, Sicherung und Abgleich dieselbe: überall dieselben
 * Spalten in derselben Reihenfolge, die Schritte klappen in der Zeile auf.
 *
 * Die Uhr für „Dauer“ steht hier und nicht in der Seite, und sie läuft nur mit einem Lauf: sonst
 * zeichnete sich die ganze Seite jede Sekunde neu.
 */
export default function RunHistory<R extends HistoryRun>({ runs, columns, triggeredBy, pending, empty }: Props<R>) {
  const { t, locale } = useT();
  const now = useNow(runs.some((run) => run.status === 'running') ? 1000 : 0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <>
      <div className="section-header">
        <h2 className="section-title">
          {t('Historie')}
          <span className="section-count">{runs.length}</span>
        </h2>
        <span className="section-hint">{t('Die letzten Läufe, der neueste zuerst.')}</span>
      </div>

      {runs.length === 0 ? (
        <div className="empty-state">
          {empty.icon}
          <h3>{empty.title}</h3>
          <p>{empty.text}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>{t('Zeitpunkt')}</th>
                <th>{t('Status')}</th>
                {columns.map((column) => (
                  <th key={column.key} className={column.numeric ? 'sys-th-num' : undefined}>
                    {column.label}
                  </th>
                ))}
                <th>{t('Dauer')}</th>
                <th>{t('Ausgelöst von')}</th>
                <th aria-label={t('Schritte')} />
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const open = expanded.has(run.$id);
                return (
                  <Fragment key={run.$id}>
                    <tr>
                      <td data-label="primary">
                        <strong>{formatDateTime(locale, run.startedAt)}</strong>
                      </td>
                      <td data-label={t('Status')}>
                        <RunBadge status={run.status} />
                        {run.error && <div className="detail-error">{t(run.error)}</div>}
                      </td>
                      {columns.map((column) => (
                        <td key={column.key} data-label={column.label} className={column.numeric ? 'sys-td-num' : undefined}>
                          {column.cell(run)}
                        </td>
                      ))}
                      <td data-label={t('Dauer')}>
                        <span className="sys-num">{runDuration(run, now)}</span>
                      </td>
                      <td data-label={t('Ausgelöst von')}><AccountButton email={triggeredBy(run)} /></td>
                      <td data-label="actions">
                        <RunToggle open={open} onToggle={() => toggle(run.$id)} />
                      </td>
                    </tr>
                    {open && (
                      <tr className="strix-run-detail">
                        <td colSpan={columns.length + 5} data-label="primary">
                          <RunStepList steps={run.steps} pending={pending?.(run)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
