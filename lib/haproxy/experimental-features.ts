/**
 * Was experimentell ist, einzeln schaltbar unter „Allgemein“, und welche Einstellungen der Schutzregeln
 * dazugehören. Rein, damit Oberfläche und Server dieselbe Liste haben. Wie umgeschaltet wird, steht in
 * `experimental.ts`.
 */

import type { ShieldSettings } from './shield';

export const EXPERIMENTAL_FEATURES = ['patterns', 'behaviour', 'lists', 'bot'] as const;

export type ExperimentalFeature = (typeof EXPERIMENTAL_FEATURES)[number];

/** Was jede Einstellung voraussetzt. Die Ausnahmen gelten für alle Regeln und stehen nicht hier. */
export const FIELD_NEEDS: Partial<Record<keyof ShieldSettings, readonly ExperimentalFeature[]>> = {
  probes: ['patterns'],
  ban: ['patterns'],
  guard: ['behaviour'],
  lists: ['lists'],
  // Wer auf einer Liste steht, löst erst die Aufgabe der Bot-Prüfung.
  checks: ['lists', 'bot'],
  bot: ['bot'],
  surgeRate: ['bot'],
  difficulty: ['bot'],
};

/** Aus einer Einstellung, einer Zeile von vor der Wahl (an oder aus) oder einem Request-Rumpf. In fester Reihenfolge. */
export function readExperimental(value: unknown): ExperimentalFeature[] {
  if (value === false) return [];
  return Array.isArray(value) ? EXPERIMENTAL_FEATURES.filter((feature) => value.includes(feature)) : [...EXPERIMENTAL_FEATURES];
}

export function fieldAllowed(field: keyof ShieldSettings, features: readonly ExperimentalFeature[]): boolean {
  return (FIELD_NEEDS[field] ?? []).every((feature) => features.includes(feature));
}

/** Was zu ausgeschalteten Funktionen gehört, steht danach auf der Vorgabe. */
export function maskShield(settings: ShieldSettings, features: readonly ExperimentalFeature[], defaults: ShieldSettings): ShieldSettings {
  return Object.fromEntries(
    (Object.keys(defaults) as (keyof ShieldSettings)[]).map((field) => [field, (fieldAllowed(field, features) ? settings : defaults)[field]])
  ) as unknown as ShieldSettings;
}
