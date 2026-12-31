/**
 * Das eigene Passwort noch einmal verlangen: für Schritte, die eine offene Sitzung allein
 * nicht tragen soll. Das sind die, nach denen jemand einen eigenen Zugang mit allen Rechten
 * hätte (Verwalterkonto, API-Key mit „Alles“), und die, die private Schlüssel herausgeben
 * oder alles ersetzen (Sicherung).
 *
 * Wer sich nur über einen Anbieter anmeldet, hat keines. Für ihn zählt eine frische Anmeldung, bei der
 * ihn der Anbieter wirklich gefragt hat (`external-session.ts`): an einem offenen Rechner meldet der
 * Anbieter sonst jeden still wieder an.
 *
 * Alle Stellen teilen sich einen Zähler, sonst bekäme ein Ratender je Stelle neue Versuche.
 * Gezählt wird vor der Prüfung: gleichzeitige Anfragen kämen sonst alle durch.
 */

import { ApiError } from '../api';
import { msg } from '../i18n';
import { clearFailures, rateLimit } from '../rate-limit';
import { sessionStart } from '../session';
import { hasPassword, verifyPassword } from './users';

const TRIES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const FRESH_MS = 15 * 60 * 1000;

export async function requireOwnPassword(session: { userId: string }, password: unknown): Promise<void> {
  if (!password && !(await hasPassword(session.userId))) {
    const { at, fresh } = await sessionStart();
    if (Date.now() - at > FRESH_MS) throw new ApiError(msg('Ihre Anmeldung ist älter als 15 Minuten. Melden Sie sich dafür neu an.'), 403);
    if (!fresh) throw new ApiError(msg('Der Anbieter hat Sie ohne neue Eingabe angemeldet. Klicken Sie auf „Neu anmelden“ und weisen Sie sich dort noch einmal aus.'), 403);
    return;
  }
  if (typeof password !== 'string' || !password) throw new ApiError(msg('Bitte geben Sie Ihr Passwort ein.'));

  const key = `own-password:${session.userId}`;
  if (!rateLimit(key, TRIES, WINDOW_MS).success) {
    throw new ApiError(msg('Zu viele Versuche. Bitte warten Sie 15 Minuten.'), 429);
  }
  if (!(await verifyPassword(session.userId, password))) throw new ApiError(msg('Ihr Passwort stimmt nicht.'));
  clearFailures(key);
}
