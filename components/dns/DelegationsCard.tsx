'use client';

import { useCallback, useState } from 'react';
import { ChevronRight, Loader2, Plus, Signpost, Trash2 } from 'lucide-react';
import ErrorNote from '@/components/ErrorNote';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { useSend } from '@/components/useSend';
import { useMountedLoad } from '@/components/useMountedLoad';
import { SkeletonRows } from '@/components/Skeleton';
import { InfoHint } from '@/ui/primitives/InfoHint';
import type { DelegationState, DelegationView } from '@/lib/dns/delegation-rules';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import DelegationForm from './DelegationForm';
import DelegationRecord from './DelegationRecord';

const BADGE: Record<DelegationState, { className: string; label: string }> = {
  ok: { className: 'badge-status badge-success', label: msgid('Eintrag stimmt') },
  missing: { className: 'badge-status badge-warning', label: msgid('Eintrag fehlt') },
  wrong: { className: 'badge-status badge-danger', label: msgid('Eintrag falsch') },
  blocked: { className: 'badge-status badge-danger', label: msgid('Eintrag falsch') },
  target: { className: 'badge-status badge-danger', label: msgid('Ziel gestört') },
  unknown: { className: 'badge-status badge-neutral', label: msgid('Unbekannt') },
};

/**
 * Der Weg zu Zertifikaten für Domains, bei deren Anbieter Strix keinen Zugang hat. Steht unter
 * den Zugangsdaten auf „Zertifikate, Ausstellung“. Beim Laden sieht die Route nach, ob jeder
 * Eintrag noch steht: ein gelöschter fiele sonst erst bei der nächsten Erneuerung auf.
 */
export default function DelegationsCard() {
  const send = useSend();
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t } = useT();
  const [rows, setRows] = useState<DelegationView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  /** Aufgeklappt: der Eintrag zum Kopieren. */
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await send<DelegationView[]>('/api/dns/delegations', { method: 'GET' }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [send]);
  useMountedLoad(load);

  const replace = (next: DelegationView) =>
    setRows((before) => [...(before ?? []).filter((row) => row.id !== next.id), next].sort((a, b) => a.domain.localeCompare(b.domain)));

  async function remove(row: DelegationView) {
    setRemoving(row.id);
    await confirm({
      title: t('CNAME-Weg für {domain} entfernen?', { domain: row.domain }),
      message: t(
        'Zertifikate für {domain} und *.{domain}, die darüber ausgestellt sind, lassen sich danach nicht mehr erneuern. Den Eintrag bei Ihrem Anbieter entfernen Sie selbst.',
        { domain: row.domain }
      ),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        await send(`/api/dns/delegations/${row.id}`, { method: 'DELETE' });
        setRows((before) => (before ?? []).filter((entry) => entry.id !== row.id));
        notify({ variant: 'success', message: t('Der CNAME-Weg für {domain} ist entfernt.', { domain: row.domain }) });
      },
    });
    setRemoving(null);
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <Signpost size={17} />
            {t('Zertifikate über einen CNAME-Eintrag')}
            <InfoHint
              text={t(
                'Sie legen beim Anbieter der Domain einmal einen CNAME an. Er zeigt an eine Stelle, die Strix ändern darf, und dort beweist Strix bei jedem Zertifikat, dass die Domain Ihnen gehört. Einen Zugang zum Anbieter braucht es nicht.'
              )}
            />
          </h2>
          <p className="card-subtitle">{t('Für Domains, bei deren Anbieter Strix keinen Zugang hat.')}</p>
        </div>
        {!adding && rows !== null && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}>
            <Plus size={14} />
            {t('Hinzufügen')}
          </button>
        )}
      </div>

      <div className="card-body strix-access">
        {rows === null &&
          (failed ? <div className="alert alert-danger"><ErrorNote text={t('Die CNAME-Wege konnten nicht geladen werden.')} /></div> : <SkeletonRows count={1} />)}
        {rows?.length === 0 && !adding && <p className="form-hint">{t('Noch kein CNAME-Weg eingerichtet.')}</p>}

        {rows !== null && rows.length > 0 && (
          <div className="strix-download-list">
            {rows.map((row) => (
              <div key={row.id} className="strix-delegation">
                <div className="strix-download">
                  <div>
                    <strong>{row.domain}</strong>
                    <span>
                      {row.server
                        ? t('Über den acme-dns-Server {server}', { server: row.server.replace(/^https:\/\//, '') })
                        : t('Über eine angebundene Zone')}
                    </span>
                  </div>
                  <span className={BADGE[row.state].className}>{t(BADGE[row.state].label)}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-expanded={open === row.id}
                    onClick={() => setOpen(open === row.id ? null : row.id)}
                  >
                    <ChevronRight size={14} />
                    {t('Eintrag ansehen')}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={removing === row.id} onClick={() => void remove(row)}>
                    {removing === row.id ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                    {t('Entfernen')}
                  </button>
                </div>
                {open === row.id && <DelegationRecord view={row} send={send} onChecked={replace} />}
              </div>
            ))}
          </div>
        )}

        {adding && (
          <>
            <DelegationForm
              send={send}
              idPrefix="delegation"
              onCreated={(view) => {
                replace(view);
                setAdding(false);
                setOpen(view.id);
              }}
            />
            <button type="button" className="btn btn-ghost btn-sm strix-delegation-action" onClick={() => setAdding(false)}>
              {t('Abbrechen')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
