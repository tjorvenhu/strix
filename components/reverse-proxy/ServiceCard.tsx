'use client';

import type { ReactNode } from 'react';
import { backendCaName, serviceKind, type BackendTls, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import { useT } from '@/lib/i18n/react';
import type { Translator } from '@/lib/i18n/translate';
import { TargetCard } from './TargetCard';
import { ServiceMenu, type ServiceMenuActions } from './TargetMenu';
import { extraBadges, healthBadge, protectionBadges, readOnlyHint } from './serviceBadges';
import type { ProxyRow } from './types';

interface Props extends ServiceMenuActions {
  proxy: ProxyRow;
  service: HaproxyService;
  /** Während die Sperre umgelegt wird: die halbe Sekunde, in der die Route den Lauf anlegt. */
  busy: boolean;
  /** Der Eintrag wird gerade geschrieben: Zertifikat, Prüfung, Reload. */
  pendingPhase?: string | null;
  pendingKind?: 'write' | 'delete';
  fresh?: boolean;
  /** Was HAProxys eigener Healthcheck über die Ziele sagt. */
  health: ServiceHealth;
  footer?: ReactNode;
}

/** Der Satz zum Schloss vor einer Adresse: ob und wogegen HAProxy das Zertifikat prüft. */
function tlsHint(tls: Exclude<BackendTls, 'off'>, verifyHost: string | null, t: Translator['t']): string {
  const ca = backendCaName(tls);
  const sentence =
    ca !== null
      ? t('HAProxy spricht HTTPS mit dem Ziel und prüft das Zertifikat gegen die Zertifizierungsstelle {name}', { name: ca })
      : tls === 'verify'
        ? t('HAProxy spricht HTTPS mit dem Ziel und prüft das Zertifikat')
        : t('HAProxy spricht HTTPS mit dem Ziel, ohne das Zertifikat zu prüfen');
  return verifyHost ? `${sentence} · ${t('Name im Zertifikat: {host}', { host: verifyHost })}` : sentence;
}

/** Ein Ziel mit Domain. Aufbau und Regeln der Karte stehen in `TargetCard.tsx`. */
export default function ServiceCard({
  proxy,
  service,
  busy,
  pendingPhase,
  pendingKind = 'write',
  fresh = false,
  health,
  footer,
  ...actions
}: Props) {
  const translator = useT();
  const { t } = translator;
  const phase = pendingPhase ? t(pendingPhase) : t('Wird gestartet');
  const pending =
    busy || (pendingPhase !== undefined && pendingPhase !== null)
      ? pendingKind === 'delete'
        ? t('Wird entfernt · {phase}', { phase })
        : phase
      : null;
  const readOnlyReason = readOnlyHint(service, t);
  const surface = proxy.surface?.serviceId === service.id;
  const [name = service.id, ...more] = service.domains;

  return (
    <TargetCard
      kind={serviceKind(service)}
      title={name}
      more={more}
      destinations={
        service.redirect
          ? [{ key: 'redirect', address: service.redirect.to }]
          : service.servers.map((server) => ({
              key: server.name,
              address: server.target,
              reserve: server.backup,
              secure: server.tls === 'off' ? undefined : tlsHint(server.tls, service.backendVerifyHost, t),
            }))
      }
      emptyText={t('kein Ziel eingetragen')}
      badges={[
        healthBadge(service, health, t, proxy.onReserve?.includes(service.id)),
        ...protectionBadges(service, proxy, translator),
        ...extraBadges(service, proxy, readOnlyReason, t),
      ]}
      footer={footer}
      pending={pending}
      fresh={fresh}
      onOpen={actions.onEdit}
      lockedReason={service.editable ? null : readOnlyReason}
      menu={(close) => <ServiceMenu service={service} surface={surface} close={close} {...actions} />}
    />
  );
}
