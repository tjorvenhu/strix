'use client';

import Link from 'next/link';
import { BarChart3, Copy, ExternalLink, Lock, LockOpen, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { backendCaName, isWildcardDomain, type BackendTls, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import { useT } from '@/lib/i18n/react';
import type { Translator } from '@/lib/i18n/translate';
import { TargetCard } from './TargetCard';
import { extraBadges, healthBadge, protectionBadges } from './serviceBadges';
import type { ProxyRow } from './types';

interface Props {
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
  onToggleLock: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onTogglePause: () => void;
  onDelete: () => void;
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
  onToggleLock,
  onEdit,
  onDuplicate,
  onTogglePause,
  onDelete,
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
  const readOnlyReason =
    service.extras.length > 0
      ? t('Nicht abgebildet: {extras}', { extras: service.extras.join(' · ') })
      : t('Von Hand geändert, deshalb hier nicht zu bearbeiten');
  // Über dieses Ziel läuft die Adresse von Strix, die Route lehnt das Entfernen ab (`protected.ts`).
  const surface = proxy.surface?.serviceId === service.id;
  const locked = service.lockedDomains.length > 0;
  const [name = service.id, ...more] = service.domains;

  return (
    <TargetCard
      title={name}
      titleHint={t('{domains} · Dienst-ID {id}', { domains: service.domains.join(', ') || service.id, id: service.id })}
      more={more}
      destinations={
        service.redirect
          ? [{ key: 'redirect', address: service.redirect.to }]
          : service.servers.map((server) => ({
              key: server.name,
              address: server.target,
              secure: server.tls === 'off' ? undefined : tlsHint(server.tls, service.backendVerifyHost, t),
            }))
      }
      emptyText={t('kein Ziel eingetragen')}
      badges={[
        healthBadge(service, health, t),
        ...protectionBadges(service, proxy, translator),
        ...extraBadges(service, proxy, readOnlyReason, t),
      ]}
      pending={pending}
      fresh={fresh}
      onOpen={onEdit}
      lockedReason={service.editable ? null : readOnlyReason}
      menu={(close) => {
        const run = (action: () => void) => () => {
          close();
          action();
        };
        return (
          <>
            {!isWildcardDomain(name) && (
              <a role="menuitem" className="shell-menu__item" href={`https://${name}`} target="_blank" rel="noreferrer" onClick={close}>
                <ExternalLink size={16} />
                {t('Seite öffnen')}
              </a>
            )}
            {/* Auch für einen Eintrag, den Strix nur lesen kann: gerade über den will man etwas wissen. */}
            <Link
              role="menuitem"
              className="shell-menu__item"
              href={`/reverse-proxy/statistiken?dienst=${encodeURIComponent(service.id)}`}
              onClick={close}
            >
              <BarChart3 size={16} />
              {t('Statistik')}
            </Link>
            <div className="shell-menu__sep" role="separator" />
            <button type="button" role="menuitem" className="shell-menu__item" onClick={run(onEdit)} disabled={!service.editable}>
              <Pencil size={16} />
              {t('Bearbeiten')}
            </button>
            {!surface && (
              <button type="button" role="menuitem" className="shell-menu__item" onClick={run(onDuplicate)} disabled={!service.editable}>
                <Copy size={16} />
                {t('Duplizieren')}
              </button>
            )}
            <div className="shell-menu__sep" role="separator" />
            {/* Der Knopf kennt zwei Handlungen: alles sperren oder alles öffnen. Einzelne Domains stehen im Dialog. */}
            <button type="button" role="menuitem" className="shell-menu__item" onClick={run(onToggleLock)} disabled={!service.editable}>
              {locked ? <LockOpen size={16} /> : <Lock size={16} />}
              {locked ? t('Sperre lösen') : t('Sperren')}
            </button>
            {/* Eine Weiterleitung hat nichts, was sich pausieren ließe, und ohne die Oberfläche käme niemand mehr hierher. */}
            {!service.redirect && !surface && (
              <button type="button" role="menuitem" className="shell-menu__item" onClick={run(onTogglePause)} disabled={!service.editable}>
                {service.paused ? <Play size={16} /> : <Pause size={16} />}
                {service.paused ? t('Fortsetzen') : t('Pausieren')}
              </button>
            )}
            <div className="shell-menu__sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              className="shell-menu__item is-danger"
              onClick={run(onDelete)}
              disabled={!service.removable || surface}
            >
              <Trash2 size={16} />
              {t('Entfernen')}
            </button>
          </>
        );
      }}
    />
  );
}
