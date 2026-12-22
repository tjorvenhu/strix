/**
 * Die Wörterbücher im Browser: erst, wenn jemand die Sprache benutzt. Das englische wiegt
 * komprimiert 120 KB, mehr als jede Seite, und wer Strix auf Deutsch benutzt, braucht es nie.
 */

import type { Locale } from './locale';

export const dictionaries: Partial<Record<Locale, Readonly<Record<string, string>>>> = {};

let loading: Promise<void> | null = null;
let failed = false;

/**
 * Holt das Wörterbuch einer Sprache. `null`: es ist schon da, oder die Sprache braucht keins.
 *
 * Das Versprechen scheitert nie, die Seite wartet darauf: ohne Wörterbuch steht der deutsche
 * Text da, und das ist besser als keine Seite. Noch einmal versucht wird es nur mit `retry`.
 */
export function loadDictionary(locale: Locale, retry = false): Promise<void> | null {
  if (locale !== 'en' || dictionaries.en || (failed && !retry)) return null;
  loading ??= import('./en').then(
    ({ en }) => {
      dictionaries.en = en;
    },
    () => {
      failed = true;
      loading = null;
    }
  );
  return loading;
}
