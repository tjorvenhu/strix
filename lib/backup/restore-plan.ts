/**
 * Die Schritte des Zurückspielens und wie sie heißen. Getrennt von `restore-script.ts`: das Fenster der
 * Läufe braucht sie auf jeder Seite, und das Skript des Helfers soll nicht mit in den Browser.
 */

import { msgid } from '../i18n/translate';

export type RestoreStep =
  | 'backup'
  | 'handover'
  | 'prepare'
  | 'stop'
  | 'database'
  | 'files'
  | 'check'
  | 'reload'
  | 'start'
  | 'key'
  | 'rollback_files'
  | 'rollback_database'
  | 'rollback_reload'
  | 'aborted';

/** Die Schritte eines gelungenen Laufs, der Reihe nach. Die Seite zeigt danach, was noch kommt. */
export const RESTORE_PLAN: RestoreStep[] = ['backup', 'handover', 'prepare', 'stop', 'database', 'files', 'check', 'reload', 'start'];

export const RESTORE_STEP_LABELS: Record<RestoreStep, string> = {
  backup: msgid('Aktuellen Stand sichern'),
  handover: msgid('Helfer starten'),
  prepare: msgid('Archiv auspacken'),
  stop: msgid('Strix anhalten'),
  database: msgid('Datenbank einspielen'),
  files: msgid('Dateien tauschen'),
  check: msgid('Konfiguration prüfen'),
  reload: msgid('HAProxy neu laden'),
  start: msgid('Strix starten'),
  key: msgid('Schlüssel prüfen'),
  rollback_files: msgid('Dateien zurücktauschen'),
  rollback_database: msgid('Bisherige Datenbank einspielen'),
  rollback_reload: msgid('HAProxy mit dem bisherigen Stand neu laden'),
  aborted: msgid('Abbruch'),
};
