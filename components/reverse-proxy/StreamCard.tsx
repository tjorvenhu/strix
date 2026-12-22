'use client';

import { EyeOff, Pencil, Scale, ShieldAlert, ShieldOff, Trash2 } from 'lucide-react';
import type { ServiceHealth } from '@/lib/haproxy/config';
import { STREAM_BALANCE_LABELS, type HaproxyStream } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import { HEALTH_BADGES, TargetCard, type TargetBadge } from './TargetCard';

interface Props {
  stream: HaproxyStream;
  pendingPhase?: string | null;
  pendingKind?: 'write' | 'delete';
  fresh?: boolean;
  health: ServiceHealth;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Eine TCP-Weiterleitung, in derselben Karte wie ein Ziel mit Domain.
 *
 * Die auffälligste Marke ist die offene: hinter einem durchgereichten Port liegt kein
 * Zertifikat und womöglich keine Anmeldung. Ohne Absenderliste ist sie deshalb rot.
 */
export default function StreamCard({
  stream,
  pendingPhase,
  pendingKind = 'write',
  fresh = false,
  health,
  onEdit,
  onDelete,
}: Props) {
  const { t } = useT();
  const readOnlyReason =
    stream.extras.length > 0
      ? t('Nicht abgebildet: {extras}', { extras: stream.extras.join(' · ') })
      : t('Außerhalb von Strix angelegt, deshalb hier nicht zu bearbeiten');
  const state = HEALTH_BADGES[health];
  const badges: TargetBadge[] = [
    { key: 'health', label: t(state.label), icon: <span className="dot" />, tone: state.tone, tooltip: t(state.tooltip) },
    stream.allowedSources.length === 0
      ? {
          key: 'open',
          tone: 'danger',
          icon: <ShieldOff size={12} />,
          label: t('Von überall'),
          tooltip: t(
            'Keine Absenderliste: der Port nimmt Verbindungen von jeder Adresse an. Was dahinter liegt, ist die einzige Prüfung, die noch stattfindet.'
          ),
        }
      : {
          key: 'limited',
          tone: 'warning',
          icon: <ShieldAlert size={12} />,
          label:
            stream.allowedSources.length === 1
              ? stream.allowedSources[0]
              : t('{count} Absender', { count: stream.allowedSources.length }),
          tooltip: t('Nur erreichbar von {addresses}. Alles andere wird abgewiesen, bevor ein Byte gelesen wird.', {
            addresses: stream.allowedSources.join(', '),
          }),
        },
    ...(stream.balance
      ? [{
          key: 'balance',
          icon: <Scale size={12} />,
          label: t(STREAM_BALANCE_LABELS[stream.balance]),
          tooltip: t('Wie die Verbindungen auf die Ziele verteilt werden'),
        }]
      : []),
    ...(stream.editable ? [] : [{ key: 'readonly', icon: <EyeOff size={12} />, label: t('Nur lesbar'), tooltip: readOnlyReason }]),
  ];

  const phase = pendingPhase ? t(pendingPhase) : null;
  return (
    <TargetCard
      title={stream.port === null ? t('Port unbekannt') : t('Port {port}', { port: stream.port })}
      titleHint={t(
        'TCP-Weiterleitung {id} · Port {port} · Erreichbar von außen nur, wenn der Port auch in der Firewall freigegeben ist',
        { id: stream.id, port: stream.port ?? t('unbekannt') }
      )}
      destinations={stream.servers.map((server) => ({ key: server.name, address: server.target }))}
      emptyText={t('kein Ziel eingetragen')}
      badges={badges}
      pending={phase !== null && pendingKind === 'delete' ? t('Wird entfernt · {phase}', { phase }) : phase}
      fresh={fresh}
      onOpen={onEdit}
      lockedReason={stream.editable ? null : readOnlyReason}
      menu={(close) => (
        <>
          <button
            type="button"
            role="menuitem"
            className="shell-menu__item"
            disabled={!stream.editable}
            onClick={() => {
              close();
              onEdit();
            }}
          >
            <Pencil size={16} />
            {t('Bearbeiten')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="shell-menu__item is-danger"
            disabled={!stream.removable}
            onClick={() => {
              close();
              onDelete();
            }}
          >
            <Trash2 size={16} />
            {t('Entfernen')}
          </button>
        </>
      )}
    />
  );
}
