'use client';

import { useCallback, useState } from 'react';
import { ExternalLink, Loader2, Palette, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import { errorText } from '@/components/errorText';
import { startRun } from '@/components/runs/runs';
import SwitchRow from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';
import { useAllowed } from '@/components/useAllowed';
import { useMountedLoad } from '@/components/useMountedLoad';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { PortalOverview } from '@/lib/portal/actions';
import type { PortalNames } from '@/lib/portal/names';
import KvRow from '@/ui/tool/KvRow';
import Link from '@/ui/tool/Link';
import { usePortalDurations } from './durations';

const CAPTURED: Record<PortalNames['state'], string> = {
  complete: msgid('IPv4 und IPv6'),
  // Der Server hat selbst nur eines davon, dann kommt jeder über dasselbe.
  single: msgid('Jede Adresse'),
  missing: msgid('Nur eine von beiden'),
  unknown: msgid('Unbekannt'),
};

/** Die Portalseite selbst: Adresse, an und aus, Dauer, und ob sie IPv4 und IPv6 erfasst. */
export default function PortalCard({
  portal,
  page,
  busy,
  onStarted,
  onEdit,
}: {
  portal: PortalOverview;
  page: NonNullable<PortalOverview['page']>;
  /** Ein Vorgang an der Seite läuft noch. */
  busy: boolean;
  onStarted: (runId: string) => void;
  onEdit: () => void;
}) {
  const { apiFetch } = useApp();
  const manage = useAllowed()('PATCH /api/haproxy/portal');
  const confirm = useConfirm();
  const { t } = useT();
  const duration = usePortalDurations().find((option) => option.value === String(portal.minutes))?.label;
  const closed = portal.entries.filter((entry) => entry.only).map((entry) => entry.name);

  async function change(method: 'PATCH' | 'DELETE', body: object): Promise<void> {
    const res = await apiFetch('/api/haproxy/portal', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (!data.data.runId) return;
    startRun({ kind: 'haproxy', id: data.data.runId, label: t('Captive Portal') });
    onStarted(data.data.runId);
  }

  /** Was danach zu ist, steht in der Rückfrage: niemand soll sich über einen verschlossenen Port wundern. */
  const consequence =
    closed.length > 0
      ? t('Danach kommt hier niemand mehr durch: {names}. Alle Freischaltungen enden, laufende TCP-Verbindungen darüber werden getrennt.', { names: closed.join(', ') })
      : t('Alle Freischaltungen enden, laufende TCP-Verbindungen darüber werden getrennt.');

  const turnOff = () =>
    confirm({
      title: t('Captive Portal ausschalten?'),
      message: consequence,
      confirmLabel: t('Ausschalten'),
      variant: 'danger',
      failedTitle: t('Ausschalten fehlgeschlagen'),
      onConfirm: () => change('PATCH', { on: false }),
    });
  const turnOn = () =>
    confirm({
      title: t('Captive Portal einschalten?'),
      message: t('Die Seite unter {domain} ist danach wieder für alle erreichbar.', { domain: page.domain }),
      confirmLabel: t('Einschalten'),
      failedTitle: t('Einschalten fehlgeschlagen'),
      onConfirm: () => change('PATCH', { on: true }),
    });
  const remove = () =>
    confirm({
      title: t('Captive Portal entfernen?'),
      message: `${consequence} ${t('Zertifikat und DNS-Einträge der Seite gehen mit.')}`,
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: () => change('DELETE', {}),
    });

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">{t('Portalseite')}</h2>
        {busy ? (
          <Loader2 size={16} className="spin" />
        ) : (
          <span className={`badge-status ${page.paused ? 'badge-neutral' : 'badge-success'}`}>
            <span className="dot" />
            {t(page.paused ? 'Aus' : 'An')}
          </span>
        )}
      </div>
      <div className="card-body">
        <SwitchRow
          label={t('Captive Portal')}
          hint={t(page.paused ? 'Niemand kommt darüber durch.' : 'Anmelden schaltet den Anschluss frei.')}
          checked={!page.paused}
          disabled={!manage || busy || !page.editable}
          onChange={(on) => void (on ? turnOn() : turnOff())}
        />
        <dl className="dash-kv">
          <KvRow
            label={t('Adresse')}
            value={
              page.paused ? (
                page.domain
              ) : (
                <a href={`https://${page.domain}`} target="_blank" rel="noreferrer" className="address-link">
                  {page.domain} <ExternalLink size={13} aria-hidden="true" />
                </a>
              )
            }
          />
          <KvRow label={t('Dauer')} value={duration} />
          <PortalNamesRow key={`${page.domain}|${page.hosts.join()}`} busy={busy} onStarted={onStarted} />
        </dl>
        {!page.editable && <div className="alert alert-warning">{t('Das Ziel der Seite wurde von Hand geändert. Hier lässt es sich nur noch ansehen.')}</div>}
        {manage && (
          <div className="strix-form-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onEdit} disabled={busy || !page.editable}>
              <Pencil size={14} />
              {t('Bearbeiten')}
            </button>
            <Link className="btn btn-secondary btn-sm" href="/captive-portal/gestaltung">
              <Palette size={14} />
              {t('Gestalten')}
            </Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void remove()} disabled={busy}>
              <Trash2 size={14} />
              {t('Entfernen')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * IPv4 und IPv6. Wer beides hat, kommt mit dem Browser über das eine und mit SSH vielleicht über das
 * andere. Nachgesehen wird im DNS, deshalb erst, wenn die Karte schon steht.
 */
function PortalNamesRow({ busy, onStarted }: { busy: boolean; onStarted: (runId: string) => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const manage = useAllowed()('POST /api/haproxy/portal/names');
  const { t } = useT();
  const [names, setNames] = useState<PortalNames | null>(null);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    const data = await apiFetch('/api/haproxy/portal/names').then((res) => res.json()).catch(() => null);
    setNames(data?.success ? data.data : { state: 'unknown', records: [], managed: false });
  }, [apiFetch]);
  useMountedLoad(load);

  async function extend() {
    setWorking(true);
    try {
      const res = await apiFetch('/api/haproxy/portal/names', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (data.data.runId) {
        startRun({ kind: 'haproxy', id: data.data.runId, label: t('Captive Portal') });
        onStarted(data.data.runId);
      } else {
        await load();
      }
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Einrichten fehlgeschlagen'), message: errorText(err, t('Die beiden Namen ließen sich nicht einrichten.')) });
    } finally {
      setWorking(false);
    }
  }

  const missing = names?.state === 'missing';
  const open = names?.records.filter((record) => !record.ready) ?? [];
  return (
    <>
      <KvRow
        label={t('Erfasst')}
        hint={t(
          'Wer IPv4 und IPv6 hat, kommt mit dem Browser vielleicht über das eine und mit SSH über das andere. Über zwei weitere Namen, einen je Art, sieht die Portalseite beide Adressen.'
        )}
        value={names === null ? '…' : t(CAPTURED[names.state])}
        tone={names?.state === 'unknown' ? 'muted' : undefined}
      />
      {missing && (
        <div className="alert alert-warning portal-names">
          <span>
            {names.managed
              ? t('Wer IPv4 und IPv6 hat, wird nur mit einer Adresse freigeschaltet. Strix kann das selbst einrichten.')
              : t('Wer IPv4 und IPv6 hat, wird nur mit einer Adresse freigeschaltet. Dafür fehlen diese DNS-Einträge:')}
          </span>
          {!names.managed && (
            <ul>
              {open.map((record) => (
                <li key={record.host} className="mono">{`${record.host} ${record.type} ${record.address}`}</li>
              ))}
            </ul>
          )}
          {manage && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void extend()} disabled={busy || working}>
              {working && <Loader2 size={14} className="spin" />}
              {t(names.managed || open.length === 0 ? 'Einrichten' : 'Prüfen')}
            </button>
          )}
        </div>
      )}
    </>
  );
}
