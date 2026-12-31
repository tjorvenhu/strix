'use client';

import type { ReactNode } from 'react';
import { EyeOff, Scale } from 'lucide-react';
import type { ServiceHealth } from '@/lib/haproxy/config';
import { STREAM_BALANCE_LABELS, type HaproxyStream } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import { HEALTH_BADGES, RESERVE_BADGE, TargetCard, type TargetBadge } from './TargetCard';
import { streamAccessBadges } from './serviceBadges';
import { streamKind } from './targetList';
import { StreamMenu, type StreamMenuActions } from './TargetMenu';

interface Props extends StreamMenuActions {
  stream: HaproxyStream;
  pendingPhase?: string | null;
  pendingKind?: 'write' | 'delete';
  fresh?: boolean;
  health: ServiceHealth;
  /** Die Reserve ist eingesprungen. */
  onReserve?: boolean;
  footer?: ReactNode;
}

/** Eine TCP-Weiterleitung, in derselben Karte wie ein Ziel mit Domain. */
export default function StreamCard({
  stream,
  pendingPhase,
  pendingKind = 'write',
  fresh = false,
  health,
  onReserve = false,
  footer,
  ...actions
}: Props) {
  const translator = useT();
  const { t } = translator;
  const readOnlyReason =
    stream.extras.length > 0
      ? t('Nicht abgebildet: {extras}', { extras: stream.extras.join(' · ') })
      : t('Außerhalb von Strix angelegt, deshalb hier nicht zu bearbeiten');
  const state = onReserve ? RESERVE_BADGE : HEALTH_BADGES[health];
  const badges: TargetBadge[] = [
    { key: 'health', label: t(state.label), icon: <span className="dot" />, tone: state.tone, tooltip: t(state.tooltip) },
    ...streamAccessBadges(stream, translator),
    ...(stream.balance && stream.servers.filter((server) => !server.backup).length > 1
      ? [{
          key: 'balance',
          icon: <Scale size={12} />,
          label: t(STREAM_BALANCE_LABELS[stream.balance]),
          tooltip: t('Wie die Verbindungen auf die Ziele verteilt werden'),
        }]
      : []),
    ...(stream.editable ? [] : [{ key: 'readonly', icon: <EyeOff size={12} />, label: t('Nur lesbar'), tooltip: readOnlyReason }]),
  ];

  const port = stream.domains.length > 0 ? stream.domains[0] : stream.port === null ? t('Port unbekannt') : t('Port {port}', { port: stream.port });
  const phase = pendingPhase ? t(pendingPhase) : null;
  return (
    <TargetCard
      kind={streamKind(stream)}
      title={stream.name || port}
      more={stream.name ? [port, ...stream.domains.slice(1)] : stream.domains.length > 1 ? stream.domains.slice(1) : undefined}
      destinations={stream.servers.map((server) => ({ key: server.name, address: server.target, reserve: server.backup }))}
      emptyText={t('kein Ziel eingetragen')}
      badges={badges}
      footer={footer}
      pending={phase !== null && pendingKind === 'delete' ? t('Wird entfernt · {phase}', { phase }) : phase}
      fresh={fresh}
      onOpen={actions.onEdit}
      lockedReason={stream.editable ? null : readOnlyReason}
      menu={(close) => <StreamMenu stream={stream} close={close} {...actions} />}
    />
  );
}
