/**
 * Die Sitzung, aus dem Anmeldedienst (`lib/auth/config.ts`), mit der Form nach
 * außen, die alle Routen kennen: `getSession`, `requireSession`, `requireCsrf`
 * und `SessionData`. Die Bibliothek liegt hinter dieser Form, statt dass sich
 * die Aufrufstellen an sie anpassen: wechselt sie, bleiben die Routen stehen.
 *
 * Der Cookie trägt ein Token, die Sitzung selbst steht in `auth_sessions`.
 * Abmelden ist damit eine gelöschte Zeile und wirkt sofort. Cookie-Name,
 * Laufzeit und Flags setzt Better-Auth.
 *
 * Eine Sitzung endet eine Woche nach der Anmeldung (`sessionEnded`). Better-Auth
 * verlängert die Zeile bei jeder Nutzung: ein kopierter Cookie gälte ohne die
 * eigene Prüfung für immer.
 *
 * Der zweite Faktor hat seinen eigenen Nachweis, siehe `lib/two-factor.ts`.
 */

import { headers } from 'next/headers';
import { createHmac } from 'node:crypto';
import { accountRefusal, allows, needOf } from './access';
import { ApiError } from './api';
import { auth } from './auth/config';
import { SESSION_TTL_SECONDS } from './auth/core';
import { externalExpired, provenFresh } from './auth/external-session';
import { roleOf } from './auth/roles';
import { oncePerRequest, sessionsChanged } from './auth/session-cache';
import { validateCsrfToken } from './csrf';
import { pruneAuthTables } from './db/auth-tables';
import { secrets } from './secrets';
import { has2FAEnabled, check2FAVerified } from './two-factor';
import type { SessionData } from './types';

/**
 * Der CSRF-Token wird aus dem Token der Sitzung abgeleitet, nicht gespeichert:
 * je Sitzung verschieden, ohne die Sitzung nicht berechenbar, und er verfällt
 * mit ihr. Exportiert, weil die Anmeldung ihn braucht, bevor der Cookie der
 * neuen Sitzung mit einer Anfrage zurückkommt.
 *
 * Mit einer Vorsilbe vor dem Token. Better-Auth signiert seinen Cookie mit
 * demselben Geheimnis über dasselbe Token: ohne die Vorsilbe wäre der
 * CSRF-Token, den die Oberfläche lesen darf, die Signatur des Cookies, den sie
 * nicht lesen darf.
 */
export function csrfFor(sessionToken: string): string {
  return createHmac('sha256', secrets().sessionSecret).update(`strix-csrf:${sessionToken}`).digest('base64url');
}

/** Nur lesend: Anmelden und Abmelden laufen über die Routen unter `/api/auth`. */
export type Session = Readonly<SessionData>;

const ANONYMOUS: Session = Object.freeze({
  userId: '',
  email: '',
  name: '',
  twoFactorVerified: false,
  csrfToken: '',
  access: 'read',
});

interface Loaded {
  session: Session;
  /** Steht mit Absicht nicht in `SessionData`, damit es in keiner Antwort und in keinem Protokoll landet. */
  token: string;
  startedAt: number;
}

/** Gerechnet ab der Anmeldung, nicht ab der letzten Nutzung. */
export const sessionEnded = (token: string, startedAt: number, now = Date.now()): boolean =>
  now - startedAt >= SESSION_TTL_SECONDS * 1000 || externalExpired(token, startedAt, now);

async function readSession(requestHeaders: Headers): Promise<Loaded> {
  const result = await (await auth()).api.getSession({ headers: requestHeaders });
  if (!result?.session || !result.user) return { session: ANONYMOUS, token: '', startedAt: 0 };

  const userId = result.user.id;
  const [role, has2FA] = await Promise.all([roleOf(userId), has2FAEnabled(userId)]);
  // Ein Konto nur für Websites hat hier nichts verloren, auch mit gültiger Sitzung nicht.
  if (role === 'website' || role === 'blocked') return { session: ANONYMOUS, token: '', startedAt: 0 };
  const token = result.session.token;
  const startedAt = new Date(result.session.createdAt).getTime();
  if (sessionEnded(token, startedAt)) return { session: ANONYMOUS, token: '', startedAt: 0 };

  const session = Object.freeze({
    userId,
    email: result.user.email,
    name: result.user.name,
    // Ohne eingerichteten zweiten Faktor gibt es nichts zu bestätigen.
    twoFactorVerified: has2FA ? await check2FAVerified(userId, token) : true,
    csrfToken: csrfFor(token),
    access: role,
  });
  return { session, token, startedAt };
}

