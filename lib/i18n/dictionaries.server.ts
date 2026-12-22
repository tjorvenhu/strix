/**
 * Die Wörterbücher auf dem Server: alle, sofort. Im Browser steht an dieser Stelle
 * `dictionaries.browser.ts` (`imports` in `package.json`, Bedingung `browser`).
 * Deutsch hat keines, es ist die Quelle.
 */

import { en } from './en';
import type { Locale } from './locale';

export const dictionaries: Partial<Record<Locale, Readonly<Record<string, string>>>> = { en };

/** Auf dem Server ist immer alles da. */
export function loadDictionary(_locale: Locale, _retry = false): Promise<void> | null {
  return null;
}
