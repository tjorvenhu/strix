'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Ellipsis, Loader2, Search } from 'lucide-react';
import Select from '@/components/Select';
import { scopeSlug, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import { ShellMenu } from '@/ui/shell/ShellMenu';
import { Badge, HEALTH_BADGES } from './TargetCard';
import { healthBadge, protectionBadges } from './serviceBadges';
import { runForEntry } from './pendingRuns';
import type { TargetActions } from './useTargetActions';
import { ServiceMenu, StreamMenu } from './TargetMenu';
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
  stream: HaproxyStream | null;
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
    stream: null,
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
 * Domain", ohne vorher die Gruppe zu kennen. Alles, was sich mit einem Ziel tun lässt,
 * geht hier (`actions`).
 *
 * `groups`: Spalte und Auswahl der Gruppe, aus `visibleGroups`. Ein Ziel in einer anderen Gruppe
 * (das der Oberfläche) steht ohne sie da.
 */
export default function TargetTable({ proxy, groups, actions }: { proxy: ProxyRow; groups: ScopePage[]; actions: TargetActions }) {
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
          stream,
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
  const edit = (row: Row) => {
    if (row.service) actions.edit(proxy, row.service);
    else if (row.stream) actions.editStream(proxy, row.stream);
  };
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
            <th aria-label={t('Aktionen')} />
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
            const run = runForEntry(actions.pendingRuns, row.id);
            const editable = (service ?? row.stream)?.editable === true && !run;
            return (
              <tr key={row.id} className={actions.fresh.has(row.id) ? 'is-fresh-row' : undefined}>
                <td data-label="primary">
                  {editable ? (
                    <button type="button" className="target-name" onClick={() => edit(row)}>
                      {row.name}
                    </button>
                  ) : (
                    <span className="target-name">{row.name}</span>
                  )}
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
                  {run ? (
                    <span className="badge-status badge-neutral">
                      <Loader2 size={12} className="spin" />
                      {t(run.phase ?? 'Wird geschrieben')}
                    </span>
                  ) : (
                    <Badge badge={state} />
                  )}
                </td>
                {groups.length > 0 && (
                  <td data-label={t('Gruppe')}>
                    {group ? <Link href={`/reverse-proxy/${slug}`}>{group.title}</Link> : <span className="strix-muted">–</span>}
                  </td>
                )}
                <td data-label="actions">
                  <div className="actions strix-actions-end">
                    <ShellMenu
                      triggerClassName="btn btn-ghost btn-icon btn-sm"
                      ariaLabel={t('Aktionen für {name}', { name: row.name })}
                      trigger={<Ellipsis size={16} />}
                    >
                      {(close) =>
                        service ? (
                          <ServiceMenu
                            service={service}
                            surface={isSurface(proxy, service)}
                            close={close}
                            onEdit={() => edit(row)}
                            onDuplicate={() => actions.duplicate(service)}
                            onToggleLock={() => actions.toggleLock(proxy, service)}
                            onTogglePause={() => actions.togglePause(proxy, service)}
                            onDelete={() => actions.remove(proxy, service)}
                          />
                        ) : (
                          row.stream && (
                            <StreamMenu
                              stream={row.stream}
                              close={close}
                              onEdit={() => edit(row)}
                              onDuplicate={() => row.stream && actions.duplicateStream(row.stream)}
                              onDelete={() => row.stream && actions.removeStream(proxy, row.stream)}
                            />
                          )
                        )
                      }
                    </ShellMenu>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="target-none">{t('Kein Ziel passt zur Suche.')}</p>}
    </section>
  );
}
