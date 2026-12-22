/**
 * Die Grenze der Fehlversuche je Konto und Tag, für jede Anmeldung mit Passwort: an der
 * Oberfläche und vor den Websites. Ein Topf für beide, sonst hätte, wer rät, doppelt so
 * viele Versuche.
 *
 * Die Zähler je Viertelstunde bremsen nur: zehn Versuche sind am Tag fast tausend. Wer über
 * viele Adressen ein Passwort rät, hat mit dieser Grenze am Tag dreißig. Gezählt wird, was
 * als E-Mail eingegeben wurde, ob es das Konto gibt oder nicht: die Antwort verrät so
 * nichts. Eine gelungene Anmeldung leert den Zähler. Passkeys und `strix-admin
 * reset-password` gehen an der Sperre vorbei.
 */

import { msg } from '../i18n/translate';

export const FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const FAILURES_PER_DAY = 30;
export const TOO_MANY = msg('Zu viele Anmeldeversuche. Bitte warten Sie 15 Minuten.');
export const LOCKED = msg('Zu viele Fehlversuche für dieses Konto. Die Anmeldung mit Passwort ist bis zu 24 Stunden gesperrt.');

/** `account`: die eingegebene Adresse, kleingeschrieben und gekürzt. */
export function failureKeyFor(account: string): string {
  return `login-failures:${account}`;
}
