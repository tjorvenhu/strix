/**
 * Das eigene Passwort noch einmal verlangen: für Schritte, die eine offene Sitzung allein
 * nicht tragen soll. Das sind die, nach denen jemand einen eigenen Zugang mit allen Rechten
 * hätte (Verwalterkonto, API-Key mit „Alles“), und die, die private Schlüssel herausgeben
 * oder alles ersetzen (Sicherung).
 *
 * Wer sich nur über einen Anbieter anmeldet, hat keines. Für ihn zählt eine frische Anmeldung: der
 * Anbieter hat ihn eben erst geprüft (`FRESH_MS`).
 *
 * Alle Stellen teilen sich einen Zähler, sonst bekäme ein Ratender je Stelle neue Versuche.
 * Gezählt wird vor der Prüfung: gleichzeitige Anfragen kämen sonst alle durch.
 */

import { ApiError } from '../api';
import { msg } from '../i18n';
import { clearFailures, rateLimit } from '../rate-limit';
import { sessionStartedAt } from '../session';
import { hasPassword, verifyPassword } from './users';

const TRIES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const FRESH_MS = 15 * 60 * 1000;

export async function requireOwnPassword(session: { userId: string }, password: unknown): Promise<void> {
  if (!password && !(await hasPassword(session.userId))) {
    if (Date.now() - (await sessionStartedAt()) <= FRESH_MS) return;
    throw new ApiError(msg('Ihre Anmeldung ist älter als 15 Minuten. Melden Sie sich dafür neu an.'), 403);
  }
  if (typeof password !== 'string' || !password) throw new ApiError(msg('Bitte geben Sie Ihr Passwort ein.'));

  const key = `own-password:${session.userId}`;
  if (!rateLimit(key, TRIES, WINDOW_MS).success) {
    throw new ApiError(msg('Zu viele Versuche. Bitte warten Sie 15 Minuten.'), 429);
  }
  if (!(await verifyPassword(session.userId, password))) throw new ApiError(msg('Ihr Passwort stimmt nicht.'));
  clearFailures(key);
}
