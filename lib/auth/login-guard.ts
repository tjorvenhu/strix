/**
 * Die Grenze der Fehlversuche je Konto und Tag, für jede Anmeldung mit Passwort: an der
 * Oberfläche und vor den Websites. Ein Topf für beide, sonst hätte, wer rät, doppelt so
 * viele Versuche.
 *
 * Die Zähler je Viertelstunde bremsen nur: zehn Versuche sind am Tag fast tausend. Wer über
 * viele Adressen ein Passwort rät, hat mit dieser Grenze am Tag dreißig. Gezählt wird, was
 * als E-Mail eingegeben wurde, ob es das Konto gibt oder nicht: die Antwort verrät so
 * nichts. Eine gelungene Anmeldung leert den Zähler. Passkeys gehen an der Sperre vorbei.
 *
 * Mit einem neuen Passwort zählen die Versuche gegen das alte nicht mehr, auf jedem Weg
 * (Mail, anderes Konto, `strix-admin reset-password`). Abgelesen am Zugang selbst und nicht
 * beim Zurücksetzen geleert: `strix-admin` läuft am Server vorbei, und der Zähler liegt in ihm.
 */

import { msg, type Message } from '../i18n/translate';
import { failuresBlocked } from '../rate-limit';
import type { Standing } from './roles';
import { passwordChangedAt } from './users';

export const FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const FAILURES_PER_DAY = 30;
export const TOO_MANY = msg('Zu viele Anmeldeversuche. Bitte warten Sie 15 Minuten.');
export const LOCKED = msg('Zu viele Fehlversuche für dieses Konto. Die Anmeldung mit Passwort ist bis zu 24 Stunden gesperrt.');

/** Für wen die Oberfläche zu ist, auch mit richtigem Passwort. */
export const CLOSED: Partial<Record<Standing, Message>> = {
  website: msg('Dieses Konto ist nur für Websites da. Melden Sie sich direkt auf der Website an.'),
  blocked: msg('Dieses Konto ist gesperrt.'),
};

/** `account`: die eingegebene Adresse, kleingeschrieben und gekürzt. */
export function failureKeyFor(account: string): string {
  return `login-failures:${account}`;
}

/** Ob die Anmeldung mit Passwort für diese Adresse gesperrt ist. `account` wie bei `failureKeyFor`. */
export async function loginLocked(account: string): Promise<boolean> {
  const blockedWithin = (windowMs: number) => failuresBlocked(failureKeyFor(account), FAILURES_PER_DAY, windowMs).blocked;
  if (!blockedWithin(FAILURE_WINDOW_MS)) return false;
  const changedAt = await passwordChangedAt(account);
  return changedAt === null || blockedWithin(Math.min(FAILURE_WINDOW_MS, Date.now() - changedAt));
}
