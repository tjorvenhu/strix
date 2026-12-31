'use client';

import { useEffect, useState } from 'react';
import { Building2, Link2, Unlink } from 'lucide-react';
import FormDialog from '@/components/FormDialog';
import OwnPasswordField from '@/components/OwnPasswordField';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { isLoginProblem, LOGIN_PROBLEMS } from '@/lib/auth/oidc/rules';
import { formatDateTimeMedium } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
// Nur der Typ: die Datei dahinter erreicht `lib/db`.
import type { OwnIdentity } from '@/lib/auth/oidc/own';

/** Die Anbieter unter „Konto“: womit das eigene Konto verbunden ist. */
export default function OwnIdentities({ identities, reload }: { identities: OwnIdentity[]; reload: () => Promise<void> }) {
  const { apiFetch, session } = useApp();
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t, locale } = useT();
  const [linking, setLinking] = useState<OwnIdentity | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  // Zurück vom Anbieter.
  useEffect(() => {
    const url = new URL(window.location.href);
    const problem = url.searchParams.get('problem');
    const linked = url.searchParams.has('verbunden');
    if (!problem && !linked) return;
    url.searchParams.delete('problem');
    url.searchParams.delete('verbunden');
    window.history.replaceState(window.history.state, '', url);
    if (linked) notify({ variant: 'success', message: t('Das Konto ist verbunden. Sie können sich ab jetzt auch darüber anmelden.') });
    if (isLoginProblem(problem)) notify({ variant: 'error', title: t('Verbinden fehlgeschlagen'), message: t(LOGIN_PROBLEMS[problem]) });
  }, [notify, t]);

  async function link() {
    setBusy(true);
    try {
      const res = await apiFetch('/api/account/identities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: linking!.provider, ownPassword: password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      window.location.assign(data.data.location);
    } catch (err: unknown) {
      setBusy(false);
      notify({ variant: 'error', title: t('Verbinden fehlgeschlagen'), message: errorText(err, t('Die Verbindung ließ sich nicht beginnen.')) });
    }
  }

  async function unlink(identity: OwnIdentity) {
    await confirm({
      title: t('Verbindung trennen?'),
      message: t('Sie melden sich danach nur noch mit E-Mail und Passwort an, nicht mehr über {name}.', { name: identity.name }),
      confirmLabel: t('Trennen'),
      variant: 'warning',
      failedTitle: t('Trennen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/account/identities/${identity.id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        await reload();
      },
    });
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <Building2 size={17} />
            {t('Anbieter')}
            <InfoHint text={t('Mit dem Konto bei einem dieser Anbieter anmelden statt mit Passwort. Den zweiten Faktor verlangt dann der Anbieter.')} />
          </h2>
          <p className="card-subtitle">{session.signsInWith ? t('So melden Sie sich an. Ein eigenes Passwort haben Sie nicht.') : t('Womit Sie sich außer mit dem Passwort anmelden.')}</p>
        </div>
      </div>
      <div className="card-body">
        <div className="strix-switch-list">
          {identities.map((identity) => (
            <div className="strix-switch-row" key={identity.provider}>
              <span className="strix-switch-text">
                <span className="form-label">{identity.name}</span>
                <span className="form-hint">
                  {identity.id
                    ? t('{email}, zuletzt {time}', { email: identity.email || '–', time: identity.lastLoginAt ? formatDateTimeMedium(locale, identity.lastLoginAt) : t('noch nie') })
                    : t('Nicht verbunden')}
                </span>
              </span>
              {!identity.id ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setPassword('');
                    setLinking(identity);
                  }}
                >
                  <Link2 size={14} />
                  {t('Verbinden')}
                </button>
              ) : (
                !session.signsInWith && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => unlink(identity)}>
                    <Unlink size={14} />
                    {t('Trennen')}
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      </div>

      {linking && (
        <FormDialog title={t('Mit Anbieter verbinden')} subject={linking.name} icon={Link2} submitLabel={t('Weiter zum Anbieter')} busy={busy} onSubmit={link} onClose={() => setLinking(null)}>
          <OwnPasswordField id="linkPassword" value={password} onChange={setPassword} hint={t('Zur Sicherheit: Danach kommt man auch darüber in Ihr Konto.')} autoFocus />
        </FormDialog>
      )}
    </div>
  );
}
