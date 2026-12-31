'use client';

import { useCallback, useState } from 'react';
import { Ban, ClipboardList, Pencil, UserX, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { AddressButton } from '@/components/DetailLinks';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { SkeletonRows } from '@/components/Skeleton';
import { useAllowed } from '@/components/useAllowed';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useNow } from '@/components/useNow';
import { usePolling } from '@/components/usePolling';
import { ROLE_LABELS } from '@/lib/access';
import { labelOf } from '@/lib/audit-log/labels';
import { formatDate, formatDateTimeMedium, formatRelative } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import KvRow from '@/ui/tool/KvRow';
import Link from '@/ui/tool/Link';
import { Overlay } from '@/ui/tool/Overlay';
import { ROLE_ICONS } from './AccountDialog';
// Nur Typen: die Dateien dahinter erreichen `lib/db`.
import type { AuditEntry } from '@/lib/audit-log/read';
import type { PublicUser } from '@/lib/auth/users';
import type { PortalGrantView } from '@/lib/portal/actions';

interface Loaded {
  user: PublicUser | null;
  grants: PortalGrantView[];
  entries: AuditEntry[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Alles über ein Konto, von überall aus: Zugriff, Freischaltungen am Captive Portal, was es zuletzt tat. Geöffnet mit `AccountButton`. */
export default function AccountSheet({ email, onClose }: { email: string; onClose: () => void }) {
  const { apiFetch, session } = useApp();
  const { t, locale } = useT();
  const allowed = useAllowed();
  const now = useNow(30_000);
  const seesPortal = allowed('GET /api/haproxy/portal');
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const get = async (path: string) => {
      const res = await apiFetch(path);
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      return body.data;
    };
    try {
      const [users, portal, audit] = await Promise.all([
        get('/api/users') as Promise<PublicUser[]>,
        // Ohne lesbare Konfiguration gibt es kein Portal, das Konto schon.
        seesPortal ? (get('/api/haproxy/portal') as Promise<{ grants: PortalGrantView[] }>).catch(() => null) : null,
        get(`/api/audit?${new URLSearchParams({ q: email, actor: 'user', limit: '12' })}`) as Promise<{ entries: AuditEntry[] }>,
      ]);
      setData({
        user: users.find((user) => same(user.email, email)) ?? null,
        grants: (portal?.grants ?? []).filter((grant) => same(grant.email, email)),
        // Gesucht wird im ganzen Eintrag. Hier zählt, was das Konto selbst getan hat.
        entries: audit.entries.filter((entry) => same(entry.actor, email)),
      });
      setError('');
    } catch (err) {
      setError(errorText(err, t('Das Konto ließ sich nicht laden.')));
    }
  }, [apiFetch, email, seesPortal, t]);
  useMountedLoad(load);
  usePolling(load, 15_000);

  const user = data?.user;
  const RoleIcon = user ? ROLE_ICONS[user.effectiveRole] : null;
  const editable = user && allowed('POST /api/users') && user.$id !== session.userId;

  return (
    <Overlay className="sheet-overlay" onDismiss={onClose} label={t('Einzelheiten zu {name}', { name: email })}>
      <section className="sheet">
        <header className="sheet__head">
          <div className="sheet__heading">
            <h2 className="sheet__title">{user?.name || email}</h2>
            <p className="sheet__sub">{user?.name ? email : t('Konto')}</p>
          </div>
          {editable && (
            <Link className="btn btn-secondary btn-sm" href={`/users?konto=${user.$id}`} onClick={onClose}>
              <Pencil size={14} />
              {t('Bearbeiten')}
            </Link>
          )}
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </header>
        <div className="sheet__body">
          {error && (
            <div className="alert alert-danger">
              <ErrorNote text={error} />
            </div>
          )}
          {!data ? (
            !error && <SkeletonRows count={6} />
          ) : (
            <div className="sheet__level">
              {user && RoleIcon ? (
                <div className="dash-kv">
                  <KvRow
                    label={t('Zugriff')}
                    value={
                      user.blocked ? (
                        <span className="badge-status badge-danger"><Ban size={12} />{t('Gesperrt')}</span>
                      ) : (
                        <span className="badge-status badge-neutral"><RoleIcon size={12} />{t(ROLE_LABELS[user.effectiveRole])}</span>
                      )
                    }
                  />
                  {user.groups.length > 0 && <KvRow label={t('Benutzergruppen')} value={<Link className="address-link" href="/users?bereich=gruppen" onClick={onClose}>{user.groups.join(', ')}</Link>} />}
                  {user.providers.length > 0 && <KvRow label={t('Anbieter')} value={user.providers.join(', ')} />}
                  {user.hasPassword && <KvRow label={t('Zweiter Faktor')} value={user.totpEnabled ? t('Ja') : t('Nein')} />}
                  <KvRow label={t('Letzte Anmeldung')} value={user.lastLoginAt ? formatDateTimeMedium(locale, user.lastLoginAt) : t('noch nie')} />
                  <KvRow label={t('Angelegt')} value={formatDate(locale, user.$createdAt)} />
                </div>
              ) : (
                <div className="empty-state">
                  <UserX size={40} />
                  <h3>{t('Zu dieser Adresse gibt es kein Konto')}</h3>
                </div>
              )}
              {data.grants.length > 0 && (
                <section>
                  <h3 className="form-section-title">{t('Am Captive Portal freigeschaltet')}</h3>
                  <div className="dash-kv">
                    {data.grants.flatMap((grant) => grant.addresses).map((entry) => (
                      <div className="dash-kv-row" key={entry.address}>
                        <AddressButton ip={entry.address} />
                        <span>{t('in {minutes} Min.', { minutes: Math.max(0, Math.ceil((Date.parse(entry.until) - now) / 60_000)) })}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <section>
                <h3 className="form-section-title">{t('Zuletzt getan')}</h3>
                {data.entries.length === 0 ? (
                  <p className="form-hint">{t('Dazu gibt es keinen Eintrag.')}</p>
                ) : (
                  <div className="dash-kv">
                    {data.entries.map((entry) => (
                      <div className="dash-kv-row" key={entry.id}>
                        <span className="account-did">
                          <span className={entry.outcome === 'failure' ? 'is-danger' : undefined}>{t(labelOf(entry.action) ?? entry.action)}</span>
                          <small>
                            {formatRelative(locale, now, entry.timestamp)}
                            {entry.ip && <AddressButton ip={entry.ip} />}
                          </small>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <Link className="btn btn-secondary btn-sm sheet__more" href={`/protokoll?suche=${encodeURIComponent(email)}`} onClick={onClose}>
                <ClipboardList size={14} />
                {t('Alles im Audit-Log')}
              </Link>
            </div>
          )}
        </div>
      </section>
    </Overlay>
  );
}
