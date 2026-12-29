import { msgid } from '@/lib/i18n/translate';
import type { HaproxyAction } from '@/lib/types';

/** Wie ein Vorgang an HAProxy in den Listen heißt: „Logs, Vorgänge“ und „HAProxy, Fassungen“. */
export const ACTION_LABELS: Record<HaproxyAction, string> = {
  create: msgid('Angelegt'),
  update: msgid('Geändert'),
  delete: msgid('Entfernt'),
  settings: msgid('Einstellungen'),
  'scope-add': msgid('Gruppe angelegt'),
  'scope-remove': msgid('Gruppe entfernt'),
  // Sie stehen als eigene Wörter da und nicht unter „Angelegt": in der Zeile
  // steht statt einer Domain ein Port, und wer die Historie liest, soll das am
  // Etikett sehen und nicht erst an der Spalte daneben.
  'stream-create': msgid('TCP angelegt'),
  'stream-update': msgid('TCP geändert'),
  'stream-delete': msgid('TCP entfernt'),
  certificate: msgid('Zertifikat'),
  import: msgid('Import'),
  'version-restore': msgid('Fassung zurückgeholt'),
  takeover: msgid('Übernahme'),
  'trial-end': msgid('Ports übergeben'),
};
