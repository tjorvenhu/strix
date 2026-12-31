'use client';

import { useCallback, useEffect, useState } from 'react';
import { Eye, FileClock, GitCompareArrows, Undo2 } from 'lucide-react';
import RefreshButton from '@/components/RefreshButton';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useConfirm } from '@/components/ConfirmDialog';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { SkeletonTable } from '@/components/Skeleton';
import { usePolling } from '@/components/usePolling';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { openRun, startRun, subscribeRunFinished } from '@/components/runs/runs';
import { MISSING, formatDateTime, msgid, type Message } from '@/lib/i18n';
import { useTargetNames } from './useTargetNames';
import { useT } from '@/lib/i18n/react';
import type { ConfigVersionList, ConfigVersionView } from '@/lib/haproxy/config-versions';
import type { ConfigVersionCause } from '@/lib/types';
import { ACTION_LABELS } from './runLabels';
import VersionDiffDialog from './VersionDiffDialog';

/**
 * Die gespeicherten Fassungen von `haproxy.cfg`: „HAProxy“, Reiter „Fassungen“.
 *
 * „Vorgänge“ unter „Logs“ sagt, was getan wurde. Hier steht, wie die Datei danach
 * aussah, und jeder Stand lässt sich mit heute vergleichen und zurückholen. Die
 * Tabelle ist dieselbe wie dort (`logs-runs`), samt den Karten auf schmalem Platz.
 */

const CAUSE_LABELS: Record<ConfigVersionCause, string> = {
  ...ACTION_LABELS,
  'base-config': msgid('Grundkonfiguration'),
  users: msgid('Benutzer'),
  upgrade: msgid('Update von Strix'),
  sync: msgid('Vom Hauptknoten'),
  manual: msgid('Von Hand geändert'),
  initial: msgid('Erster Stand'),
};

