'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Search } from 'lucide-react';
import Select from '@/components/Select';
import { scopeSlug, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import { useT } from '@/lib/i18n/react';
import { Badge, HEALTH_BADGES } from './TargetCard';
import { healthBadge, protectionBadges } from './serviceBadges';
import { isSurface, type ProxyRow, type ScopePage } from './types';

interface Row {
  id: string;
  scope: string;
  /** Die Hauptdomain, oder bei einer TCP-Weiterleitung der Port. */
  name: string;
  otherNames: string[];
  destination: string;
  /** Weitere Server dahinter, als Zahl. */
  more: number;
  service: HaproxyService | null;
  health: ServiceHealth;
}

function serviceRow(service: HaproxyService, health: ServiceHealth): Row {
  const first = service.servers[0];
  const scheme = service.backendTls === 'off' ? 'http' : 'https';
  return {
    id: service.id,
    scope: service.scope as string,
    name: service.domains[0] ?? service.id,
    otherNames: service.domains.slice(1),
    destination: service.redirect ? service.redirect.to : first ? `${scheme}://${first.target}` : '',
    more: service.redirect ? 0 : Math.max(0, service.servers.length - 1),
    service,
    health,
  };
}

/** Was sich in dieser Liste zeigen lässt: Ziele und TCP-Weiterleitungen in einer Gruppe. */
export function managedCount(proxy: ProxyRow): number {
  return [...proxy.services.filter((service) => !isSurface(proxy, service)), ...proxy.streams].filter(
    (entry) => entry.scope !== null
  ).length;
}

/**
 * Alle Ziele aller Gruppen in einer Liste: die Antwort auf „wohin zeigt diese
 * Domain", ohne vorher die Gruppe zu kennen. Bearbeitet wird auf der Seite der
 * Gruppe, dorthin führt jede Zeile (`?dienst=`).
 *
 * `groups`: Spalte und Auswahl der Gruppe, aus `visibleGroups`. Ein Ziel in einer anderen Gruppe
 * (das der Oberfläche) steht ohne sie da.
 */
export default function TargetTable({ proxy, groups }: { proxy: ProxyRow; groups: ScopePage[] }) {
  const translator = useT();
  const { t, plural } = translator;
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('');

  const all = useMemo<Row[]>(
    () => [
      ...proxy.services
        .filter((service) => service.scope !== null && !isSurface(proxy, service))
        .map((service) => serviceRow(service, proxy.health[service.id] ?? 'unknown'))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
      ...proxy.streams
        .filter((stream) => stream.scope !== null)
        .sort((a, b) => (a.port ?? 0) - (b.port ?? 0))
        .map((stream) => ({
          id: stream.id,
          scope: stream.scope as string,
          name: stream.port === null ? stream.id : t('Port {port} (TCP)', { port: stream.port }),
          otherNames: [],
          destination: stream.servers[0]?.target ?? '',
          more: Math.max(0, stream.servers.length - 1),
          service: null,
          health: proxy.health[stream.id] ?? 'unknown',
        })),
    ],
    [proxy, t]
  );
  const needle = query.trim().toLowerCase();
  const rows = all.filter(
    (row) =>
      (!scope || row.scope.toUpperCase() === scope.toUpperCase()) &&
      (!needle || [row.name, row.destination, ...row.otherNames].some((text) => text.toLowerCase().includes(needle)))
  );

  if (all.length === 0) return null;
  const groupOf = (row: Row) => groups.find((group) => group.scope.toUpperCase() === row.scope.toUpperCase());

  return (
    <section className="table-wrap sys-block">
      <div className="target-tools">
        <label className="page-search">
          <Search size={16} aria-hidden="true" />
          <input
            className="form-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Domain oder Ziel suchen')}
            aria-label={t('Domain oder Ziel suchen')}
          />
        </label>
        {groups.length > 1 && (
          <div className="target-tools__scope">
            <Select
              value={scope}
              onChange={setScope}
              options={[
                { value: '', label: t('Alle Gruppen') },
                ...groups.map((group) => ({ value: group.scope, label: group.title })),
              ]}
            />
          </div>
        )}
        <span className="target-tools__count">
          {plural(rows.length, { one: '{count} Ziel', other: '{count} Ziele' })}
        </span>
      </div>
      <table className="table table-cards">
        <thead>
          <tr>
            <th>{t('Domains')}</th>
            <th>{t('Leitet an')}</th>
            <th>{t('Schutz')}</th>
            <th>{t('Zustand')}</th>
            {groups.length > 0 && <th>{t('Gruppe')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { service } = row;
            const slug = scopeSlug(row.scope);
            const group = groupOf(row);
            const state = service
              ? healthBadge(service, row.health, t)
              : { key: 'health', label: t(HEALTH_BADGES[row.health].label), tone: HEALTH_BADGES[row.health].tone, icon: <span className="dot" /> };
            const locks = service ? protectionBadges(service, proxy, translator) : [];
            return (
              <tr key={row.id}>
                <td data-label="primary">
                  <Link href={`/reverse-proxy/${slug}?dienst=${encodeURIComponent(row.id)}`} className="target-name">
                    {row.name}
                  </Link>
                  {row.otherNames.length > 0 && (
                    <span className="badge-status badge-neutral" data-tooltip={row.otherNames.join(', ')}>
                      +{row.otherNames.length}
                    </span>
                  )}
                </td>
                <td data-label={t('Leitet an')}>
                  <span className="target-destination">
                    <ArrowRight size={14} aria-hidden="true" />
                    <span className="mono">{row.destination}</span>
                    {row.more > 0 && <span className="badge-status badge-neutral">+{row.more}</span>}
                  </span>
                </td>
                <td data-label={t('Schutz')}>
                  {locks.length > 0 ? (
                    <span className="target-badges">{locks.map((badge) => <Badge key={badge.key} badge={badge} />)}</span>
                  ) : (
                    <span className="strix-muted">–</span>
                  )}
                </td>
                <td data-label={t('Zustand')}>
                  <Badge badge={state} />
                </td>
                {groups.length > 0 && (
                  <td data-label={t('Gruppe')}>
                    {group ? <Link href={`/reverse-proxy/${slug}`}>{group.title}</Link> : <span className="strix-muted">–</span>}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="target-none">{t('Kein Ziel passt zur Suche.')}</p>}
    </section>
  );
}
