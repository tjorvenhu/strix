'use client';

import { UserX, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { AccountButton, AddressButton } from '@/components/DetailLinks';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { useAllowed } from '@/components/useAllowed';
import { useNow } from '@/components/useNow';
import { formatRelative } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { PortalGrantView } from '@/lib/portal/actions';

/** Wer gerade freigeschaltet ist: von wo, seit wann und wie lange noch. */
export default function PortalGrants({ grants, reload }: { grants: PortalGrantView[]; reload: () => Promise<void> }) {
  const { apiFetch } = useApp();
  const manage = useAllowed()('DELETE /api/haproxy/portal/grants');
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t, locale } = useT();
  const now = useNow();

  /** `null`: alle. */
  async function remove(grant: PortalGrantView | null) {
    await confirm({
      title: t(grant ? 'Freischaltung entfernen?' : 'Alle Freischaltungen entfernen?'),
      message: grant
        ? t('{email} kommt sofort nicht mehr durch, laufende TCP-Verbindungen werden getrennt. Eine neue Anmeldung bleibt möglich: soll sie das nicht, sperren Sie das Konto.', { email: grant.email })
        : t('Niemand kommt danach über das Captive Portal durch, bis zur nächsten Anmeldung. Laufende TCP-Verbindungen werden getrennt.'),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch('/api/haproxy/portal/grants', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(grant ? { id: grant.id } : {}),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        await reload();
        notify({ variant: 'success', message: t(grant ? 'Die Freischaltung ist entfernt.' : 'Alle Freischaltungen sind entfernt.') });
      },
    });
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">{t('Freigeschaltet')}</h2>
        {manage && grants.length > 1 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void remove(null)}>
            <X size={14} />
            {t('Alle entfernen')}
          </button>
        )}
      </div>
      {grants.length === 0 ? (
        <div className="empty-state">
          <UserX size={40} />
          <h3>{t('Gerade ist niemand freigeschaltet')}</h3>
          <p>{t('Wer sich am Portal anmeldet, steht hier mit seiner Adresse.')}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>{t('Benutzer')}</th>
                <th>{t('Adressen')}</th>
                <th>{t('Seit')}</th>
                <th>{t('Endet')}</th>
                <th aria-label={t('Aktionen')} />
              </tr>
            </thead>
            <tbody>
              {grants.map((grant) => {
                const until = Math.max(...grant.addresses.map((entry) => Date.parse(entry.until)));
                const left = now === null ? null : Math.max(0, Math.ceil((until - now) / 60_000));
                return (
                  <tr key={grant.id}>
                    <td data-label="primary">
                      <AccountButton email={grant.email} />
                      {grant.provider && <div className="strix-muted">{grant.provider}</div>}
                    </td>
                    <td data-label={t('Adressen')}>
                      {grant.addresses.map((entry) => (
                        <div key={entry.address}><AddressButton ip={entry.address} /></div>
                      ))}
                    </td>
                    <td data-label={t('Seit')}>{now === null ? '' : formatRelative(locale, now, grant.since)}</td>
                    <td data-label={t('Endet')}>{left === null ? '' : t('in {minutes} Min.', { minutes: left })}</td>
                    <td data-label="actions">
                      {manage && (
                        <div className="actions strix-actions-end">
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon btn-sm"
                            data-tooltip={t('Entfernen')}
                            data-tooltip-pos="left"
                            aria-label={t('Freischaltung von {email} entfernen', { email: grant.email })}
                            onClick={() => void remove(grant)}
                          >
                            <X size={16} />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
