'use client';

import { useCallback, useEffect, useState } from 'react';
import ErrorNote from '@/components/ErrorNote';
import { Globe, Pencil, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
import FormDialog from '@/components/FormDialog';
import OwnPasswordField from '@/components/OwnPasswordField';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { usePolling } from '@/components/usePolling';
import { SkeletonTable } from '@/components/Skeleton';
import { formatDate, formatDateTimeMedium } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
// Nur der Typ: die Datei dahinter erreicht den Anmeldedienst und damit `lib/db`.
import type { PublicUser } from '@/lib/auth/users';
import { msgid } from '@/lib/i18n';
import type { UserRole } from '@/lib/types';

const ROLES: { value: UserRole; label: string; hint: string; icon: typeof Globe }[] = [
  { value: 'admin', label: msgid('Verwaltet Strix'), hint: msgid('Darf hier alles, und dazu auf freigegebene Websites.'), icon: ShieldCheck },
  { value: 'website', label: msgid('Nur Websites'), hint: msgid('Kommt nur auf Websites, für die Sie das Konto freigeben.'), icon: Globe },
];

export default function UsersPage() {
  const { apiFetch, session } = useApp();
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t, locale } = useT();

  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  /** Das Konto, das gerade bearbeitet wird. `null`: es entsteht ein neues. */
  const [editing, setEditing] = useState<PublicUser | null>(null);
  const [role, setRole] = useState<UserRole>('website');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ownPassword, setOwnPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/users');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setUsers(data.data);
      setError('');
    } catch {
      setError(t('Die Benutzer konnten nicht geladen werden.'));
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t]);

  useEffect(() => {
    load();
  }, [load]);

  // Konten können in einem anderen Fenster entstehen oder verschwinden.
  usePolling(load, 30_000);

  function openCreate() {
    setEditing(null);
    setRole('website');
    setName('');
    setEmail('');
    setPassword('');
    setOwnPassword('');
    setModalOpen(true);
  }

  function openEdit(user: PublicUser) {
    setEditing(user);
    setRole(user.role);
    setName(user.name);
    setEmail(user.email);
    setPassword('');
    setOwnPassword('');
    setModalOpen(true);
  }

  /** Hätte danach jemand einen neuen Zugang zu allem, verlangt die Route das eigene Passwort. */
  const needsOwnPassword = role === 'admin' && (editing?.role !== 'admin' || password !== '');

  async function handleSubmit() {
    setSaving(true);
    try {
      const res = await apiFetch(editing ? `/api/users/${editing.$id}` : '/api/users', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          ...(editing ? {} : { name, email }),
          ...(password ? { password } : {}),
          ...(needsOwnPassword ? { ownPassword } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      await load();
      setModalOpen(false);
      notify({ variant: 'success', message: t(editing ? 'Das Konto von {email} ist gespeichert.' : 'Das Konto für {email} ist angelegt.', { email: data.data.email }) });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t(editing ? 'Speichern fehlgeschlagen' : 'Anlegen fehlgeschlagen'),
        message: errorText(err, t(editing ? 'Das Konto ließ sich nicht speichern.' : 'Das Konto ließ sich nicht anlegen.')),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(user: PublicUser) {
    await confirm({
      title: t('Benutzer entfernen?'),
      message: t('Das Konto von {name} ({email}) wird entfernt. Die Person ist danach sofort abgemeldet.', {
        name: user.name,
        email: user.email,
      }),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/users/${user.$id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || t('Das Konto ließ sich nicht entfernen.'));
        await load();
        notify({ variant: 'success', message: t('Das Konto von {name} ist entfernt.', { name: user.name }) });
      },
    });
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Benutzer')}</h1>
          <p className="page-subtitle">{t('Wer Strix verwaltet und wer auf geschützte Websites darf.')}</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} />
            {t('Benutzer anlegen')}
          </button>
        </div>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}

      {loading ? (
        <SkeletonTable columns={6} rows={4} />
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>{t('E-Mail')}</th>
                <th>{t('Name')}</th>
                <th>{t('Zugriff')}</th>
                <th>{t('Zweiter Faktor')}</th>
                <th>{t('Passkeys')}</th>
                <th>{t('Letzte Anmeldung')}</th>
                <th>{t('Angelegt')}</th>
                <th aria-label={t('Aktionen')} />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const own = user.$id === session.userId;
                return (
                  <tr key={user.$id}>
                    <td data-label="primary">
                      {user.email}
                      {own && (
                        <span className="badge-status badge-neutral" style={{ marginLeft: 8 }}>
                          {t('Sie')}
                        </span>
                      )}
                    </td>
                    <td data-label={t('Name')}>{user.name}</td>
                    <td data-label={t('Zugriff')}>
                      <span className="badge-status badge-neutral">
                        {user.role === 'admin' ? <ShieldCheck size={12} /> : <Globe size={12} />}
                        {t(user.role === 'admin' ? 'Verwaltet Strix' : 'Nur Websites')}
                      </span>
                    </td>
                    <td data-label={t('Zweiter Faktor')}>
                      <span className={`badge-status ${user.totpEnabled ? 'badge-success' : 'badge-neutral'}`}>
                        <span className="dot" />
                        {user.totpEnabled ? t('Ja') : t('Nein')}
                      </span>
                    </td>
                    <td data-label={t('Passkeys')}>{user.passkeyCount}</td>
                    <td data-label={t('Letzte Anmeldung')}>{user.lastLoginAt ? formatDateTimeMedium(locale, user.lastLoginAt) : t('noch nie')}</td>
                    <td data-label={t('Angelegt')}>{formatDate(locale, user.$createdAt)}</td>
                    <td data-label="actions">
                      <div className="actions strix-actions-end">
                        {!own && (
                          <button
                            className="btn btn-ghost btn-icon btn-sm"
                            data-tooltip={t('Bearbeiten')}
                            data-tooltip-pos="left"
                            aria-label={t('{name} bearbeiten', { name: user.name })}
                            onClick={() => openEdit(user)}
                          >
                            <Pencil size={16} />
                          </button>
                        )}
                        <button
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tooltip={own ? t('Das eigene Konto lässt sich nicht entfernen') : t('Entfernen')}
                          data-tooltip-pos="left"
                          aria-label={t('{name} entfernen', { name: user.name })}
                          disabled={own}
                          onClick={() => handleDelete(user)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <FormDialog
          title={t(editing ? 'Benutzer bearbeiten' : 'Benutzer anlegen')}
          subject={editing?.email}
          icon={editing ? Save : Plus}
          submitLabel={t(editing ? 'Speichern' : 'Anlegen')}
          busy={saving}
          onSubmit={handleSubmit}
          onClose={() => setModalOpen(false)}
        >
          <div className="kind-grid strix-mode" role="radiogroup" aria-label={t('Zugriff')}>
            {ROLES.map(({ value, label, hint, icon: Icon }) => (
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
                  <span className="kind-card-title">{t(label)}</span>
                  <span className="kind-card-sub">{t(hint)}</span>
                </span>
              </button>
            ))}
          </div>

          {!editing && (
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
              <label className="form-label" htmlFor="userPassword">{t(editing ? 'Neues Passwort' : 'Passwort für dieses Konto')}</label>
              <InfoHint text={t('Das Passwort geben Sie selbst an die Person weiter. Strix verschickt es nicht.')} />
            </div>
            <input
              id="userPassword"
              className="form-input"
              type="password"
              required={!editing}
              placeholder={editing ? t('Leer lassen: das bisherige bleibt') : ''}
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
            <p className="form-hint">{t('Mindestens 10 Zeichen mit Groß- und Kleinbuchstaben und einer Zahl.')}</p>
          </div>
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
      )}
    </>
  );
}
