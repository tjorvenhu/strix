'use client';

import { EntityGrid } from '@/components/EntityCard';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import ServiceCard from './ServiceCard';
import StreamCard from './StreamCard';
import { TrafficLine } from './TargetTraffic';
import { runForEntry } from './pendingRuns';
import type { TargetRow, TargetSection } from './targetList';
import type { TargetActions } from './useTargetActions';

/** Die Ziele als Karten: weniger auf einen Blick als in der Liste, dafür alle Marken und alle Adressen. */
export default function TargetCards({ sections, actions }: { sections: TargetSection[]; actions: TargetActions }) {
  const { t } = useT();

  const card = ({ id, proxy, service, stream, ...rest }: TargetRow) => {
    const run = runForEntry(actions.pendingRuns, id);
    const shared = {
      health: proxy.health[id] ?? ('unknown' as const),
      pendingPhase: run ? (run.phase ?? msgid('Wird geschrieben')) : null,
      pendingKind: run?.kind ?? ('write' as const),
      fresh: actions.fresh.has(id),
      footer: <TrafficLine row={{ id, proxy, service, stream, ...rest }} />,
    };
    if (service) {
      return (
        <ServiceCard
          key={id}
          {...shared}
          proxy={proxy}
          service={service}
          busy={actions.lockingId === `${proxy.$id}:${id}`}
          onToggleLock={() => actions.toggleLock(proxy, service)}
          onEdit={() => actions.edit(proxy, service)}
          onDuplicate={() => actions.duplicate(service)}
          onTogglePause={() => actions.togglePause(proxy, service)}
          onDelete={() => actions.remove(proxy, service)}
        />
      );
    }
    return (
      stream && (
        <StreamCard
          key={id}
          {...shared}
          stream={stream}
          onEdit={() => actions.editStream(proxy, stream)}
          onDuplicate={() => actions.duplicateStream(stream)}
          onDelete={() => actions.removeStream(proxy, stream)}
        />
      )
    );
  };

  return sections.map(({ group, rows }) => (
    <section key={group?.scope ?? ''} className="sys-block">
      {(group || sections.length > 1) && (
        <div className="section-header">
          <h2 className="section-title">
            {group?.title ?? t('Weitere')}
            <span className="section-count">{rows.length}</span>
          </h2>
        </div>
      )}
      <EntityGrid size="compact">{rows.map(card)}</EntityGrid>
    </section>
  ));
}
