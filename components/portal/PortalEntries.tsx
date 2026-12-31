'use client';

import { Cable, Globe, Plus, Waypoints } from 'lucide-react';
import { targetHref } from '@/lib/haproxy/target-links';
import { useT } from '@/lib/i18n/react';
import type { PortalEntryView } from '@/lib/portal/actions';
import Link from '@/ui/tool/Link';

/** Was über das Portal erreichbar ist. Mehrere auf einmal wählt man hier aus, ändern lässt sich jedes am Ziel selbst. */
export default function PortalEntries({ entries, on, onAdd }: { entries: PortalEntryView[]; on: boolean; /** `null`: es gibt nichts auszuwählen, oder das Konto darf es nicht. */ onAdd: (() => void) | null }) {
  const { t, plural } = useT();
  const add = onAdd && (
    <button type="button" className={entries.length === 0 ? 'btn btn-primary' : 'btn btn-secondary btn-sm'} onClick={onAdd}>
      <Plus size={14} />
      {t('Ziele auswählen')}
    </button>
  );
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">{t('Darüber erreichbar')}</h2>
          <p className="card-subtitle">{t('Je Ziel ändern Sie es dort unter Zugriff.')}</p>
        </div>
        {entries.length > 0 && add}
      </div>
      {entries.length === 0 ? (
        <div className="empty-state">
          <Waypoints size={40} />
          <h3>{t('Noch kein Ziel')}</h3>
          <p>
            {t(onAdd ? 'Wer sich anmeldet, bekommt „Kein Zugriff“, bis Sie hier etwas auswählen.' : 'Dafür braucht es eine TCP-Weiterleitung oder eine gesperrte Website.')}{' '}
            {!onAdd && <Link href="/reverse-proxy">{t('Zu den Zielen')}</Link>}
          </p>
          {add}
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
