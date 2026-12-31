'use client';

import type { ReactNode } from 'react';
import { ArrowRight, Ellipsis, Hourglass, Loader2, LockKeyhole } from 'lucide-react';
import type { ServiceHealth } from '@/lib/haproxy/config';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { ShellMenu } from '@/ui/shell/ShellMenu';
import { TargetKindMark, type TargetKind } from './TargetKindDialog';

/**
 * Die Karte eines Ziels, für Domains (`ServiceCard`) und TCP-Weiterleitungen
 * (`StreamCard`): Name, wohin es geht, und alles, was daran eingestellt ist, als Marken.
 *
 * ── Drei Regeln ──
 *
 * **Alle Marken stehen da.** Sie brechen um, statt nach zweien in ein „+1“ zu fallen:
 * dahinter verschwand genau das, wonach man sucht, die Bot-Prüfung etwa.
 *
 * **Die Karte selbst ist der Knopf zum Bearbeiten**, alles andere steht im Menü. Vier
 * gleich laute Knöpfe je Karte waren auf einer Seite mit zwanzig Zielen achtzig.
 *
 * **Keine Beschriftung, die auf jeder Karte dieselbe ist.** Ein Pfeil und eine Adresse
 * sagen „leitet dorthin“ ohne das Wort „Backend“ darüber.
 */

export interface TargetBadge {
  key: string;
  label: string;
  icon?: ReactNode;
  tooltip?: string;
  /** Vorgabe `neutral`. */
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
}

const TONE = {
  success: 'badge-success',
  warning: 'badge-warning',
  danger: 'badge-danger',
  neutral: 'badge-neutral',
} as const;

export function Badge({ badge }: { badge: TargetBadge }) {
  return (
    <span className={`badge-status ${TONE[badge.tone ?? 'neutral']}`} data-tooltip={badge.tooltip}>
      {badge.icon}
      {badge.label}
    </span>
  );
}

export const HEALTH_BADGES: Record<ServiceHealth, { label: string; tone: NonNullable<TargetBadge['tone']>; tooltip: string }> = {
  up: { label: msgid('Erreichbar'), tone: 'success', tooltip: msgid('HAProxy erreicht alle Ziele dieses Eintrags') },
  partial: { label: msgid('Teilweise erreichbar'), tone: 'warning', tooltip: msgid('HAProxy erreicht einen Teil der Ziele nicht') },
  down: { label: msgid('Nicht erreichbar'), tone: 'danger', tooltip: msgid('HAProxy erreicht kein Ziel dieses Eintrags') },
  // Nicht grün: „nicht geprüft“ ist nicht „in Ordnung“.
  unknown: { label: msgid('Nicht geprüft'), tone: 'neutral', tooltip: msgid('HAProxy prüft dieses Ziel nicht, oder sein Zustand ist nicht bekannt.') },
};

/** Statt „Teilweise erreichbar“: es läuft, aber nur noch über die Reserve. */
export const RESERVE_BADGE = {
  label: msgid('Läuft auf Reserve'),
  tone: 'warning',
  tooltip: msgid('Kein gewöhnliches Ziel antwortet, alles geht an die Reserve'),
} as const;

export interface Destination {
  key: string;
  address: string;
  /** Steht als Schloss davor, etwa wie das Zertifikat geprüft wird. */
  secure?: string;
  /** Steht klein dahinter: springt nur ein, wenn die anderen ausfallen. */
  reserve?: boolean;
}

/** So viele Adressen stehen auf der Karte. Mehr hat nur eine große Lastverteilung. */
const SHOWN = 3;

