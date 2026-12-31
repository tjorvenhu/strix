'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Ban, Pencil, Trash2 } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { AccountButton } from '@/components/DetailLinks';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { useAllowed } from '@/components/useAllowed';
import { formatDate, formatDateTimeMedium } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { PublicUser } from '@/lib/auth/users';
import { ROLE_LABELS } from '@/lib/access';
import AccountDialog, { ROLE_ICONS } from './AccountDialog';

/** Die Konten von Strix. */
export default function AccountsPanel({ users, creating, onCloseCreate, reload }: { users: PublicUser[]; creating: boolean; onCloseCreate: () => void; reload: () => Promise<void> }) {
  const { apiFetch, session } = useApp();
  const manage = useAllowed()('POST /api/users');
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t, locale } = useT();
  const router = useRouter();
  // `?konto=`: aus dem Fenster eines Kontos direkt zum Bearbeiten.
  const wanted = useSearchParams().get('konto');
  const [chosen, setChosen] = useState<PublicUser | null>(null);
  const editing = chosen ?? (manage ? (users.find((user) => user.$id === wanted && user.$id !== session.userId) ?? null) : null);
  // Die Spalte gibt es erst, wenn jemand etwas darin hat.
  const grouped = users.some((user) => user.groups.length + user.providers.length > 0);

  async function remove(user: PublicUser) {
    await confirm({
      title: t('Benutzer entfernen?'),
      message: `${t('Das Konto von {name} ({email}) wird entfernt. Die Person ist danach sofort abgemeldet.', {
        name: user.name,
        email: user.email,
      })}${user.providers.length > 0 ? ` ${t('Über {provider} kann sie sich ein neues anlegen. Soll sie draußen bleiben, sperren Sie das Konto.', { provider: user.providers.join(', ') })}` : ''}`,
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/users/${user.$id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || t('Das Konto ließ sich nicht entfernen.'));
        await reload();
        notify({ variant: 'success', message: t('Das Konto von {name} ist entfernt.', { name: user.name }) });
      },
    });
  }

  return (
    <>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead>
            <tr>
              <th>{t('Benutzer')}</th>
              <th>{t('Zugriff')}</th>
              {grouped && <th>{t('Benutzergruppen')}</th>}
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
              const RoleIcon = ROLE_ICONS[user.effectiveRole];
              return (
                <tr key={user.$id}>
                  <td data-label="primary">
                    <AccountButton email={user.email} />
                    {own && (
                      <span className="badge-status badge-neutral" style={{ marginLeft: 8 }}>
                        {t('Sie')}
                      </span>
                    )}
                    <div className="detail-sub">{user.name}</div>
                  </td>
                  <td data-label={t('Zugriff')}>
                    {user.blocked ? (
                      <span className="badge-status badge-danger">
                        <Ban size={12} />
                        {t('Gesperrt')}
                      </span>
                    ) : (
                      <span
                        className="badge-status badge-neutral"
                        data-tooltip={user.effectiveRole !== user.role ? t('Durch eine Benutzergruppe. Eigene Rolle: {role}', { role: t(ROLE_LABELS[user.role]) }) : undefined}
                      >
                        <RoleIcon size={12} />
                        {t(ROLE_LABELS[user.effectiveRole])}
                      </span>
                    )}
                  </td>
                  {grouped && <td data-label={t('Benutzergruppen')}>{user.groups.join(', ') || '–'}</td>}
                  <td data-label={t('Zweiter Faktor')}>
                    {user.hasPassword ? (
                      <span className={`badge-status ${user.totpEnabled ? 'badge-success' : 'badge-neutral'}`}>
                        <span className="dot" />
                        {user.totpEnabled ? t('Ja') : t('Nein')}
                      </span>
                    ) : user.providers.length > 0 ? (
                      <span className="badge-status badge-neutral" data-tooltip={t('Den zweiten Faktor verlangt der Anbieter, nicht Strix.')}>
                        {user.providers.join(', ')}
                      </span>
                    ) : (
                      <span className="badge-status badge-warning" data-tooltip={t('Kein Passwort und kein Anbieter. Setzen Sie ein Passwort.')}>
                        {t('Kein Zugang')}
                      </span>
                    )}
                  </td>
                  <td data-label={t('Passkeys')}>{user.passkeyCount}</td>
                  <td data-label={t('Letzte Anmeldung')}>{user.lastLoginAt ? formatDateTimeMedium(locale, user.lastLoginAt) : t('noch nie')}</td>
                  <td data-label={t('Angelegt')}>{formatDate(locale, user.$createdAt)}</td>
                  <td data-label="actions">
                    {manage && <div className="actions strix-actions-end">
                      {!own && (
                        <button
                          className="btn btn-ghost btn-icon btn-sm"
                          data-tooltip={t('Bearbeiten')}
                          data-tooltip-pos="left"
                          aria-label={t('{name} bearbeiten', { name: user.name })}
                          onClick={() => setChosen(user)}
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
                        onClick={() => remove(user)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {(creating || editing) && (
        <AccountDialog
          account={editing}
          onSaved={reload}
          onClose={() => {
            setChosen(null);
            if (wanted) router.replace('/users', { scroll: false });
            onCloseCreate();
          }}
        />
      )}
    </>
  );
}
