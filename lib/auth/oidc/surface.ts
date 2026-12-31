/**
 * Die Anmeldung über einen Anbieter an der Oberfläche: Sitzung eröffnen, Konto verbinden oder nur
 * nachsehen, was der Anbieter schickt. Vor Websites macht das `lib/auth/site-login.ts`.
 */

import { getClientIP, logAudit } from '../../audit';
import { getSettings } from '../../settings';
import type { Settings } from '../../types';
import { auth, sessionHeaders } from '../config';
import { forwardAuthCookies } from '../passkeys';
import { justSignedIn } from '../external-session';
import { roleOf } from '../roles';
import { recordLogin } from '../users';
import { getSession } from '../../session';
import { set2FACookie } from '../../two-factor';
import { LoginRefused, type Account } from './accounts';
import { returnUrl, surfaceHost } from './address';
import { beginLogin, dropSlip, finishLogin, signedIn, type Attempt, type Finished } from './flow';
import { ProviderError } from './protocol';
import { rememberTrial } from './trial';

/** Ein neues oder neu verbundenes Konto ist mehr als eine Anmeldung und bekommt seine eigene Zeile. */
export async function auditNewIdentity(user: Account['user'], provider: string, outcome: Account['outcome'], ip: string): Promise<void> {
  const base = { userId: user.$id, userEmail: user.email, resource: 'user', resourceId: user.$id, ip };
  if (outcome === 'created') await logAudit({ ...base, action: 'user_created', details: `${user.name} <${user.email}>, bei der ersten Anmeldung über ${provider}` });
  if (outcome === 'linked') await logAudit({ ...base, action: 'identity_linked', details: `${user.email}: ${provider}` });
}

export type SurfaceAttempt = Omit<Attempt, 'host'>;

/**
 * Den Weg zum Anbieter beginnen. Nur unter der Adresse von Strix: dorthin kommt der Browser zurück, und
 * nur dort findet er seinen Zettel wieder. Wer Strix gerade über die IP-Adresse benutzt, wird erst
 * dorthin geschickt (`elsewhere`).
 */
export async function beginSurfaceLogin(request: Request, attempt: SurfaceAttempt): Promise<{ location: string; cookie: string } | { elsewhere: string }> {
  const settings = await getSettings();
  const host = surfaceHost(settings);
  const redirectUri = returnUrl(settings, settings.oidcReturnHost);
  if (!host || !redirectUri) throw new LoginRefused('anbieter', 'Strix hat keine Adresse, zu der ein Anbieter zurückschicken kann');
  if (!onOwnAddress(request, settings)) return { elsewhere: settings.publicUrl! };
  try {
    return await beginLogin({ ...attempt, host }, redirectUri);
  } catch (err) {
    if (err instanceof ProviderError) throw new LoginRefused('anbieter', err.message);
    throw err;
  }
}

export function onOwnAddress(request: Request, settings: Pick<Settings, 'publicUrl'>): boolean {
  return (request.headers.get('host') ?? '').toLowerCase() === surfaceHost(settings);
}

/**
 * Weiter mit einer eigenen Seite und nicht mit 303: der Nachweis des zweiten Faktors ist ein
 * `SameSite=Strict`-Cookie, und den schickt der Browser auf einem Weg, der beim Anbieter begann, nicht mit.
 */
function onward(path: string): Response {
  const target = path.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);
  return new Response(`<!doctype html><meta charset="utf-8"><title>Strix</title><meta http-equiv="refresh" content="0;url=${target}">`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

async function openSession(request: Request, finished: Finished, ip: string): Promise<Response> {
  const { user, outcome } = await signedIn(finished);
  const provider = finished.provider.name;
  if (outcome !== 'known') await auditNewIdentity(user, provider, outcome, ip);
  const role = await roleOf(user.$id);
  if (role === 'blocked') throw new LoginRefused('gesperrt', `${user.email}, Konto gesperrt`);
  if (role === 'website') throw new LoginRefused('nur_websites', `${user.email}, Konto ist nur für Websites`);

  const session = await (await auth()).api.signInExternal({ body: { userId: user.$id, fresh: justSignedIn(finished.claims, finished.attempt.fresh === true), provider: finished.provider.$id }, headers: await sessionHeaders(request), returnHeaders: true });
  // Den zweiten Faktor verlangt der Anbieter. Ein eigener in Strix gilt für die Anmeldung mit Passwort.
  await set2FACookie(user.$id, session.response.token);
  await recordLogin(user.$id);
  await logAudit({ userId: user.$id, userEmail: user.email, action: 'login', ip, details: provider });
  const response = onward(finished.attempt.target);
  forwardAuthCookies(session.headers, response);
  return response;
}

/** Zurück vom Anbieter. Antwortet immer mit einer Seite: hier steht ein Browser und kein `fetch`. */
export async function finishSurfaceLogin(request: Request): Promise<Response> {
  const ip = getClientIP(request);
  const settings = await getSettings();
  let response: Response;
  let failedTo = '/login?';
  try {
    const host = surfaceHost(settings);
    const redirectUri = returnUrl(settings, settings.oidcReturnHost);
    if (!host || !redirectUri || !onOwnAddress(request, settings)) throw new LoginRefused('abgelaufen', 'Rückkehr unter einer fremden Adresse');
    const finished = await finishLogin(request, host, redirectUri);
    const { purpose, userId, target } = finished.attempt;
    if (purpose === 'surface') {
      // Klappt es beim zweiten Versuch, geht es trotzdem dorthin, wo jemand hinwollte.
      failedTo = `/login?weiter=${encodeURIComponent(target)}&`;
      response = await openSession(request, finished, ip);
    } else {
      failedTo = `${target}${target.includes('?') ? '&' : '?'}`;
      // Wer es begonnen hat, muss noch angemeldet sein. Sonst verbände sich, wer inzwischen davor sitzt.
      const session = await getSession();
      if (!userId || session.userId !== userId || !session.twoFactorVerified) throw new LoginRefused('abgelaufen', 'Die Sitzung hat gewechselt');
      if (purpose === 'trial') {
        response = onward(`${failedTo}probe=${await rememberTrial(finished, userId)}`);
      } else {
        const { user, outcome } = await signedIn(finished);
        if (outcome === 'linked') await auditNewIdentity(user, finished.provider.name, outcome, ip);
        response = onward(`${failedTo}verbunden=1`);
      }
    }
  } catch (err) {
    if (!(err instanceof LoginRefused)) throw err;
    await logAudit({ userId: '', userEmail: 'unbekannt', action: 'login_failed', ip, details: err.detail });
    response = onward(`${failedTo}problem=${err.problem}`);
  }
  const drop = dropSlip(new URL(request.url));
  if (drop) response.headers.append('Set-Cookie', drop);
  return response;
}
