'use client';

import { useState } from 'react';
import { Check, ChevronRight, Copy, Loader2, PlugZap, ShieldCheck, TriangleAlert } from 'lucide-react';
import EntryList from '@/components/EntryList';
import Select from '@/components/Select';
import SwitchRow from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useCopy } from '@/ui/tool/useCopy';
import { PROVIDER_KIND_INFO, PROVIDER_KINDS, PROVIDER_NAME_MAX, type ProviderKind } from '@/lib/auth/oidc/rules';
// Nur Typen: die Datei dahinter erreicht `lib/db`.
import type { ProviderCheck, ProviderView } from '@/lib/auth/oidc/providers';
import { useT } from '@/lib/i18n/react';

type Checked = Omit<ProviderCheck, 'problem'> & { problem: string | null };

/** Eine Anfrage an Strix, die die Daten liefert oder mit der Meldung der Route wirft. */
export type Send = <T>(path: string, init: { method: string; body: string }) => Promise<T>;

/**
 * Die Eingaben zu einem Anbieter, für den Dialog unter „Benutzer“ und den Schritt der Einrichtung.
 * `provider: null` heißt anlegen.
 */
export function useProviderForm(provider: ProviderView | null) {
  const { t } = useT();
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? 'entra');
  const [name, setName] = useState(provider?.name ?? '');
  const [issuer, setIssuer] = useState(provider?.issuer ?? '');
  const [clientId, setClientId] = useState(provider?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [autoCreate, setAutoCreate] = useState(provider?.autoCreate ?? false);
  const [allowedDomains, setAllowedDomains] = useState(provider?.allowedDomains ?? []);
  const [allowedGroups, setAllowedGroups] = useState(provider?.allowedGroups ?? []);
  const [groupsClaim, setGroupsClaim] = useState(provider?.groupsClaim ?? PROVIDER_KIND_INFO[kind].groupsClaim ?? '');
  /** Bei Google steht die Adresse fest. */
  const fixedIssuer = kind === 'google';
  const address = fixedIssuer ? PROVIDER_KIND_INFO.google.issuer : issuer;
  const shownName = name.trim() || t(PROVIDER_KIND_INFO[kind].label);
  return {
    provider, kind, setKind, name, setName, issuer, setIssuer, clientId, setClientId, clientSecret, setClientSecret, autoCreate, setAutoCreate,
    allowedDomains, setAllowedDomains, allowedGroups, setAllowedGroups, groupsClaim, setGroupsClaim, fixedIssuer, address, shownName,
    body: { kind, name: shownName, issuer: address, clientId, clientSecret, autoCreate, allowedDomains, allowedGroups, groupsClaim },
  };
}

export type ProviderForm = ReturnType<typeof useProviderForm>;

/** Die Rückkehradresse, zum Kopieren. Ohne sie nimmt kein Anbieter die Anmeldung an. */
export function ReturnUrlField({ url }: { url: string }) {
  const copy = useCopy();
  const { t } = useT();
  return (
    <div className="form-list-row">
      <input className="form-input mono" readOnly value={url} aria-label={t('Weiterleitungs-URI')} onFocus={(event) => event.target.select()} />
      <button type="button" className="btn btn-secondary btn-icon" data-tooltip={t('Kopieren')} aria-label={t('Kopieren')} onClick={() => copy(url)}>
        <Copy size={16} />
      </button>
    </div>
  );
}

