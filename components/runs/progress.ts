/**
 * Aus einem Lauf wird das, was man sehen will: wenige grobe Schritte, einer davon
 * läuft. Kommandos, Pfade und Ausgaben stehen nur unter „Technische Details".
 *
 * Rein und ohne React, damit die Regeln einen Test haben.
 */

import { msgid } from '@/lib/i18n/translate';
import { haproxyPhases } from '@/components/runPhases';
import type { RunRef } from './runs';
import type { RunView } from './sources';

export type StageIcon = 'read' | 'dns' | 'certificate' | 'check' | 'live' | 'clean' | 'work';

export interface Stage {
  key: string;
  icon: StageIcon;
  /** Was gerade geschieht, ein deutscher Schlüssel. */
  doing: string;
  /** Kurz, für die Reihe im Fenster. */
  label: string;
}

const HAPROXY_STAGES: Record<string, Stage> = {
  dns: { key: 'dns', icon: 'dns', doing: msgid('DNS-Eintrag wird gesetzt'), label: msgid('DNS') },
  preflight: { key: 'preflight', icon: 'read', doing: msgid('Wird vorbereitet'), label: msgid('Vorbereiten') },
  certificate: {
    key: 'certificate',
    icon: 'certificate',
    doing: msgid('Zertifikat wird eingerichtet'),
    label: msgid('Zertifikat'),
  },
  checking: { key: 'checking', icon: 'check', doing: msgid('Alles wird geprüft'), label: msgid('Prüfen') },
  installing: { key: 'installing', icon: 'live', doing: msgid('Wird live geschaltet'), label: msgid('Live schalten') },
  cleanup: { key: 'cleanup', icon: 'clean', doing: msgid('Wird aufgeräumt'), label: msgid('Aufräumen') },
};

/** Was nicht jeder Lauf dieser Art tut. Gezeigt wird es erst, wenn er es wirklich tut. */
const OPTIONAL = new Set(['dns', 'cleanup']);

export interface RunProgress {
  stages: Stage[];
  /** Der Schritt, der gerade läuft. `stages.length`: alle sind durch. `-1`: noch keiner. */
  index: number;
  /** Wartet hinter einem anderen Vorgang. */
  queued: boolean;
}

/**
 * `seen`: die Phasen, die dieser Lauf schon gemeldet hat. Ein Ändern ohne neue
 * Domain richtet kein Zertifikat ein, und einen Schritt zu zeigen, den es nicht
 * gab, wäre gelogen.
 */
export function runProgress(view: RunView | null, seen: ReadonlySet<string>): RunProgress {
  if (!view) return { stages: [], index: -1, queued: false };
  const finished = view.status !== 'running';

  if (view.kind === 'haproxy') {
    const keys = haproxyPhases(view.action).filter((key) => {
      if (seen.has(key)) return true;
      if (OPTIONAL.has(key)) return false;
      return key !== 'certificate' || view.action !== 'update';
    });
    const stages = keys.map((key) => HAPROXY_STAGES[key]).filter(Boolean);
    const at = view.phase ? stages.findIndex((stage) => stage.key === view.phase) : -1;
    return {
      stages,
      index: view.status === 'success' || view.status === 'warning' ? stages.length : at,
      queued: view.phase === 'queued',
    };
  }

  // Die übrigen Arten nennen ihre Schritte selbst: fertige, dahinter die noch kommenden.
  const stage = (label: string, index: number): Stage => ({ key: `${index}-${label}`, icon: 'work', doing: label, label });
  const stages = [...view.steps.map((step) => step.label), ...view.pending].map(stage);
  const failed = view.steps.findIndex((step) => !step.ok);
  return { stages, index: failed !== -1 ? failed : finished ? stages.length : view.steps.length, queued: false };
}

/** Der Satz am Ende. Kurz, und aus Sicht dessen, der es ausgelöst hat. */
export function doneText(view: RunView): string {
  if (view.status === 'warning') return msgid('Fertig, mit Hinweisen');
  switch (view.kind) {
    case 'haproxy':
      switch (view.action) {
        case 'create':
          return msgid('Ist jetzt online');
        case 'update':
          return msgid('Änderung ist live');
        case 'certificate':
          return msgid('Zertifikat ist da');
        case 'stream-create':
          return msgid('Port ist offen');
        case 'stream-update':
          return msgid('Änderung ist live');
        case 'delete':
        case 'stream-delete':
        case 'scope-remove':
          return msgid('Ist entfernt');
        case 'scope-add':
          return msgid('Ist angelegt');
        case 'import':
          return msgid('Übernommen und live');
        case 'version-restore':
          return msgid('Fassung ist wieder aktiv');
        case 'takeover':
          return msgid('Übernommen und live');
        case 'trial-end':
          return msgid('HAProxy lauscht auf den eigentlichen Ports');
        default:
          return msgid('Gespeichert und aktiv');
      }
    case 'update':
      return msgid('Ist auf dem neuesten Stand');
    case 'backup':
      return msgid('Sicherung ist geschrieben');
    case 'restore':
      return msgid('Ist zurückgespielt');
    case 'sync':
      return msgid('Alle Knoten sind gleich');
    default:
      return msgid('Ist übernommen');
  }
}

/** Worum es geht, in einem Namen. `null`: der Aufrufer nimmt den Titel des Laufs. */
export function runSubject(view: RunView | null, ref: RunRef): string | null {
  return ref.label ?? view?.title ?? null;
}

/**
 * Wie voll der Ring ist, von 0 bis 1. Innerhalb eines Schritts steht er bei vier
 * Fünfteln davon: er läuft auf das Ende zu und kommt erst an, wenn der Schritt vorbei ist.
 */
export function ringShare(index: number, count: number): number {
  if (count === 0 || index < 0) return 0.04;
  if (index >= count) return 1;
  return (index + 0.8) / count;
}
