'use client';

import { useCallback, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import FormDialog from '@/components/FormDialog';
import OwnPasswordField from '@/components/OwnPasswordField';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import type { ProviderView } from '@/lib/auth/oidc/providers';
import { useT } from '@/lib/i18n/react';
import ProviderFields, { useProviderForm, type Send } from './ProviderFields';

/** Einen Anbieter anlegen oder ändern. `provider: null` heißt anlegen. */
export default function ProviderDialog({ provider, returnUrl, onSaved, onClose }: { provider: ProviderView | null; returnUrl: string; onSaved: () => Promise<void>; onClose: () => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const form = useProviderForm(provider);
  const [ownPassword, setOwnPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const needsOwnPassword = !provider || form.address.trim() !== provider.issuer;

  const send: Send = useCallback(
    async (path, init) => {
      const res = await apiFetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      return data.data;
    },
    [apiFetch]
  );

  async function submit() {
    setSaving(true);
    try {
      await send(provider ? `/api/identity-providers/${provider.id}` : '/api/identity-providers', {
        method: provider ? 'PATCH' : 'POST',
        body: JSON.stringify({ ...form.body, ...(needsOwnPassword ? { ownPassword } : {}) }),
      });
      await onSaved();
      onClose();
      notify({ variant: 'success', message: t(provider ? '„{name}“ ist gespeichert.' : '„{name}“ ist angelegt. Eine Probe zeigt, was er schickt.', { name: form.shownName }) });
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Der Anbieter ließ sich nicht speichern.')) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={t(provider ? 'Anbieter bearbeiten' : 'Anbieter anlegen')}
      subject={provider?.name}
      icon={provider ? Save : Plus}
      submitLabel={t(provider ? 'Speichern' : 'Anlegen')}
      busy={saving}
      onSubmit={submit}
      onClose={onClose}
    >
      <ProviderFields form={form} returnUrl={returnUrl} saving={saving} send={send} />
      {needsOwnPassword && (
        <OwnPasswordField id="providerOwnPassword" value={ownPassword} onChange={setOwnPassword} hint={t('Zur Sicherheit: Wer hier steht, entscheidet, wer hereinkommt.')} disabled={saving} />
      )}
    </FormDialog>
  );
}
