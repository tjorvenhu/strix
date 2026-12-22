'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import ErrorNote from '@/components/ErrorNote';
import { AlertTriangle, ArrowRightLeft, Globe, Loader2, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useConfirm } from '@/components/ConfirmDialog';
import { SkeletonDetail } from '@/components/Skeleton';
import AddressMoveWizard from '@/components/system/AddressMoveWizard';
import { MOVE_STAGE_LABELS, moveOutcome } from '@/lib/address-move/rules';
import { scopeSlug } from '@/lib/haproxy/config';
import type { ProxyRow } from '@/components/reverse-proxy/types';
import { useT } from '@/lib/i18n/react';
import EnterpriseCard from '@/components/system/EnterpriseCard';
import ExperimentalCard from '@/components/system/ExperimentalCard';
// Nur der Typ: die Datei dahinter erreicht `lib/db`.
import type { SettingsView } from '@/lib/settings';
import type { AddressMoveView } from '@/lib/address-move';

interface SaveResult {
  settings: SettingsView;
  acme: { ok: boolean; detail: string } | null;
  runId: string | null;
}

/**
 * „Allgemein“: unter welcher Adresse Strix steht und was die Installation zeigt.
 * Wie Zertifikate entstehen, steht unter „Zertifikate, Ausstellung“.
 */
