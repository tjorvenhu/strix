'use client';

import { Fragment } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CornerUpRight, Ellipsis, Loader2, Lock, Pause } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import { ShellMenu } from '@/ui/shell/ShellMenu';
import { Badge, HEALTH_BADGES, RESERVE_BADGE } from './TargetCard';
import { extraBadges, healthBadge, protectionBadges, readOnlyHint, streamAccessBadges, targetTitle } from './serviceBadges';
import { runForEntry } from './pendingRuns';
import type { TargetActions } from './useTargetActions';
import { TargetKindMark } from './TargetKindDialog';
import { ServiceMenu, StreamMenu } from './TargetMenu';
import { ResponseCell, TrafficCell } from './TargetTraffic';
import { isTrouble, nextOrder, type TargetOrder, type TargetRow, type TargetSection, type TargetSort } from './targetList';
import type { ScopePage } from './types';

const DOT = { success: 'is-success', warning: 'is-warning', danger: 'is-danger', neutral: '' } as const;

/** Der Zustand als Punkt. Das Wort dazu steht daneben nur, wenn etwas nicht stimmt. */
function StateMark({ row }: { row: TargetRow }) {
  const { t } = useT();
  if (row.state === 'redirect') return <CornerUpRight size={14} className="target-mark" aria-hidden="true" />;
  if (row.state === 'paused') return <Pause size={14} className="target-mark is-paused" aria-hidden="true" />;
  const { label, tone, tooltip } = row.onReserve ? RESERVE_BADGE : HEALTH_BADGES[row.state];
  return <span className={`target-mark target-dot ${DOT[tone]}`} role="img" aria-label={t(label)} data-tooltip={t(tooltip)} />;
}

/** Ein Spaltenkopf, der sortiert. Der Pfeil steht nur an der Spalte, nach der gerade sortiert ist. */
function SortHead({ by, label, order, onOrder, className }: {
  by: TargetSort;
  label: string;
  order: TargetOrder;
  onOrder: (next: TargetOrder) => void;
  className?: string;
}) {
  const active = order.by === by;
  // Namen beginnen bei A, Zahlen bei der größten.
  const ascending = (by === 'name') !== order.reversed;
  const Arrow = ascending ? ArrowUp : ArrowDown;
  return (
    <th className={className} aria-sort={active ? (ascending ? 'ascending' : 'descending') : undefined}>
      <button type="button" className={`target-sort${active ? ' is-active' : ''}`} onClick={() => onOrder(nextOrder(order, by))}>
        {label}
        <Arrow size={13} aria-hidden="true" />
      </button>
    </th>
  );
}

/**
 * Die Ziele als Liste: links, was es ist und wohin es geht, rechts, was darüber lief.
 *
 * Als Marke steht nur da, was von der Regel abweicht oder jemanden aufhält. Die Gruppe nennt eine
 * Zeile nur, solange die Liste mehrere mischt (`onGroup`).
 */
