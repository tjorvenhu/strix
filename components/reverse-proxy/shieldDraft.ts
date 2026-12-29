/** Der Entwurf der Seite „Schutzregeln“, ohne React: was das Formular hält und was davon in die Datei passt. */

import { DEFAULT_SHIELD, type BanDuration, type ShieldSettings } from '@/lib/haproxy/shield';

/** Was das Formular hält: Zahlen als Text, damit man sie leeren und neu tippen kann. */
export interface ShieldDraft extends Omit<ShieldSettings, 'ban' | 'guard' | 'surgeRate'> {
  ban: { hits: string; duration: BanDuration } | null;
  /** Leeres Feld heißt: das wird nicht gezählt. */
  guard: { logins: string; scans: string; duration: BanDuration } | null;
  surgeRate: string;
}

export function toDraft(settings: ShieldSettings): ShieldDraft {
  return {
    ...settings,
    ban: settings.ban ? { hits: String(settings.ban.hits), duration: settings.ban.duration } : null,
    guard: settings.guard
      ? {
          logins: settings.guard.logins === null ? '' : String(settings.guard.logins),
          scans: settings.guard.scans === null ? '' : String(settings.guard.scans),
          duration: settings.guard.duration,
        }
      : null,
    surgeRate: String(settings.surgeRate),
    freePaths: settings.freePaths.length > 0 ? [...settings.freePaths] : [''],
    freeIps: settings.freeIps.length > 0 ? [...settings.freeIps] : [''],
  };
}

type Rules = Pick<ShieldSettings, 'probes' | 'lists' | 'bot'> & { guard: unknown };

/** Ob irgendwo eine Bot-Prüfung läuft. `botTargets`: mindestens ein Ziel hat sie selbst eingeschaltet. */
export function botCheckActive({ bot }: Pick<Rules, 'bot'>, botTargets: boolean): boolean {
  return bot !== 'targets' || botTargets;
}

/** Ob eine Regel eingeschaltet ist. Ohne eine schreibt `shieldLines` keinen Block, also auch keine Ausnahmen. */
export function anyRuleActive(rules: Rules, botTargets: boolean): boolean {
  return rules.probes !== 'off' || rules.guard !== null || rules.lists.length > 0 || botCheckActive(rules, botTargets);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const entries = (values: string[]) => values.map((value) => value.trim()).filter(Boolean);

/**
 * Was gespeichert wird. Was die Datei bei dieser Auswahl nicht halten kann, geht als Vorgabe
 * hinaus, wie sie danach auch gelesen wird: sonst wäre das Formular nach dem Speichern weiter
 * „ungespeichert“. Im Entwurf bleibt es stehen, falls jemand die Regel wieder einschaltet.
 */
export function toSettings(draft: ShieldDraft, botTargets: boolean): ShieldSettings {
  const active = anyRuleActive(draft, botTargets);
  return {
    ...draft,
    ban: draft.ban && draft.probes === 'block' ? { hits: Number(draft.ban.hits), duration: draft.ban.duration } : null,
    guard: draft.guard
      ? {
          logins: draft.guard.logins.trim() === '' ? null : Number(draft.guard.logins),
          scans: draft.guard.scans.trim() === '' ? null : Number(draft.guard.scans),
          duration: draft.guard.duration,
        }
      : null,
    surgeRate: draft.bot === 'surge' ? Number(draft.surgeRate) : DEFAULT_SHIELD.surgeRate,
    difficulty: botCheckActive(draft, botTargets) ? draft.difficulty : DEFAULT_SHIELD.difficulty,
    freePaths: active ? entries(draft.freePaths) : [],
    freeIps: active ? entries(draft.freeIps) : [],
  };
}

/** Nach einem gelungenen Speichern weg mit dem Entwurf, außer jemand hat inzwischen weitergetippt. */
export function draftAfterSave(draft: ShieldDraft | null, sent: ShieldDraft): ShieldDraft | null {
  return same(draft, sent) ? null : draft;
}

/** Zeile für Zeile: was in der Datei dazukam oder wegfiel, gilt auch im Entwurf, alles andere entscheidet er. */
function rebaseEntries(rows: string[], base: readonly string[], next: readonly string[]): string[] {
  const kept = rows.filter((row) => !base.includes(row.trim()) || next.includes(row.trim()));
  const present = entries(kept);
  const added = next.filter((entry) => !base.includes(entry) && !present.includes(entry));
  if (added.length === 0) return kept.length > 0 ? kept : [''];
  return present.length > 0 ? [...kept, ...added] : added;
}

/**
 * Den Entwurf auf einen neuen Stand der Datei setzen. `base`: der Stand, von dem er ausging.
 * Was niemand angefasst hat, kommt neu herein. Sonst nähme das nächste Speichern zurück, was
 * inzwischen anderswo geändert wurde, etwa eine Ausnahme aus „Abgewiesen“ oder über die API.
 */
export function rebaseDraft(draft: ShieldDraft, base: ShieldSettings, next: ShieldSettings): ShieldDraft {
  const from = toDraft(base);
  const to = toDraft(next);
  const untouched = (Object.keys(to) as (keyof ShieldDraft)[]).filter((field) => same(draft[field], from[field]));
  return {
    ...draft,
    ...Object.fromEntries(untouched.map((field) => [field, to[field]])),
    freePaths: rebaseEntries(draft.freePaths, base.freePaths, next.freePaths),
    freeIps: rebaseEntries(draft.freeIps, base.freeIps, next.freeIps),
  };
}
