'use client';

import { useState, type CSSProperties } from 'react';
import { useSearchParams } from 'next/navigation';
import { Building2, CloudCog, FileX, Home, Search, Server, User, VenetianMask, Waypoints, type LucideIcon } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import ErrorNote from '@/components/ErrorNote';
import AddressSheet, { AddressButton } from '@/components/reverse-proxy/AddressSheet';
import { rejectionPeriod } from '@/components/reverse-proxy/RejectionSummary';
import { useOrigins } from '@/components/reverse-proxy/useOrigins';
import { SkeletonRows } from '@/components/Skeleton';
import { NETWORK_SOURCES } from '@/lib/geoip/network-sources';
import { ORIGIN_GROUPS, type OriginGroup } from '@/lib/haproxy/origins';
import { formatCount, formatShare, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Link from '@/ui/tool/Link';

const LOOKS: Record<OriginGroup, { icon: LucideIcon; label: string; text: string }> = {
  other: { icon: User, label: msgid('Übrige'), text: msgid('Auf keiner Liste. Meist ein gewöhnlicher Anschluss zu Hause oder mobil.') },
  local: { icon: Home, label: msgid('Eigenes Netz'), text: msgid('Private Adressen, also Geräte im selben Netz.') },
  search: { icon: Search, ...NETWORK_SOURCES.search },
  relay: { icon: CloudCog, ...NETWORK_SOURCES.relay },
  vpn: { icon: Waypoints, ...NETWORK_SOURCES.vpn },
  hosting: { icon: Server, ...NETWORK_SOURCES.hosting },
  tor: { icon: VenetianMask, ...NETWORK_SOURCES.tor },
};

/** Gewöhnliche Besucher zuerst, dann wer sich ausweist, dann wer sich verbirgt. */
const ORDER: OriginGroup[] = ['other', 'local', 'search', 'relay', 'vpn', 'hosting', 'tor'];

const isGroup = (value: string | null): value is OriginGroup => (ORIGIN_GROUPS as readonly string[]).includes(value ?? '');

/** Die Besucher der letzten 24 Stunden nach dem, was hinter ihrer Adresse steht. */
export default function OriginsPanel() {
  const { session } = useApp();
  const { t, plural, locale } = useT();
  const { data, error } = useOrigins();
  // Von den Sperrlisten kommt mit, wessen Zahlen jemand dort angeklickt hat.
  const wanted = useSearchParams().get('netz');
  const [picked, setPicked] = useState<OriginGroup | null>(isGroup(wanted) ? wanted : null);
  const [address, setAddress] = useState<string | null>(null);

  if (!data) {
    return <section className="card">{error ? <div className="alert alert-danger"><ErrorNote text={error} /></div> : <SkeletonRows count={7} />}</section>;
  }
  if (data.scanned === 0) {
    return (
      <section className="card">
        <div className="empty-state">
          <FileX size={40} />
          <h3>{t('Es gibt kein Log zum Auswerten')}</h3>
          <p>{t('Im Log von HAProxy steht noch keine Zeile. Wer zu Besuch war, ist deshalb unbekannt.')}</p>
        </div>
      </section>
    );
  }

  const rows = ORDER.map((group) => data.groups.find((row) => row.group === group)!);
  const busiest = rows.reduce((best, row) => (row.requests > best.requests ? row : best), rows[0]);
  const open = rows.find((row) => row.group === picked) ?? busiest;

  return (
    <>
      <div className="strix-cols">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                {t('Woher sie kommen')}
                <InfoHint
                  text={t(
                    'Jede Adresse zählt einmal, in der ersten Gruppe, die passt. Nachgeschlagen wird in Strix selbst: keine Besucheradresse geht an einen fremden Dienst. Ein Treffer sagt nur, woher jemand kommt, nicht, was er will.'
                  )}
                />
              </h2>
              <p className="card-subtitle">
                {rejectionPeriod(data, t, locale)}
                {': '}
                {plural(data.addresses, { one: '1 Adresse', other: '{count} Adressen' }, { count: formatCount(locale, data.addresses) })}
              </p>
            </div>
          </div>
          <ul className="origin-list">
            {rows.map((row, index) => {
              const { icon: Icon, label, text } = LOOKS[row.group];
              const share = data.requests > 0 ? row.requests / data.requests : 0;
              return (
                <li key={row.group} style={{ '--i': index } as CSSProperties}>
                  <button
                    type="button"
                    className={`origin-row${row === open ? ' is-active' : ''}`}
                    aria-pressed={row === open}
                    onClick={() => setPicked(row.group)}
                  >
                    <span className="origin-row__icon"><Icon size={17} /></span>
                    <span className="origin-row__text">
                      <strong>{t(label)}</strong>
                      <small>{t(text)}</small>
                    </span>
                    <span className="origin-row__figures">
                      <strong>{formatShare(locale, share)}</strong>
                      <small>
                        {plural(row.addresses, { one: '1 Adresse', other: '{count} Adressen' }, { count: formatCount(locale, row.addresses) })}
                      </small>
                    </span>
                    <span className="origin-row__bar" aria-hidden="true">
                      <span style={{ transform: `scaleX(${share})` }} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{t(LOOKS[open.group].label)}</h2>
              <p className="card-subtitle">
                {plural(open.requests, { one: '1 Anfrage', other: '{count} Anfragen' }, { count: formatCount(locale, open.requests) })}
                {open.refused > 0 && `, ${t('{count} davon abgewiesen', { count: formatCount(locale, open.refused) })}`}
              </p>
            </div>
          </div>
          {open.top.length === 0 ? (
            <p className="form-hint">{t('Von dort kam niemand.')}</p>
          ) : (
            <div className="dash-kv" key={open.group}>
              {open.top.map((entry) => (
                <div className="dash-kv-row origin-address" key={entry.ip}>
                  <span>
                    <AddressButton ip={entry.ip} country={entry.country} onOpen={setAddress} />
                    {entry.operator && (
                      <small>
                        <Building2 size={12} />
                        {entry.operator.name}
                      </small>
                    )}
                  </span>
                  <span>{formatCount(locale, entry.requests)}</span>
                </div>
              ))}
            </div>
          )}
          {session.features?.experimental && ['tor', 'vpn', 'hosting'].includes(open.group) && (
            <Link className="btn btn-secondary btn-sm origin-more" href="/reverse-proxy/schutz?bereich=sperrlisten">
              {t('Prüfen oder sperren')}
            </Link>
          )}
        </section>
      </div>
      {address && <AddressSheet ip={address} onClose={() => setAddress(null)} />}
    </>
  );
}
