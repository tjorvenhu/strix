'use client';

import { useState } from 'react';
import ErrorNote from '@/components/ErrorNote';
import { RotateCw } from 'lucide-react';
import FormDialog from '@/components/FormDialog';
import Select from '@/components/Select';
import { errorText } from '@/components/errorText';
import { hookLabel } from '@/lib/haproxy/dns-credentials';
import { useT } from '@/lib/i18n/react';

/**
 * Einen nie ausgestellten Antrag noch einmal stellen.
 *
 * Ein Dialog und keine Bestätigung, weil bei mehreren DNS-Anbieter einer gewählt
 * werden muss: welcher Anbieter die Zone führt, lässt sich nicht raten. Mit
 * einem Hook oder keinem steht keine Auswahl da, die Route nimmt dann den
 * einen selbst (wie beim Anlegen eines Ziels).
 *
 * Der Lauf geht abgekoppelt weiter; die Karte unten rechts zeigt ihn.
 *
 * Wirft `onIssue`, bleibt der Dialog mit seiner Auswahl offen. Die Meldung geht
 * an `onError` (die Seite zeigt sie als Toast), ohne `onError` steht sie im Dialog.
 */

interface Props {
  mainDomain: string;
  domains: string[];
  dnsHooks: string[];
  onIssue: (dnsHook: string | null) => Promise<void>;
  onError?: (message: string) => void;
  onClose: () => void;
}

export default function CertificateIssueDialog({ mainDomain, domains, dnsHooks, onIssue, onError, onClose }: Props) {
  const { t } = useT();
  const [dnsHook, setDnsHook] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const chooseHook = dnsHooks.length > 1;

  async function submit() {
    if (chooseHook && !dnsHook) {
      setError(t('Bitte wählen Sie den DNS-Anbieter, bei dem die Domain liegt.'));
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onIssue(dnsHook);
    } catch (err: unknown) {
      const text = errorText(err, t('Der Antrag ließ sich nicht starten.'));
      if (onError) onError(text);
      else setError(text);
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={t('Erneut beantragen')}
      subject={mainDomain}
      icon={RotateCw}
      submitLabel={t('Beantragen')}
      busy={saving}
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="form-hint">
        {t('Gilt für {domains}. Ziele mit eigenem Zertifikat behalten es.', { domains: domains.join(', ') })}
      </p>

      {chooseHook && (
        <div className="form-group">
          <label className="form-label">{t('DNS-Anbieter')}</label>
          <Select
            value={dnsHook}
            onChange={setDnsHook}
            options={dnsHooks.map((hook) => ({ value: hook, label: t(hookLabel(hook)) }))}
            placeholder={t('Bitte wählen')}
            disabled={saving}
          />
        </div>
      )}

      {error && <div className="alert alert-danger"><ErrorNote text={error} /></div>}
    </FormDialog>
  );
}