export default function TargetTable({
  sections,
  since,
  groups,
  actions,
  order,
  onOrder,
  onGroup,
}: {
  sections: TargetSection[];
  /** Beginn der Messwerte, `null`: es gibt keine. */
  since: string | null;
  groups: ScopePage[];
  actions: TargetActions;
  order: TargetOrder;
  onOrder: (next: TargetOrder) => void;
  /** Zeigt nur diese Gruppe. Fehlt es, steht an keiner Zeile eine. */
  onGroup?: (group: ScopePage) => void;
}) {
  const translator = useT();
  const { t, plural } = translator;

  const renderRow = (row: TargetRow) => {
    const { proxy, service, stream } = row;
    const run = runForEntry(actions.pendingRuns, row.id);
    const editable = (service ?? stream)?.editable === true && !run;
    const edit = () => {
      if (service) actions.edit(proxy, service);
      else if (stream) actions.editStream(proxy, stream);
    };
    const title = targetTitle(row, t);
    const group = onGroup && groups.find((entry) => entry.scope.toUpperCase() === row.scope.toUpperCase());
    const badges = [
      ...(service && (isTrouble(row) || row.state === 'redirect' || row.state === 'paused')
        ? [healthBadge(service, proxy.health[service.id] ?? 'unknown', t, row.onReserve)]
        : []),
      ...(stream && isTrouble(row) ? [{ key: 'health', ...(row.onReserve ? RESERVE_BADGE : HEALTH_BADGES[proxy.health[stream.id] ?? 'unknown']), icon: <span className="dot" /> }] : [])
        .map((badge) => ({ ...badge, label: t(badge.label), tooltip: t(badge.tooltip) })),
      ...(service ? protectionBadges(service, proxy, translator) : []),
      ...(stream ? streamAccessBadges(stream, translator) : []),
      ...(service ? extraBadges(service, proxy, readOnlyHint(service, t), t).filter((badge) => badge.key === 'shadowed' || badge.key === 'readonly' || badge.key === 'client-cert') : []),
    ];
    return (
      <tr key={row.id} className={actions.fresh.has(row.id) ? 'is-fresh-row' : undefined}>
        <td className="target-main">
          <StateMark row={row} />
          <div className="target-main__body">
            <div className="target-main__head">
              {editable ? (
                <button type="button" className="target-name" onClick={edit}>
                  {title}
                </button>
              ) : (
                <span className="target-name">{title}</span>
              )}
              {row.otherNames.length > 0 && (
                <span className="badge-status badge-neutral" data-tooltip={row.otherNames.join(', ')}>
                  +{row.otherNames.length}
                </span>
              )}
              {stream?.name && stream.port !== null && stream.domains.length === 0 && (
                <span className="badge-status badge-neutral">{t('Port {port}', { port: stream.port })}</span>
              )}
              {run ? (
                <span className="badge-status badge-neutral">
                  <Loader2 size={12} className="spin" />
                  {t(run.phase ?? 'Wird geschrieben')}
                </span>
              ) : (
                badges.map((badge) => <Badge key={badge.key} badge={badge} />)
              )}
              {group && (
                <button
                  type="button"
                  className="badge-status target-group"
                  onClick={() => onGroup(group)}
                  data-tooltip={t('Nur diese Gruppe zeigen')}
                >
                  {group.title}
                </button>
              )}
            </div>
            <div className="target-destination">
              <ArrowRight size={14} aria-hidden="true" />
              <span className="mono">{row.destinations[0] ?? t('kein Ziel eingetragen')}</span>
              {row.destinations.length > 1 && (
                <span className="badge-status badge-neutral" data-tooltip={row.destinations.slice(1).join(', ')}>
                  +{row.destinations.length - 1}
                </span>
              )}
              <TargetKindMark kind={row.kind} />
            </div>
          </div>
        </td>
        <td className="target-col-kind">
          <TargetKindMark kind={row.kind} />
        </td>
        <td className="target-col-traffic">
          <TrafficCell row={row} since={since} />
        </td>
        <td className="target-col-response">
          <ResponseCell row={row} />
        </td>
        {/* Solange sein Vorgang läuft, kennt das Formular noch den alten Stand: gespeichert nähme er die Änderung zurück. */}
        <td className="target-col-menu">
          {run || actions.lockingId === `${proxy.$id}:${row.id}` ? (
            <Loader2 size={16} className="spin target-card__busy" aria-hidden="true" />
          ) : (
          <ShellMenu
            triggerClassName="btn btn-ghost btn-icon btn-sm"
            ariaLabel={t('Aktionen für {name}', { name: title })}
            trigger={<Ellipsis size={16} />}
          >
            {(close) =>
              service ? (
                <ServiceMenu
                  service={service}
                  surface={false}
                  close={close}
                  onEdit={edit}
                  onDuplicate={() => actions.duplicate(service)}
                  onToggleLock={() => actions.toggleLock(proxy, service)}
                  onTogglePause={() => actions.togglePause(proxy, service)}
                  onDelete={() => actions.remove(proxy, service)}
                />
              ) : (
                stream && (
                  <StreamMenu
                    stream={stream}
                    close={close}
                    onEdit={edit}
                    onDuplicate={() => actions.duplicateStream(stream)}
                    onDelete={() => actions.removeStream(proxy, stream)}
                  />
                )
              )
            }
          </ShellMenu>
          )}
        </td>
      </tr>
    );
  };

  return (
    <section className="table-wrap sys-block target-list">
      <table className="table">
        <thead>
          <tr>
            <SortHead by="name" label={t('Ziel')} order={order} onOrder={onOrder} />
            <th className="target-col-kind">{t('Typ')}</th>
            <SortHead by="requests" label={t('Letzte 24 Stunden')} order={order} onOrder={onOrder} className="target-col-traffic" />
            <SortHead by="response" label={t('Antwortzeit')} order={order} onOrder={onOrder} className="target-col-response" />
            <th className="target-col-menu" aria-label={t('Aktionen')} />
          </tr>
        </thead>
        <tbody>
          {sections.map(({ key, title, rows }) => (
            <Fragment key={key}>
              {title !== null && (
                <tr className="target-section">
                  <th colSpan={5} scope="colgroup">
                    {key === 'locked' && <Lock size={14} aria-hidden="true" />}
                    {t(title)}
                    <small>{plural(rows.length, { one: '{count} Ziel', other: '{count} Ziele' })}</small>
                  </th>
                </tr>
              )}
              {rows.map(renderRow)}
            </Fragment>
          ))}
        </tbody>
      </table>
    </section>
  );
}