export function TargetCard({
  kind,
  title,
  more,
  destinations,
  emptyText,
  badges,
  footer,
  pending = null,
  fresh = false,
  onOpen,
  lockedReason,
  menu,
}: {
  kind: TargetKind;
  title: string;
  /** Klein unter dem Namen: weitere Domains, oder der Port einer TCP-Weiterleitung mit Namen. */
  more?: string[];
  destinations: Destination[];
  emptyText: string;
  badges: TargetBadge[];
  /** Eine Zeile unter den Marken, etwa was zuletzt darüber lief. */
  footer?: ReactNode;
  /** Was gerade geschieht. Bis das durch ist, zeigt die Karte noch den alten Stand. */
  pending?: string | null;
  /** Eben angelegt oder geändert: der Rand leuchtet einmal auf. */
  fresh?: boolean;
  onOpen: () => void;
  /** Warum sich der Eintrag nicht bearbeiten lässt. `null`: er lässt sich. */
  lockedReason: string | null;
  menu: (close: () => void) => ReactNode;
}) {
  const { t } = useT();
  const open = pending === null && lockedReason === null;
  return (
    <article className={`target-card${pending !== null ? ' is-working' : fresh ? ' is-fresh' : ''}${open ? ' is-open' : ''}`}>
      <TargetKindMark kind={kind} />
      <header className="target-card__head">
        <h3 className="target-card__title">
          {open ? (
            <button type="button" className="target-card__open" onClick={onOpen}>
              {title}
            </button>
          ) : (
            title
          )}
        </h3>
        {pending === null ? (
          <ShellMenu
            triggerClassName="btn btn-ghost btn-icon btn-sm target-card__menu"
            ariaLabel={t('Aktionen für {name}', { name: title })}
            trigger={<Ellipsis size={16} />}
          >
            {menu}
          </ShellMenu>
        ) : (
          <Loader2 size={16} className="spin target-card__busy" aria-hidden="true" />
        )}
      </header>

      {more && more.length > 0 && <p className="target-card__more">{more.join(', ')}</p>}

      <ul className="target-card__to">
        {destinations.slice(0, SHOWN).map((entry) => (
          <li key={entry.key}>
            <ArrowRight size={14} aria-hidden="true" />
            <span className="mono">{entry.address}</span>
            {entry.secure && (
              <span className="target-card__secure" data-tooltip={entry.secure}>
                <LockKeyhole size={13} aria-label={t('HTTPS')} />
              </span>
            )}
            {entry.reserve && <span className="badge-status badge-neutral">{t('Reserve')}</span>}
          </li>
        ))}
        {destinations.length > SHOWN && (
          <li className="target-card__rest">
            {t('und {count} weitere', { count: destinations.length - SHOWN })}
          </li>
        )}
        {destinations.length === 0 && <li className="target-card__rest">{emptyText}</li>}
      </ul>

      <div className="target-card__badges">
        {pending !== null ? (
          <Badge badge={{ key: 'pending', label: pending, tooltip: t('Der Vorgang läuft. Der Fortschritt steht unten rechts.') }} />
        ) : (
          badges.map((badge) => <Badge key={badge.key} badge={badge} />)
        )}
      </div>
      {footer}
    </article>
  );
}

/**
 * Ein Eintrag, den es noch nicht gibt: das Anlegen läuft. Er steht da, sobald der Vorgang
 * gestartet ist, sonst sähe die Liste minutenlang aus, als wäre der Klick verloren. Ohne
 * Adresse und Marken: was auf der Maschine steht, weiß hier noch niemand.
 */
export function PendingCard({
  title,
  phase,
  queued = false,
}: {
  title: string;
  phase: string | null;
  /** Der Lauf steht am Lock hinter einem anderen und hat noch nicht begonnen. */
  queued?: boolean;
}) {
  const { t } = useT();
  return (
    <article className={`target-card${queued ? '' : ' is-working'}`}>
      <header className="target-card__head">
        <h3 className="target-card__title">{title}</h3>
        {queued ? <Hourglass size={16} className="target-card__busy" /> : <Loader2 size={16} className="spin target-card__busy" />}
      </header>
      <div className="target-card__to" aria-hidden="true">
        <span className="skeleton target-card__blank" />
      </div>
      <div className="target-card__badges">
        <Badge badge={{ key: 'phase', label: phase ? t(phase) : t('Wird eingerichtet') }} />
      </div>
    </article>
  );
}
