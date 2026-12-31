'use client';

import Link from '@/ui/tool/Link';
import { BarChart3, Copy, ExternalLink, Lock, LockOpen, Pause, Pencil, Play, Trash2, Eye } from 'lucide-react';
import { isWildcardDomain, type HaproxyService } from '@/lib/haproxy/config';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import { useAllowed } from '@/components/useAllowed';

/** Die Menüs der Ziele: dasselbe auf der Karte in der Gruppe und an der Zeile der Liste „Ziele“. */

function StatsLink({ id, close }: { id: string; close: () => void }) {
  const { t } = useT();
  return (
    <Link role="menuitem" className="shell-menu__item" href={`/reverse-proxy/statistiken?dienst=${encodeURIComponent(id)}`} onClick={close}>
      <BarChart3 size={16} />
      {t('Statistik')}
    </Link>
  );
}

export interface ServiceMenuActions {
  onToggleLock: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onTogglePause: () => void;
  onDelete: () => void;
}

export function ServiceMenu({
  service,
  surface,
  close,
  onToggleLock,
  onEdit,
  onDuplicate,
  onTogglePause,
  onDelete,
}: ServiceMenuActions & {
  service: HaproxyService;
  /** Über dieses Ziel läuft die Adresse von Strix, die Route lehnt das Entfernen ab (`protected.ts`). */
  surface: boolean;
  close: () => void;
}) {
  const { t } = useT();
  const allowed = useAllowed();
  const locked = service.lockedDomains.length > 0;
  const name = service.domains[0] ?? service.id;
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const write = allowed('PATCH /api/haproxy/services/x');
  return (
    <>
      {!isWildcardDomain(name) && (
        <a role="menuitem" className="shell-menu__item" href={`https://${name}`} target="_blank" rel="noreferrer" onClick={close}>
          <ExternalLink size={16} />
          {t('Seite öffnen')}
        </a>
      )}
      {/* Auch für einen Eintrag, den Strix nur lesen kann: gerade über den will man etwas wissen. */}
      <StatsLink id={service.id} close={close} />
      <div className="shell-menu__sep" role="separator" />
      {!write && <ViewItem onClick={run(onEdit)} disabled={!service.editable} />}
      {write && (
        <>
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
      )}
    </>
  );
}

export interface StreamMenuActions {
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function StreamMenu({
  stream,
  close,
  onEdit,
  onDuplicate,
  onDelete,
}: StreamMenuActions & { stream: HaproxyStream; close: () => void }) {
  const { t } = useT();
  const allowed = useAllowed();
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const write = allowed('PATCH /api/haproxy/streams/x');
  return (
    <>
      <StatsLink id={stream.id} close={close} />
      <div className="shell-menu__sep" role="separator" />
      {!write && <ViewItem onClick={run(onEdit)} disabled={!stream.editable} />}
      {write && (
        <>
          <button type="button" role="menuitem" className="shell-menu__item" onClick={run(onEdit)} disabled={!stream.editable}>
            <Pencil size={16} />
            {t('Bearbeiten')}
          </button>
          <button type="button" role="menuitem" className="shell-menu__item" onClick={run(onDuplicate)} disabled={!stream.editable}>
            <Copy size={16} />
            {t('Duplizieren')}
          </button>
          <div className="shell-menu__sep" role="separator" />
          <button type="button" role="menuitem" className="shell-menu__item is-danger" onClick={run(onDelete)} disabled={!stream.removable}>
            <Trash2 size={16} />
            {t('Entfernen')}
          </button>
        </>
      )}
    </>
  );
}

/** Statt „Bearbeiten“ für ein Konto, das nur lesen darf: dasselbe Fenster, ohne Speichern. */
function ViewItem({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  const { t } = useT();
  return (
    <button type="button" role="menuitem" className="shell-menu__item" onClick={onClick} disabled={disabled}>
      <Eye size={16} />
      {t('Ansehen')}
    </button>
  );
}