async function loadSession(): Promise<Loaded> {
  const requestHeaders = await headers();
  return oncePerRequest(requestHeaders, () => readSession(requestHeaders));
}

export async function getSession(): Promise<Session> {
  return (await loadSession()).session;
}

/** Das Token der Sitzung dieser Anfrage. Nur für die Stellen, die den Nachweis des zweiten Faktors daran binden. */
export async function currentSessionToken(): Promise<string> {
  const { token } = await loadSession();
  if (!token) throw new Error('Unauthorized');
  return token;
}

/** Wann diese Sitzung begann, in Millisekunden, und ob dabei beim Anbieter jemand etwas eingegeben hat. */
export async function sessionStart(): Promise<{ at: number; fresh: boolean }> {
  const { startedAt, token } = await loadSession();
  return { at: startedAt, fresh: provenFresh(token) };
}

/**
 * Angemeldet, ein eingerichteter zweiter Faktor ist in dieser Sitzung gezeigt, und das Konto darf,
 * was die Route verlangt (`ROUTES` in `lib/access.ts`). Die eine Stelle, an der das geprüft wird.
 */
export async function requireSession(request: Request): Promise<Session> {
  const session = await getSession();
  if (!session.userId) throw new Error('Unauthorized');
  if (!session.twoFactorVerified) throw new Error('2FA-Verifizierung erforderlich');
  if (!allows(session.access, needOf(request.method, new URL(request.url).pathname))) {
    throw new ApiError(accountRefusal(session.access), 403);
  }
  return session;
}

/**
 * Für alles, was einen neuen Zugang zum Konto anlegt oder einen vorhandenen
 * verwaltet (Passkeys).
 *
 * Heute dasselbe wie `requireSession`: der zweite Faktor ist in Strix
 * freiwillig, und wer keinen hat, hat mit dem Passwort alles gezeigt, was das
 * Konto verlangt. Die Funktion steht trotzdem für sich, damit diese Routen
 * sagen, was sie meinen, und damit eine spätere Pflicht zum zweiten Faktor an
 * einer Stelle einzuschalten wäre.
 */
export async function requireVerifiedSession(request: Request): Promise<Session> {
  return requireSession(request);
}

/** Nach dem Passwort, vor dem zweiten Faktor. Nur für die Routen der Bestätigung und das Abmelden. */
export async function requirePartialSession(): Promise<Session> {
  const session = await getSession();
  if (!session.userId) throw new Error('Unauthorized');
  return session;
}

/**
 * Den CSRF-Token prüfen. Gehört in jede schreibende Route.
 *
 * Der leere Token einer nicht angemeldeten Anfrage wird vorher abgefangen,
 * sonst verglichen zwei leere Zeichenketten erfolgreich miteinander.
 */
export async function requireCsrf(request: Request): Promise<void> {
  const session = await getSession();
  const headerToken = request.headers.get('X-CSRF-Token');
  if (!session.csrfToken || !validateCsrfToken(headerToken, session.csrfToken)) {
    throw new Error('Ungültiger CSRF-Token');
  }
}

/** Alle anderen Sitzungen des angemeldeten Kontos beenden, etwa nach einem neuen Passwort. */
export async function revokeOtherSessions(): Promise<void> {
  await (await auth()).api.revokeOtherSessions({ headers: await headers() });
  sessionsChanged();
}

/**
 * Abgelaufene Sitzungen und verbrauchte oder verfallene Einmalwerte entfernen
 * (Links zum Zurücksetzen, Aufgaben für Passkeys). Better-Auth räumt nur ab,
 * was jemand noch einmal vorzeigt. Der Scheduler ruft das täglich.
 */
export async function pruneExpiredSessions(): Promise<number> {
  return pruneAuthTables();
}
