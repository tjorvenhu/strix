'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Fingerprint, FlaskConical, Pencil, Trash2, X } from 'lucide-react';
import Link from '@/ui/tool/Link';
import { Overlay } from '@/ui/tool/Overlay';
import KvRow from '@/ui/tool/KvRow';
import { InfoHint } from '@/ui/primitives/InfoHint';
import AccessLock from '@/components/AccessLock';
import SaveButton from '@/components/SaveButton';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useAllowed } from '@/components/useAllowed';
import { LOGIN_PROBLEMS, PROVIDER_KIND_INFO, isLoginProblem } from '@/lib/auth/oidc/rules';
import type { ProviderView } from '@/lib/auth/oidc/providers';
import type { TrialResult } from '@/lib/auth/oidc/trial';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import ProviderDialog from './ProviderDialog';
import CopyField from '@/components/CopyField';

export interface ProviderData {
  providers: ProviderView[];
  returnUrl: string | null;
  returnHost: string | null;
  publicUrl: string | null;
}

/** Die Anbieter für die Anmeldung über OIDC. */
export default function ProvidersPanel({ data, creating, onCloseCreate, reload }: { data: ProviderData; creating: boolean; onCloseCreate: () => void; reload: () => Promise<void> }) {
  const { apiFetch } = useApp();
  const manage = useAllowed()('POST /api/identity-providers');
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t } = useT();
  const [editing, setEditing] = useState<ProviderView | null>(null);
  const [trial, setTrial] = useState<TrialResult | null>(null);

  // Zurück von der Probe: das Ergebnis steht unter einer Kennung in der Adresse, einmal.
  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get('probe');
    const problem = url.searchParams.get('problem');
    if (!id && !problem) return;
    url.searchParams.delete('probe');
    url.searchParams.delete('problem');
    window.history.replaceState(window.history.state, '', url);
    if (isLoginProblem(problem)) notify({ variant: 'error', title: t('Die Probe ist gescheitert'), message: t(LOGIN_PROBLEMS[problem]) });
    if (id) {
      apiFetch(`/api/identity-providers/trials/${encodeURIComponent(id)}`)
        .then((res) => res.json())
        .then((body) => (body.success ? setTrial(body.data) : notify({ variant: 'error', message: body.error })))
        .catch(() => notify({ variant: 'error', message: t('Das Ergebnis der Probe ließ sich nicht laden.') }));
    }
  }, [apiFetch, notify, t]);

  async function send(path: string, init: RequestInit): Promise<Record<string, unknown>> {
    const res = await apiFetch(path, { headers: { 'Content-Type': 'application/json' }, ...init });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    return body.data ?? {};
  }

  async function toggle(provider: ProviderView, enabled: boolean) {
    const write = async () => {
      await send(`/api/identity-providers/${provider.id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
      await reload();
    };
    if (enabled) {
      await write().catch((err: unknown) => notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Der Anbieter ließ sich nicht speichern.')) }));
      return;
    }
    await confirm({
      title: t('Anbieter ausschalten?'),
      message: t('Niemand meldet sich mehr über „{name}“ an. Wer kein Passwort hat, ist sofort abgemeldet, auch vor Websites.', { name: provider.name }),
      confirmLabel: t('Ausschalten'),
      variant: 'warning',
      failedTitle: t('Speichern fehlgeschlagen'),
      onConfirm: write,
    });
  }

  async function remove(provider: ProviderView) {
    await confirm({
      title: t('Anbieter entfernen?'),
      message: t('Niemand meldet sich mehr über „{name}“ an. Die Konten bleiben, ihre Verbindung zum Anbieter nicht.', { name: provider.name }),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        await send(`/api/identity-providers/${provider.id}`, { method: 'DELETE' });
        await reload();
        notify({ variant: 'success', message: t('„{name}“ ist entfernt.', { name: provider.name }) });
      },
    });
  }

  async function startTrial(provider: ProviderView) {
    try {
      window.location.assign(String((await send(`/api/identity-providers/${provider.id}/trial`, { method: 'POST' })).location));
    } catch (err: unknown) {
      notify({ variant: 'error', message: errorText(err, t('Die Probe ließ sich nicht beginnen.')) });
    }
  }

  if (!data.returnUrl) {
    return (
      <div className="empty-state">
        <Fingerprint size={40} />
        <h3>{t('Strix braucht zuerst eine Adresse')}</h3>
        <p>{t('Der Anbieter schickt nach der Anmeldung dorthin zurück.')}</p>
        <Link className="btn btn-primary" href="/system">{t('Adresse einrichten')}</Link>
      </div>
    );
  }

  return (
    <div className="strix-stack">
      {data.providers.length === 0 ? (
        <div className="empty-state">
          <Fingerprint size={40} />
          <h3>{t('Noch kein Anbieter')}</h3>
          <p>{t('Mit Entra, Google, Authentik, Keycloak oder einem anderen Dienst anmelden, hier und vor Websites.')}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>{t('Name')}</th>
                <th>{t('Adresse')}</th>
                <th>{t('Neue Konten')}</th>
                <th>{t('Benutzer')}</th>
                <th>{t('Eingeschaltet')}</th>
                <th aria-label={t('Aktionen')} />
              </tr>
            </thead>
            <tbody>
              {data.providers.map((provider) => (
                <tr key={provider.id}>
                  <td data-label="primary">
                    {manage ? (
                      <button type="button" className="address-link" onClick={() => setEditing(provider)}>{provider.name}</button>
                    ) : (
                      provider.name
                    )}
                    {!provider.secretReadable && (
                      <span className="badge-status badge-danger" style={{ marginLeft: 8 }} data-tooltip={t('Mit dem Schlüssel dieses Servers nicht lesbar. Tragen Sie es neu ein.')}>
                        {t('Secret fehlt')}
                      </span>
                    )}
                    <div className="detail-sub">{t(PROVIDER_KIND_INFO[provider.kind].label)}</div>
                  </td>
                  <td data-label={t('Adresse')} className="mono">{provider.issuer.replace(/^https:\/\//, '')}</td>
                  <td data-label={t('Neue Konten')}>{provider.autoCreate ? t('Von selbst') : t('Von Hand')}</td>
                  <td data-label={t('Benutzer')}>{provider.users}</td>
                  <td data-label={t('Eingeschaltet')}>
                    <label className="toggle-switch">
                      <input type="checkbox" checked={provider.enabled} disabled={!manage} aria-label={t('{name} eingeschaltet', { name: provider.name })} onChange={(event) => toggle(provider, event.target.checked)} />
                      <span className="toggle-slider" />
                    </label>
                  </td>
                  <td data-label="actions">
                    {manage && (
                      <div className="actions strix-actions-end">
                        <button className="btn btn-ghost btn-icon btn-sm" data-tooltip={t('Probe-Anmeldung')} data-tooltip-pos="left" aria-label={t('Probe-Anmeldung bei {name}', { name: provider.name })} onClick={() => startTrial(provider)}>
                          <FlaskConical size={16} />
                        </button>
                        <button className="btn btn-ghost btn-icon btn-sm" data-tooltip={t('Bearbeiten')} data-tooltip-pos="left" aria-label={t('{name} bearbeiten', { name: provider.name })} onClick={() => setEditing(provider)}>
                          <Pencil size={16} />
                        </button>
                        <button className="btn btn-ghost btn-icon btn-sm" data-tooltip={t('Entfernen')} data-tooltip-pos="left" aria-label={t('{name} entfernen', { name: provider.name })} onClick={() => remove(provider)}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AccessLock action="PATCH /api/settings">
        <ReturnHostCard data={data} reload={reload} />
      </AccessLock>

      {(creating || editing) && (
        <ProviderDialog
          provider={editing}
          returnUrl={data.returnUrl}
          onSaved={reload}
          onClose={() => {
            setEditing(null);
            onCloseCreate();
          }}
        />
      )}
      {trial && <TrialDialog result={trial} onClose={() => setTrial(null)} />}
    </div>
  );
}

/** Wohin der Anbieter zurückschickt. Nur zu ändern, wenn Besucher von außen Strix selbst nicht erreichen. */
function ReturnHostCard({ data, reload }: { data: ProviderData; reload: () => Promise<void> }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const host = draft ?? data.returnHost ?? '';

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oidcReturnHost: host.trim() || null }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      await reload();
      setDraft(null);
      notify({ variant: 'success', message: t('Gespeichert. Tragen Sie die neue Weiterleitungs-URI bei jedem Anbieter ein.') });
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Die Einstellung ließ sich nicht speichern.')) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            {t('Rückkehr vom Anbieter')}
            <InfoHint text={t('Diese eine Adresse steht beim Anbieter, auch für die Anmeldung vor Websites. Von außen offen ist nur dieser Pfad, nicht die Oberfläche.')} />
          </h2>
          <p className="card-subtitle">{t('Dorthin schickt der Anbieter nach der Anmeldung.')}</p>
        </div>
      </div>
      <div className="card-body">
        <CopyField value={data.returnUrl!} label={t('Weiterleitungs-URI')} />
        <form className="form-group" onSubmit={save}>
          <label className="form-label" htmlFor="returnHost">
            {t('Andere Domain')}
            <InfoHint text={t('Nötig, wenn Besucher Ihrer Websites die Adresse von Strix nicht erreichen, etwa weil sie nur im eigenen Netz bekannt ist. Nehmen Sie die Domain eines Ziels, das von außen erreichbar ist.')} />
          </label>
          <div className="form-list-row">
            <input id="returnHost" className="form-input mono" value={host} onChange={(event) => setDraft(event.target.value)} placeholder={data.publicUrl ? new URL(data.publicUrl).hostname : 'www.example.org'} autoComplete="off" spellCheck={false} />
            <SaveButton saving={saving} disabled={draft === null || draft.trim() === (data.returnHost ?? '')} />
          </div>
        </form>
      </div>
    </div>
  );
}

const OUTCOMES: Record<TrialResult['outcome'], string> = {
  known: msgid('Meldet ein verbundenes Konto an.'),
  linked: msgid('Verbindet sich mit dem Konto zu dieser Adresse, außer es darf alles.'),
  created: msgid('Legt ein neues Konto an.'),
  conflict: msgid('Geht nicht: Das Konto zu dieser Adresse gibt es schon, und der Anbieter bestätigt sie nicht. Verbinden geht unter „Konto“.'),
  unverified: msgid('Geht nicht: Neue Konten entstehen nur, wenn der Anbieter die E-Mail-Adresse bestätigt.'),
  no_account: msgid('Geht nicht: Es gibt noch kein Konto, und neue legt der Anbieter nicht an.'),
};

const REFUSED: Record<NonNullable<TrialResult['refused']>, string> = {
  domain: msgid('Geht nicht: Die Mail-Domain ist nicht zugelassen.'),
  unverified: msgid('Geht nicht: Der Anbieter bestätigt die Adresse nicht, und zugelassen sind nur bestimmte Mail-Domains.'),
  group: msgid('Geht nicht: Das Konto ist in keiner zugelassenen Gruppe.'),
  groups_unknown: msgid('Geht nicht: Der Anbieter gibt keine Auskunft über die Gruppen.'),
};

/** Was bei der Probe herauskam. */
function TrialDialog({ result, onClose }: { result: TrialResult; onClose: () => void }) {
  const { t } = useT();
  const { identity } = result;
  return (
    <Overlay onDismiss={onClose}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">
            {t('Probe-Anmeldung')}
            <span className="modal-subject">{result.provider}</span>
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <div className={`alert ${result.refused || result.outcome === 'conflict' || result.outcome === 'unverified' || result.outcome === 'no_account' ? 'alert-warning' : 'alert-success'}`}>
            <span>{t(result.refused ? REFUSED[result.refused] : OUTCOMES[result.outcome])}</span>
          </div>
          <div className="dash-kv">
            <KvRow label={t('Name')} value={identity.name || '–'} />
            <KvRow label={t('E-Mail')} value={identity.email || '–'} />
            <KvRow label={t('Adresse bestätigt')} value={identity.emailVerified ? t('Ja') : t('Nein')} />
            <KvRow label={t('Gruppen beim Anbieter')} value={identity.groups === null ? t('Keine Auskunft') : identity.groups.join(', ') || t('Keine')} />
            <KvRow label={t('Benutzergruppen in Strix')} value={result.groups.join(', ') || t('Keine')} />
          </div>
          <div className="form-group">
            <span className="form-label">{t('Angaben im Token')}</span>
            <p className="form-hint mono">{result.claims.join(', ')}</p>
          </div>
          <p className="form-hint">{t('Geändert hat die Probe nichts.')}</p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('Schließen')}</button>
        </div>
      </div>
    </Overlay>
  );
}
