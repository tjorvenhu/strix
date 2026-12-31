/**
 * Woran man eine Sitzung erkennt, die ein fremder Anbieter eröffnet hat: am Anfang ihres Tokens. Das
 * vergibt der Server, es steht unterschrieben im Cookie, und Better-Auth schreibt selbst nie einen Strich.
 * Ein eigener Cookie dafür ließe sich weglassen.
 */

import { createHash, randomBytes } from 'node:crypto';

/** So lange gilt sie, auch wenn sie benutzt wird: wer beim Anbieter gesperrt ist, soll bald draußen sein. */
const EXTERNAL_MS = 24 * 60 * 60 * 1000;
/** So kurz darf die Eingabe beim Anbieter her sein, damit die Anmeldung als frisch zählt. */
const JUST_NOW_MS = 5 * 60 * 1000;

const PREFIX = 'ext-';
const FRESH_PREFIX = 'ext-neu-';

const markOf = (provider: string) => `${createHash('sha256').update(provider).digest('hex').slice(0, 12)}-`;

export const externalToken = (fresh: boolean, provider: string): string => (fresh ? FRESH_PREFIX : PREFIX) + markOf(provider) + randomBytes(24).toString('hex');

/** Ob dieser Anbieter die Sitzung eröffnet hat. Eine von vor der Kennung nennt keinen und zählt im Zweifel mit. */
export function openedBy(token: string, provider: string): boolean {
  if (!token.startsWith(PREFIX)) return false;
  const rest = token.slice((provenFresh(token) ? FRESH_PREFIX : PREFIX).length);
  return !rest.includes('-') || rest.startsWith(markOf(provider));
}

export const externalExpired = (token: string, startedAt: number, now = Date.now()): boolean => token.startsWith(PREFIX) && now - startedAt >= EXTERNAL_MS;

/** Ob jemand für diese Sitzung beim Anbieter wirklich etwas eingegeben hat. */
export const provenFresh = (token: string): boolean => token.startsWith(FRESH_PREFIX);

/**
 * `auth_time` sagt, wann sich jemand beim Anbieter zuletzt ausgewiesen hat. Ohne das zählt nur, dass
 * Strix eine neue Eingabe verlangt hat (`asked`): nicht jeder Anbieter schickt die Angabe.
 */
export function justSignedIn(claims: Record<string, unknown>, asked: boolean, now = Date.now()): boolean {
  return typeof claims.auth_time === 'number' ? now - claims.auth_time * 1000 <= JUST_NOW_MS : asked;
}
