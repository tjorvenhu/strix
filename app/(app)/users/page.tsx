'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import ErrorNote from '@/components/ErrorNote';
import { Globe, Loader2, Pencil, Plus, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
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
import { Overlay } from '@/ui/tool/Overlay';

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
    setModalOpen(true);
  }

  function openEdit(user: PublicUser) {
    setEditing(user);
    setRole(user.role);
    setName(user.name);
    setEmail(user.email);
    setPassword('');
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch(editing ? `/api/users/${editing.$id}` : '/api/users', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing ? { role, ...(password ? { password } : {}) } : { name, email, password, role }),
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
        <Overlay
          onClick={(e) => e.target === e.currentTarget && !saving && setModalOpen(false)}
        >
          <div className="modal">
            <div className="modal-header">
              <h2 className="modal-title">
                {t(editing ? 'Benutzer bearbeiten' : 'Benutzer anlegen')}
                {editing && <span className="modal-subject">{editing.email}</span>}
              </h2>
              <button
                type="button"
                className="modal-close"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                aria-label={t('Dialog schließen')}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body">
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

                {!editing && (<>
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

                </>)}
                <div className="form-group">
                  <div className="form-label-row">
                    <label className="form-label" htmlFor="userPassword">{t(editing ? 'Neues Passwort' : 'Passwort')}</label>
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
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setModalOpen(false)}
                  disabled={saving}
                >
                  {t('Abbrechen')}
                </button>
                <button className="btn btn-primary" type="submit" disabled={saving}>
                  {saving ? <Loader2 size={16} className="spin" /> : editing ? <Save size={16} /> : <Plus size={16} />}
                  {t(editing ? 'Speichern' : 'Anlegen')}
                </button>
              </div>
            </form>
          </div>
        </Overlay>
      )}
    </>
  );
}