export default function VersionsView() {
  const { apiFetch, session } = useApp();
  const { t, plural, locale } = useT();
  const nameOf = useTargetNames();
  const confirm = useConfirm();
  const restorable = useAllowed()('POST /api/haproxy/versions/x/restore') && session.features?.replica !== true;

  const [list, setList] = useState<ConfigVersionList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<ConfigVersionView | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const res = await apiFetch('/api/haproxy/versions');
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error);
        setList(body.data);
        setError('');
      } catch (err: unknown) {
        setError(errorText(err, t('Die Fassungen konnten nicht geladen werden.')));
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, t]
  );

  useEffect(() => {
    // Wie in `RunsView`: `load` setzt den Zustand erst nach dem Laden.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  usePolling(() => load(true), 30_000);
  // Jeder Vorgang am Proxy kann eine Fassung hinterlassen haben.
  useEffect(
    () =>
      subscribeRunFinished((run) => {
        if (run.kind === 'haproxy' || run.kind === 'sync') load(true);
      }),
    [load]
  );

  const close = useCallback(() => setOpen(null), []);

  async function restore(version: ConfigVersionView) {
    const message = t(
      'Die Konfiguration wird durch die Fassung vom {date} ersetzt. Jede spätere Änderung an Zielen, Weiterleitungen, Gruppen und Einstellungen fällt weg. Der heutige Stand bleibt als Fassung stehen.',
      { date: formatDateTime(locale, version.savedAt) }
    );
    let warned = false;
    // Lässt sich das nicht klären, fragt die Route beim Zurückholen selbst danach.
    const askFirst = async () => {
      const res = await apiFetch(`/api/haproxy/versions/${version.id}`);
      const warning: Message | null = (await res.json()).data?.warning ?? null;
      if (!warning) return {};
      warned = true;
      return { title: t('Verbindung könnte abreißen'), message: `${t(warning)} ${message}`, confirmLabel: t('Trotzdem zurückholen') };
    };
    await confirm({
      title: t('Fassung zurückholen?'),
      message,
      pending: { text: t('Die Fassung wird geprüft…'), result: askFirst().catch(() => ({})) },
      confirmLabel: t('Zurückholen'),
      variant: 'danger',
      failedTitle: t('Zurückholen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/haproxy/versions/${version.id}/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmProxyProtocol: warned }),
        });
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error);
        setOpen(null);
        startRun({ kind: 'haproxy', id: body.data.runId, label: t('Konfiguration') });
      },
    });
  }

  const versions = list?.versions ?? [];

  return (
    <>
      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}
      {list?.changedOutside && (
        <div className="alert alert-info sys-block">
          {t('Die Konfiguration wurde außerhalb von Strix geändert. Vor der nächsten Änderung hält Strix diesen Stand als eigene Fassung fest.')}
        </div>
      )}

      <div className="logs-toolbar">
        <p className="section-hint">
          {t('Frühere Stände der Konfiguration, der neueste oben.')}
          <InfoHint
            text={t(
              'Nach jeder Änderung speichert Strix den Stand, die letzten 50 bleiben. Zertifikate, Fehlerseiten und DNS-Einträge gehören nicht dazu und kommen beim Zurückholen nicht mit.'
            )}
          />
        </p>
        <div className="logs-toolbar-end">
          <RefreshButton busy={loading} onClick={() => void load()} />
        </div>
      </div>

      {!list ? (
        // Nach einem gescheiterten Laden steht nur die Meldung oben.
        error ? null : <SkeletonTable rows={10} />
      ) : versions.length === 0 ? (
        <div className="empty-state">
          <FileClock size={40} />
          <h3>{t('Noch keine Fassung')}</h3>
          <p>{t('Die erste entsteht mit der nächsten Änderung am Reverse-Proxy.')}</p>
        </div>
      ) : (
        <div className="table-wrap logs-table-wrap">
          <table className="table logs-table logs-runs">
            <colgroup>
              <col className="logs-col-when" />
              <col />
              <col />
              <col className="versions-col-state" />
              <col className="versions-col-actions" />
            </colgroup>
            <thead>
              <tr>
                <th>{t('Zeitpunkt')}</th>
                <th>{t('Vorgang')}</th>
                <th>{t('Dienst')}</th>
                <th>{t('Umfang')}</th>
                <th className="logs-end">
                  <span className="sr-only">{t('Aktionen')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {versions.map((version) => (
                <tr key={version.id}>
                  <td data-label={t('Zeitpunkt')}>
                    {formatDateTime(locale, version.savedAt)}
                    {version.firstSavedAt !== version.savedAt && (
                      <div className="detail-sub">
                        {t('Zuerst {date}', { date: formatDateTime(locale, version.firstSavedAt) })}
                      </div>
                    )}
                  </td>
                  <td data-label={t('Vorgang')}>
                    <span>{t(CAUSE_LABELS[version.cause])}</span>
                    {version.by && (
                      <div className="detail-sub" data-tooltip={t('Ausgelöst von')}>
                        {version.by}
                      </div>
                    )}
                  </td>
                  <td data-label={t('Dienst')}>
                    {version.subject ? <strong>{nameOf(version.subject)}</strong> : <span className="strix-muted">{MISSING}</span>}
                  </td>
                  <td data-label={t('Umfang')}>
                    <span>{plural(version.lines, { one: '{count} Zeile', other: '{count} Zeilen' })}</span>
                    <div className="detail-sub mono" data-tooltip={t('Anfang der Prüfsumme (SHA-256)')}>
                      {version.sha256.slice(0, 12)}
                    </div>
                  </td>
                  <td data-label="actions" className="logs-end">
                    <div className="versions-actions">
                      {version.runId && (
                        <button
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tooltip={t('Schritte ansehen')}
                          aria-label={t('Schritte ansehen')}
                          onClick={() => openRun({ kind: 'haproxy', id: version.runId!, details: true })}
                        >
                          <Eye size={16} />
                        </button>
                      )}
                      {version.current ? (
                        <span className="badge-status badge-success">
                          <span className="dot" />
                          {t('Heutiger Stand')}
                        </span>
                      ) : (
                        <>
                          <button className="btn btn-secondary btn-sm" onClick={() => setOpen(version)}>
                            <GitCompareArrows size={14} />
                            {t('Unterschied')}
                          </button>
                          {restorable && (
                            <button className="btn btn-secondary btn-sm" onClick={() => restore(version)}>
                              <Undo2 size={14} />
                              {t('Zurückholen')}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <VersionDiffDialog version={open} onRestore={restorable ? () => restore(open) : null} onClose={close} />
      )}
    </>
  );
}
