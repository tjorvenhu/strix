'use client';

import { useCallback, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import Select from '@/components/Select';
import FormHint from '@/components/FormHint';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useMountedLoad } from '@/components/useMountedLoad';
import Segmented from '@/ui/tool/Segmented';
import { InfoHint } from '@/ui/primitives/InfoHint';
import {
  PUBLIC_ACME_DNS,
  normalizeAcmeDnsServer,
  readDelegatedDomain,
  validateAcmeDnsServer,
  validateDelegatedDomain,
  type DelegationKind,
  type DelegationView,
} from '@/lib/dns/delegation-rules';
import type { Send } from '@/components/useSend';
import { useT } from '@/lib/i18n/react';

/**
 * Für welche Domain, und wohin der CNAME zeigt. Danach steht der Eintrag fest, und
 * `DelegationRecord` zeigt ihn. Im Assistenten und unter „Zertifikate, Ausstellung“ dasselbe.
 *
 * Ohne angebundene Zone gibt es nur acme-dns: dann fragt das Formular nicht nach dem Ziel.
 */
export default function DelegationForm({ send, onCreated, idPrefix }: { send: Send; onCreated: (view: DelegationView) => void; idPrefix: string }) {
  const { t } = useT();
  const { notify } = useToast();
  const [zones, setZones] = useState<string[]>([]);
  const [domain, setDomain] = useState('');
  const [kind, setKind] = useState<DelegationKind>('acme-dns');
  const [zone, setZone] = useState<string | null>(null);
  const [whose, setWhose] = useState<'own' | 'public'>('own');
  const [server, setServer] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadZones = useCallback(async () => {
    // Scheitert es, bleibt der Weg über acme-dns.
    const data = await send<{ zones: { name: string }[] }>('/api/dns/zones/names', { method: 'GET' }).catch(() => null);
    if (!data) return;
    setZones(data.zones.map((entry) => entry.name));
    if (data.zones.length > 0) setKind('zone');
  }, [send]);
  useMountedLoad(loadZones);

  const named = readDelegatedDomain(domain);
  const address = whose === 'public' ? PUBLIC_ACME_DNS : normalizeAcmeDnsServer(server);

  async function create() {
    const invalid = validateDelegatedDomain(named) ?? (kind === 'acme-dns' ? validateAcmeDnsServer(address) : null);
    if (invalid) return setError(t(invalid));
    if (kind === 'zone' && !zone) return setError(t('Bitte wählen Sie die Zone, in die der Eintrag zeigen soll.'));
    setError('');
    setSaving(true);
    try {
      onCreated(
        await send<DelegationView>('/api/dns/delegations', {
          method: 'POST',
          body: JSON.stringify({ domain: named, ...(kind === 'zone' ? { zone } : { server: address }) }),
        })
      );
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Fehlgeschlagen'), message: errorText(err, t('Der Eintrag ließ sich nicht vorbereiten.')) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form-subsection">
      <div className="form-group">
        <label className="form-label" htmlFor={`${idPrefix}-domain`}>
          {t('Domain')}
          <InfoHint text={t('Der Eintrag gilt für diese Domain und die Wildcard darunter. Eine einzelne Domain eine Ebene tiefer braucht ihren eigenen.')} />
        </label>
        <input
          id={`${idPrefix}-domain`}
          className="form-input"
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
          placeholder="example.org"
          autoComplete="off"
          spellCheck={false}
          disabled={saving}
        />
        {named.includes('.') && !validateDelegatedDomain(named) && (
          <span className="form-hint">{t('Gilt für {domain} und *.{domain}.', { domain: named })}</span>
        )}
      </div>

      {zones.length > 0 && (
        <div className="form-group">
          <span className="form-label">
            {t('Wohin der Eintrag zeigt')}
            <InfoHint text={t('Am Ziel setzt Strix bei jeder Prüfung einen kurzlebigen Eintrag. Am einfachsten ist eine Zone, die unter „DNS“ schon angebunden ist.')} />
          </span>
          <Segmented
            label={t('Wohin der Eintrag zeigt')}
            value={kind}
            options={[
              { value: 'zone', label: t('Angebundene Zone') },
              { value: 'acme-dns', label: t('acme-dns-Server') },
            ]}
            onChange={setKind}
          />
        </div>
      )}

      {kind === 'zone' ? (
        <div className="form-group">
          <label className="form-label" htmlFor={`${idPrefix}-zone`}>{t('Zone')}</label>
          <Select
            id={`${idPrefix}-zone`}
            value={zone}
            onChange={setZone}
            options={zones.map((name) => ({ value: name, label: name }))}
            placeholder={t('Bitte wählen')}
            searchable={zones.length > 8}
            disabled={saving}
          />
        </div>
      ) : (
        <>
          <div className="form-group">
            <span className="form-label">
              {t('acme-dns-Server')}
              <InfoHint text={t('Ein kleiner Nameserver, der nur die Einträge für Zertifikate führt. Es gibt ihn als Container joohoi/acme-dns, er braucht Port 53 aus dem Internet.')} />
            </span>
            <Segmented
              label={t('acme-dns-Server')}
              value={whose}
              options={[
                { value: 'own', label: t('Eigener') },
                { value: 'public', label: t('Öffentlicher') },
              ]}
              onChange={setWhose}
            />
          </div>
          {whose === 'own' ? (
            <div className="form-group">
              <label className="form-label" htmlFor={`${idPrefix}-server`}>{t('Adresse des Servers')}</label>
              <input
                id={`${idPrefix}-server`}
                className="form-input"
                inputMode="url"
                value={server}
                onChange={(event) => setServer(event.target.value)}
                placeholder="https://auth.example.org"
                autoComplete="off"
                spellCheck={false}
                disabled={saving}
              />
              {/^http:\/\//i.test(address) && (
                <div className="alert alert-warning">
                  {t('Ohne HTTPS kann jeder auf dem Weg den Zugang mitlesen und Zertifikate für die Domain ausstellen lassen.')}
                </div>
              )}
            </div>
          ) : (
            <div className="alert alert-warning">
              {t('Wer {server} betreibt, könnte Zertifikate für {domain} ausstellen lassen. Zum Ausprobieren reicht er. Sonst nehmen Sie einen eigenen Server.', {
                server: new URL(PUBLIC_ACME_DNS).host,
                domain: validateDelegatedDomain(named) ? t('Ihre Domain') : named,
              })}
            </div>
          )}
        </>
      )}

      {error && <FormHint>{error}</FormHint>}
      <button type="button" className="btn btn-primary strix-delegation-action" disabled={saving || named === ''} onClick={() => void create()}>
        {saving ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />}
        {t('Eintrag anzeigen')}
      </button>
    </div>
  );
}
