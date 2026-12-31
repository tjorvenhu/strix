'use client';

import { Cable, Globe, Waypoints } from 'lucide-react';
import { targetHref } from '@/lib/haproxy/target-links';
import { useT } from '@/lib/i18n/react';
import type { PortalEntryView } from '@/lib/portal/actions';
import Link from '@/ui/tool/Link';

/** Was über angemeldete Adressen erreichbar ist. Ausgewählt wird am Ziel selbst. */
export default function PortalEntries({ entries, on }: { entries: PortalEntryView[]; on: boolean }) {
  const { t, plural } = useT();
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">{t('Darüber erreichbar')}</h2>
          <p className="card-subtitle">{t('Ausgewählt wird am Ziel, unter Zugriff.')}</p>
        </div>
      </div>
      {entries.length === 0 ? (
        <div className="empty-state">
          <Waypoints size={40} />
          <h3>{t('Noch kein Ziel')}</h3>
          <p>
            {t('Schalten Sie an einem Ziel oder einer TCP-Weiterleitung „Angemeldete Adressen“ ein.')}{' '}
            <Link href="/reverse-proxy">{t('Zu den Zielen')}</Link>
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>{t('Ziel')}</th>
                <th>{t('Für')}</th>
                <th>{t('Ohne Anmeldung am Portal')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td data-label="primary">
                    <Link className="strix-provider" href={targetHref(entry.id)}>
                      {entry.kind === 'stream' ? <Cable size={16} aria-hidden="true" /> : <Globe size={16} aria-hidden="true" />}
                      {entry.name}
                    </Link>
                  </td>
                  <td data-label={t('Für')}>
                    {[
                      ...(entry.users.length > 0 ? [plural(entry.users.length, { one: '1 Benutzer', other: '{count} Benutzer' })] : []),
                      ...(entry.groups.length > 0 ? [plural(entry.groups.length, { one: '1 Gruppe', other: '{count} Gruppen' })] : []),
                    ].join(', ')}
                  </td>
                  <td data-label={t('Ohne Anmeldung am Portal')}>
                    {entry.only ? (
                      <span className={`badge-status ${on ? 'badge-neutral' : 'badge-warning'}`}>{t(on ? 'Zu' : 'Zu für alle')}</span>
                    ) : (
                      t('Andere Wege bleiben')
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