export default function GeneralSettingsPage() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t } = useT();

  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState('');
  /** Stand des Umzugs auf eine neue Adresse. Läuft einer, geht der Assistent beim ersten Laden auf. */
  const [moveView, setMoveView] = useState<AddressMoveView | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  /** Das Ziel der Oberfläche. Unter „Ziele“ steht es nicht, bearbeitet wird es von hier aus. */
  const [surfaceHref, setSurfaceHref] = useState<string | null>(null);
  // Nur beim ersten Laden: `closeWizard` lädt neu, und wer das Fenster eines
  // laufenden Umzugs schließt, bekäme es sonst sofort wieder.
  const openRunningMove = useRef(true);
  const [removingUrl, setRemovingUrl] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/settings', { cache: 'no-store' });
      const body = await res.json();
      if (!body.success) throw new Error(body.error);
      setSettings(body.data as SettingsView);
      const moveRes = await apiFetch('/api/settings/address', { cache: 'no-store' });
      const moveBody = await moveRes.json();
      if (!moveBody.success) throw new Error(moveBody.error);
      const next = moveBody.data as AddressMoveView;
      setMoveView(next);
      if (openRunningMove.current && moveOutcome(next.move) === 'running') setWizardOpen(true);
      openRunningMove.current = false;
      const proxies = await apiFetch('/api/haproxy/services').then((r) => r.json()).catch(() => null);
      const surface = (proxies?.data as ProxyRow[] | undefined)?.[0]?.surface;
      setSurfaceHref(
        surface?.scope ? `/reverse-proxy/${scopeSlug(surface.scope)}?dienst=${encodeURIComponent(surface.serviceId)}` : null
      );
      setError('');
    } catch {
      setError(t('Die Einstellungen konnten nicht geladen werden.'));
    }
  }, [apiFetch, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function patch(payload: Record<string, unknown>): Promise<SaveResult> {
    const res = await apiFetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || t('Die Einstellung ließ sich nicht speichern.'));
    return body.data as SaveResult;
  }

  /** Die Adresse entfernen. Ändern geht über den Assistenten (`AddressMoveWizard`). */
  async function removeUrl() {
    if (!settings?.publicUrl) return;
    const confirmed = await confirm({
      title: t('Adresse von Strix entfernen?'),
      message: t(
        'Alle hinterlegten Passkeys werden entfernt, sie sind an die Domain gebunden. Links in schon verschickten Mails zeigen weiter auf die alte Adresse. Das Ziel, über das die bisherige Adresse läuft, lässt sich danach wieder entfernen: geschützt ist immer das Ziel der aktuellen Adresse.'
      ),
      confirmLabel: t('Adresse entfernen'),
      variant: 'danger',
    });
    if (!confirmed) return;

    setRemovingUrl(true);
    try {
      const result = await patch({ publicUrl: null });
      setSettings(result.settings);
      notify({ variant: 'success', message: t('Die Adresse ist entfernt. Mails enthalten keinen Link in die Oberfläche.') });
    } catch (err: unknown) {
      notify({ variant: 'error', message: errorText(err, t('Die Adresse ließ sich nicht speichern.')) });
    } finally {
      setRemovingUrl(false);
    }
  }

  function closeWizard() {
    setWizardOpen(false);
    void load();
  }

  const header = (
    <div className="page-header">
      <div>
        <h1 className="page-title">{t('Allgemein')}</h1>
        <p className="page-subtitle">{t('Adresse von Strix und welche Funktionen zu sehen sind.')}</p>
      </div>
    </div>
  );

  if (!settings) {
    return (
      <>
        {header}
        {error ? <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div> : <SkeletonDetail />}
      </>
    );
  }

  const lastMove = moveView?.move ?? null;
  const failedStage = moveOutcome(lastMove) === 'failed' ? lastMove?.stages.find((stage) => stage.status === 'error') : undefined;

  return (
    <>
      {header}

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      <div className="card sys-block">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Globe size={17} strokeWidth={1.5} />
              {t('Adresse von Strix')}
            </h2>
            <p className="card-subtitle">{t('Steht in den Links der Mails. An ihre Domain sind Passkeys gebunden.')}</p>
          </div>
          <span className={`badge-status ${settings.publicUrl ? 'badge-success' : 'badge-neutral'}`}>
            <span className="dot" />
            {settings.publicUrl ? t('Eingerichtet') : t('Nicht eingerichtet')}
          </span>
        </div>

        <div className="card-body">
          {failedStage && lastMove && (
            <div className="alert alert-danger">
              <span>
                {t('Der Umzug nach {domain} ist nicht durchgelaufen. {stage}: {detail}', {
                  domain: lastMove.domain,
                  stage: t(MOVE_STAGE_LABELS[failedStage.key]),
                  detail: failedStage.detail ? t(failedStage.detail) : t('Der Vorgang nennt keinen Grund.'),
                })}
              </span>
            </div>
          )}

          <div className="strix-address-current">
            {settings.publicUrl ? (
              <a href={settings.publicUrl} className="mono" target="_blank" rel="noreferrer">
                {settings.publicUrl}
              </a>
            ) : (
              <span className="strix-muted">{t('Noch keine Adresse. Strix ist nur über IP und Port erreichbar.')}</span>
            )}
          </div>

          <div className="strix-form-actions">
            <button className="btn btn-primary" type="button" onClick={() => setWizardOpen(true)} disabled={!moveView || removingUrl}>
              <ArrowRightLeft size={16} strokeWidth={1.5} />
              {settings.publicUrl ? t('Adresse ändern') : t('Adresse einrichten')}
            </button>
            {surfaceHref && (
              <Link className="btn btn-secondary" href={surfaceHref}>
                <Pencil size={16} strokeWidth={1.5} />
                {t('Ziel bearbeiten')}
              </Link>
            )}
            {settings.publicUrl && (
              <button className="btn btn-secondary" type="button" onClick={removeUrl} disabled={removingUrl}>
                {removingUrl ? <Loader2 size={16} strokeWidth={1.5} className="spin" /> : <Trash2 size={16} strokeWidth={1.5} />}
                {t('Adresse entfernen')}
              </button>
            )}
          </div>

          <div className="alert alert-warning">
            <AlertTriangle size={16} strokeWidth={1.5} />
            <span>{t('Eine Änderung der Domain entfernt alle hinterlegten Passkeys.')}</span>
          </div>
        </div>
      </div>

      <ExperimentalCard
        enabled={settings.experimental}
        onChange={async (experimental) => {
          const result = await patch({ experimental });
          setSettings(result.settings);
          return result.runId;
        }}
      />

      <EnterpriseCard
        enabled={settings.enterprise}
        onChange={async (enterprise) => setSettings((await patch({ enterprise })).settings)}
      />

      {wizardOpen && moveView && (
        <AddressMoveWizard
          initial={moveView}
          onClose={closeWizard}
          onSavedWithoutMove={(url) => {
            setWizardOpen(false);
            notify({ variant: 'success', message: t('Strix gilt als erreichbar unter {url}.', { url }) });
            void load();
          }}
        />
      )}

    </>
  );
}
