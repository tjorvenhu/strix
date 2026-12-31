'use client';

import { useState } from 'react';
import { Eye, Globe, Network, Plus, Save, ShieldCheck, type LucideIcon } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
import FormDialog from '@/components/FormDialog';
import OwnPasswordField from '@/components/OwnPasswordField';
import SwitchRow from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useT } from '@/lib/i18n/react';
// Nur der Typ: die Datei dahinter erreicht den Anmeldedienst und damit `lib/db`.
import type { PublicUser } from '@/lib/auth/users';
import { opensEverything, ROLE_HINTS, ROLE_LABELS, USER_ROLES, type UserRole } from '@/lib/access';

export const ROLE_ICONS: Record<UserRole, LucideIcon> = { all: ShieldCheck, proxy: Network, read: Eye, website: Globe };

/** Ein Konto anlegen oder ändern. `account: null` heißt anlegen. */
export default function AccountDialog({ account, onSaved, onClose }: { account: PublicUser | null; onSaved: () => Promise<void>; onClose: () => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [role, setRole] = useState<UserRole>(account?.role ?? 'website');
  const [blocked, setBlocked] = useState(account?.blocked ?? false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ownPassword, setOwnPassword] = useState('');
  const [saving, setSaving] = useState(false);

  /** Hätte danach jemand einen neuen Zugang zu allem, verlangt die Route das eigene Passwort. */
  const needsOwnPassword = account ? opensEverything(account, { role, blocked, password: password !== '' }) : role === 'all';

  async function submit() {
    setSaving(true);
    try {
      const res = await apiFetch(account ? `/api/users/${account.$id}` : '/api/users', {
        method: account ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          ...(account ? { blocked } : { name, email }),
          ...(password ? { password } : {}),
          ...(needsOwnPassword ? { ownPassword } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      await onSaved();
      onClose();
      notify({ variant: 'success', message: t(account ? 'Das Konto von {email} ist gespeichert.' : 'Das Konto für {email} ist angelegt.', { email: data.data.email }) });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t(account ? 'Speichern fehlgeschlagen' : 'Anlegen fehlgeschlagen'),
        message: errorText(err, t(account ? 'Das Konto ließ sich nicht speichern.' : 'Das Konto ließ sich nicht anlegen.')),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={t(account ? 'Benutzer bearbeiten' : 'Benutzer anlegen')}
      subject={account?.email}
      icon={account ? Save : Plus}
      submitLabel={t(account ? 'Speichern' : 'Anlegen')}
      busy={saving}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="kind-grid strix-mode" role="radiogroup" aria-label={t('Zugriff')}>
        {USER_ROLES.map((value) => {
          const Icon = ROLE_ICONS[value];
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={role === value}
              className={`kind-card${role === value ? ' active' : ''}`}
              onClick={() => setRole(value)}
            >
              <span className="kind-card-icon">
                <Icon size={18} />
              </span>
              <span className="kind-card-text">
                <span className="kind-card-title">{t(ROLE_LABELS[value])}</span>
                <span className="kind-card-sub">{t(ROLE_HINTS[value])}</span>
              </span>
            </button>
          );
        })}
      </div>
      {account && account.effectiveRole !== account.role && (
        <p className="form-hint">
          {t('Durch {groups} darf das Konto mehr: {role}.', { groups: account.groups.join(', '), role: t(ROLE_LABELS[account.effectiveRole]) })}
        </p>
      )}

      {!account && (
        <>
          <div className="form-group">
            <label className="form-label" htmlFor="userName">{t('Name')}</label>
            <input
              id="userName"
              className="form-input"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('Max Mustermann')}
              autoComplete="off"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="userEmail">{t('E-Mail-Adresse')}</label>
            <input
              id="userEmail"
              className="form-input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('max@example.com')}
              autoComplete="off"
            />
          </div>
        </>
      )}
      <div className="form-group">
        <div className="form-label-row">
          <label className="form-label" htmlFor="userPassword">{t(account ? 'Neues Passwort' : 'Passwort für dieses Konto')}</label>
          <InfoHint text={t('Das Passwort geben Sie selbst an die Person weiter. Strix verschickt es nicht.')} />
        </div>
        <input
          id="userPassword"
          className="form-input"
          type="password"
          required={!account}
          placeholder={!account ? '' : t(account.hasPassword ? 'Leer lassen: das bisherige bleibt' : 'Leer lassen: Anmeldung nur über den Anbieter')}
          minLength={10}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
        />
        <p className="form-hint">{t('Mindestens 10 Zeichen mit Groß- und Kleinbuchstaben und einer Zahl.')}</p>
      </div>
      {account && (
        <SwitchRow
          label={t('Gesperrt')}
          hint={t('Keine Anmeldung, weder hier noch vor Websites. Gilt sofort.')}
          checked={blocked}
          disabled={saving}
          onChange={setBlocked}
        />
      )}
      {needsOwnPassword && (
        <OwnPasswordField
          id="userOwnPassword"
          value={ownPassword}
          onChange={setOwnPassword}
          hint={t('Zur Sicherheit: Dieses Konto darf danach alles.')}
          disabled={saving}
        />
      )}
    </FormDialog>
  );
}