export default function ProviderFields({ form, returnUrl, saving, send }: { form: ProviderForm; returnUrl: string; saving: boolean; send: Send }) {
  const { notify } = useToast();
  const { t } = useT();
  const {
    provider, kind, setKind, name, setName, issuer, setIssuer, clientId, setClientId, clientSecret, setClientSecret, autoCreate, setAutoCreate,
    allowedDomains, setAllowedDomains, allowedGroups, setAllowedGroups, groupsClaim, setGroupsClaim, fixedIssuer, address,
  } = form;
  const info = PROVIDER_KIND_INFO[kind];
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);

  function pickKind(next: ProviderKind) {
    setGroupsClaim(PROVIDER_KIND_INFO[next].groupsClaim ?? '');
    setKind(next);
    setChecked(null);
  }

  const changed = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setChecked(null);
  };

  async function check() {
    setChecking(true);
    try {
      setChecked(await send<Checked>('/api/identity-providers/check', { method: 'POST', body: JSON.stringify({ id: provider?.id, issuer: address, clientId, clientSecret }) }));
    } catch (err: unknown) {
      notify({ variant: 'error', message: errorText(err, t('Die Verbindung ließ sich nicht prüfen.')) });
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <div className="form-row">
        <div className="form-group">
          <label className="form-label" htmlFor="providerKind">{t('Anbieter')}</label>
          <Select id="providerKind" value={kind} onChange={pickKind} options={PROVIDER_KINDS.map((value) => ({ value, label: t(PROVIDER_KIND_INFO[value].label) }))} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="providerName">
            {t('Name auf dem Knopf')}
            <InfoHint text={t('Steht auf jeder Anmeldeseite: „Mit … anmelden“.')} />
          </label>
          <input id="providerName" className="form-input" maxLength={PROVIDER_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} placeholder={t(info.label)} autoComplete="off" />
        </div>
      </div>

      <div className="form-group">
        <span className="form-label">{t('Beim Anbieter eintragen')}</span>
        <ReturnUrlField url={returnUrl} />
        <ol className="form-steps-list">
          {info.steps.map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
      </div>

      {!fixedIssuer && (
        <div className="form-group">
          <label className="form-label" htmlFor="providerIssuer">
            {t('Adresse des Anbieters')}
            <InfoHint text={t('Der Aussteller (Issuer). Die Adresse mit /.well-known/openid-configuration geht auch.')} />
          </label>
          <input id="providerIssuer" className="form-input mono" required value={issuer} onChange={(e) => changed(setIssuer)(e.target.value)} placeholder={info.issuer} autoComplete="off" spellCheck={false} />
        </div>
      )}
      <div className="form-row">
        <div className="form-group">
          <label className="form-label" htmlFor="providerClient">{t('Client-ID')}</label>
          <input id="providerClient" className="form-input mono" required value={clientId} onChange={(e) => changed(setClientId)(e.target.value)} autoComplete="off" spellCheck={false} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="providerSecret">{t('Client-Secret')}</label>
          <input
            id="providerSecret"
            className="form-input"
            type="password"
            required={!provider?.secretReadable}
            value={clientSecret}
            onChange={(e) => changed(setClientSecret)(e.target.value)}
            placeholder={provider?.secretReadable ? t('Gespeichert. Leer lassen, um nichts zu ändern.') : ''}
            autoComplete="new-password"
          />
        </div>
      </div>
      <div className="strix-form-actions">
        <button type="button" className="btn btn-secondary" onClick={check} disabled={checking || !address.trim()}>
          {checking ? <Loader2 size={16} className="spin" /> : <PlugZap size={16} />}
          {t('Verbindung prüfen')}
        </button>
      </div>
      {checked && <CheckResult result={checked} />}

      <SwitchRow
        label={t('Neue Konten von selbst anlegen')}
        hint={t('Sie dürfen erst einmal nichts: Websites geben Sie danach frei.')}
        checked={autoCreate}
        disabled={saving}
        onChange={setAutoCreate}
      />
      <details className="form-more" open={allowedDomains.length + allowedGroups.length > 0}>
        <summary>
          <ChevronRight size={16} aria-hidden="true" />
          {t('Wer sich anmelden darf')}
        </summary>
        <div className="form-group">
          <span className="form-label">
            {t('Nur diese Mail-Domains')}
            <InfoHint text={t('Leer: jede. Gilt bei jeder Anmeldung, auch für Konten, die es schon gibt.')} />
          </span>
          <EntryList values={allowedDomains} onChange={setAllowedDomains} placeholder="example.org" label={(index) => t('Mail-Domain {index}', { index })} add={t('Mail-Domain hinzufügen')} disabled={saving} keepOne={false} />
        </div>
        {kind !== 'google' && (
          <>
            <div className="form-group">
              <span className="form-label">
                {t('Nur diese Gruppen beim Anbieter')}
                <InfoHint text={t('Leer: jede. Wer dort aus der Gruppe fällt, kommt bei der nächsten Anmeldung nicht mehr herein.')} />
              </span>
              <EntryList values={allowedGroups} onChange={setAllowedGroups} placeholder="strix" label={(index) => t('Gruppe {index}', { index })} add={t('Gruppe hinzufügen')} disabled={saving} keepOne={false} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="providerClaim">
                {t('Angabe mit den Gruppen')}
                <InfoHint text={t('Unter welchem Namen der Anbieter die Gruppen schickt (Claim), meist groups. Bei Keycloak geht auch realm_access.roles.')} />
              </label>
              <input id="providerClaim" className="form-input mono" value={groupsClaim} onChange={(e) => setGroupsClaim(e.target.value)} placeholder="groups" autoComplete="off" spellCheck={false} />
            </div>
          </>
        )}
      </details>
      <div className="alert alert-info">
        <ShieldCheck size={16} />
        <span>{t('Den zweiten Faktor verlangt der Anbieter. Der in Strix eingerichtete gilt nur für die Anmeldung mit Passwort.')}</span>
      </div>
    </>
  );
}

function CheckResult({ result }: { result: Checked }) {
  const { t } = useT();
  const good = result.reachable && result.client !== 'wrong';
  return (
    <div className={`alert ${good ? 'alert-success' : 'alert-danger'}`} role="status">
      {good ? <Check size={16} /> : <TriangleAlert size={16} />}
      <span>
        {!result.reachable
          ? result.problem
          : result.client === 'wrong'
            ? t('Der Anbieter antwortet, kennt aber Client-ID oder Client-Secret nicht.')
            : result.client === 'ok'
              ? t('Der Anbieter antwortet und kennt diesen Client.')
              : t('Der Anbieter antwortet. Ob Client-ID und Secret stimmen, zeigt die Probe-Anmeldung nach dem Speichern.')}
      </span>
    </div>
  );
}
