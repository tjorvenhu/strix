/**
 * Der Ablauf einer Anmeldung über einen Anbieter, vom Knopf bis zur geprüften Person. Derselbe für die
 * Oberfläche und für die Anmeldung vor Websites.
 *
 * ── Eine Rückkehradresse für alle Websites ──
 *
 *     shop.example.org/.strix/anmelden?anbieter=…      Zettel in den Cookie, weiter zum Anbieter
 *     login beim Anbieter
 *     strix.example.org/.strix/rueckkehr?code&state    steht als einzige Adresse beim Anbieter
 *     shop.example.org/.strix/anmelden?code&state      Zettel prüfen, Code einlösen
 *
 * Die Rückkehradresse tut nichts, als den Browser weiterzuschicken. Sie löst den Code nicht ein und
 * weiß nicht, wer da kommt: der Zettel (`strix_oidc_…`) liegt im Cookie der Website, und den sieht
 * sie nicht. Ein Code, den jemand anderem unterschiebt, trifft dort auf einen Browser ohne Zettel und
 * ist wertlos. Einlösen lässt er sich nur mit dem PKCE-Schlüssel aus dem Zettel, und nur einmal.
 *
 * ── Keine offene Weiterleitung ──
 *
 * `state` nennt die Website und ist von Strix unterschrieben. Unterschrieben wird nur, was gerade
 * eine gesperrte Domain ist (`site-login.ts`) oder die Adresse von Strix selbst, und die
 * Rückkehradresse prüft das noch einmal (`returnLocation`).
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { decrypt, encrypt } from '../../crypto';
import { findDocument } from '../../db';
import { secrets } from '../../secrets';
import { COLLECTIONS, type IdentityProvider, type Settings } from '../../types';
import { accountFor, LoginRefused, type Account } from './accounts';
import { authorizationUrl, namesItself, ProviderError, redeem } from './protocol';
import { surfaceHost } from './address';
import { identityFrom, type Identity } from './rules';

/** So lange darf die Anmeldung beim Anbieter dauern. */
const ATTEMPT_MS = 10 * 60 * 1000;
const COOKIE = 'strix_oidc_';

/** Wofür die Anmeldung ist. `trial`: nur nachsehen, was der Anbieter schickt. */
export type Purpose = 'surface' | 'site' | 'link' | 'trial';

export interface Attempt {
  provider: string;
  purpose: Purpose;
  /** Die Domain, unter der sie begann und endet. */
  host: string;
  /** Wohin es danach geht: ein geprüfter Pfad. */
  target: string;
  /** Wer sie begonnen hat, bei `link` und `trial`. */
  userId?: string;
  /** Der Anbieter soll noch einmal nach dem Passwort fragen. */
  fresh?: boolean;
}

interface Slip extends Attempt {
  nonce: string;
  verifier: string;
  until: number;
}

function sealState(body: string): string {
  return createHmac('sha256', secrets().sessionSecret).update(`strix-oidc-state:${body}`).digest('base64url');
}

const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function writeState(id: string, host: string, surface: boolean, until: number): string {
  const body = Buffer.from([id, host, surface ? 's' : 'w', until].join('|')).toString('base64url');
  return `${body}.${sealState(body)}`;
}

export function readState(state: string, now = Date.now()): { id: string; host: string; surface: boolean } | null {
  const [body = '', seal = ''] = state.split('.');
  if (!equal(sealState(body), seal)) return null;
  const [id, host, area, until] = Buffer.from(body, 'base64url').toString('utf8').split('|');
  return Number(until) > now ? { id, host, surface: area === 's' } : null;
}

async function clientOf(id: string, purpose: Purpose) {
  const provider = await findDocument<IdentityProvider>(COLLECTIONS.IDENTITY_PROVIDERS, id);
  // Ausprobieren geht auch, bevor er für alle eingeschaltet ist.
  if (!provider || (!provider.enabled && purpose !== 'trial')) return null;
  let clientSecret: string;
  try {
    clientSecret = decrypt(provider.clientSecret);
  } catch {
    return null;
  }
  return { provider, client: { issuer: provider.issuer, clientId: provider.clientId, clientSecret } };
}

const cookieLine = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

/** Die Anmeldung beginnen. Liefert, wohin der Browser geht, und den Cookie mit dem Zettel. */
export async function beginLogin(attempt: Attempt, redirectUri: string): Promise<{ location: string; cookie: string }> {
  const found = await clientOf(attempt.provider, attempt.purpose);
  if (!found) throw new LoginRefused('anbieter', 'Den Anbieter gibt es nicht oder er ist ausgeschaltet');
  const id = randomBytes(9).toString('base64url');
  const until = Date.now() + ATTEMPT_MS;
  const slip: Slip = { ...attempt, nonce: randomBytes(24).toString('base64url'), verifier: randomBytes(48).toString('base64url'), until };
  const state = writeState(id, attempt.host, attempt.purpose !== 'site', until);
  const location = await authorizationUrl(found.client, { state, nonce: slip.nonce, verifier: slip.verifier }, redirectUri, { fresh: attempt.fresh });
  // Je Versuch ein eigener Name: zwei Tabs nähmen einander sonst den Zettel weg.
  return { location, cookie: cookieLine(COOKIE + id, encodeURIComponent(encrypt(JSON.stringify(slip))), ATTEMPT_MS / 1000) };
}

function readSlip(request: Request, name: string): Slip | null {
  const line = (request.headers.get('cookie') ?? '').split(/;\s*/).find((entry) => entry.startsWith(`${name}=`));
  if (!line) return null;
  try {
    const slip = JSON.parse(decrypt(decodeURIComponent(line.slice(name.length + 1)))) as Slip;
    return slip.until > Date.now() ? slip : null;
  } catch {
    return null;
  }
}

export interface Finished {
  attempt: Attempt;
  provider: IdentityProvider;
  identity: Identity;
  /** Was der Anbieter geschickt hat, für die Probe. */
  claims: Record<string, unknown>;
}

/** Ob in dieser Adresse die Antwort eines Anbieters steht. */
export const isReturn = (url: URL) => url.searchParams.has('state') && (url.searchParams.has('code') || url.searchParams.has('error'));

/** Der Cookie, der den Zettel eines Versuchs wegnimmt. Er gilt einmal, ob es klappt oder nicht. */
export function dropSlip(url: URL): string | null {
  const id = readState(url.searchParams.get('state') ?? '')?.id;
  return id ? cookieLine(COOKIE + id, '', 0) : null;
}

/**
 * Die Antwort des Anbieters prüfen: gehört sie zu diesem Browser und dieser Domain, kommt sie vom
 * gefragten Anbieter, und stimmt sein Token. Wirft `LoginRefused`.
 */
export async function finishLogin(request: Request, host: string, redirectUri: string): Promise<Finished> {
  const params = new URL(request.url).searchParams;
  const state = readState(params.get('state') ?? '');
  const slip = state && readSlip(request, COOKIE + state.id);
  if (!state || !slip || slip.host !== host || state.host !== host) throw new LoginRefused('abgelaufen', 'Antwort ohne passenden Zettel');

  const found = await clientOf(slip.provider, slip.purpose);
  if (!found) throw new LoginRefused('anbieter', 'Den Anbieter gibt es nicht mehr oder er ist ausgeschaltet');
  const { provider, client } = found;
  // Alle Anbieter teilen sich eine Rückkehradresse: einer könnte sonst einen Code des anderen unterschieben.
  const issuer = params.get('iss');
  if (issuer !== null && issuer !== client.issuer && issuer.replace(/\/+$/, '') !== client.issuer.replace(/\/+$/, '')) {
    throw new LoginRefused('anbieter', `${provider.name}: die Antwort kam von einem anderen Anbieter`);
  }
  if (issuer === null && (await namesItself(client.issuer))) {
    throw new LoginRefused('anbieter', `${provider.name}: die Antwort sagt nicht, von wem sie kommt`);
  }
  const code = params.get('code');
  if (!code) {
    const reason = (params.get('error') ?? '').replace(/[^\w.-]/g, '').slice(0, 60);
    throw new LoginRefused(reason === 'access_denied' ? 'abgebrochen' : 'anbieter', `${provider.name}: ${reason}`);
  }

  let claims: Record<string, unknown>;
  try {
    claims = await redeem(client, code, slip, redirectUri, (given) => {
      const known = identityFrom(given, provider.groupsClaim);
      return known.email !== '' && (known.groups === null || known.groups.length > 0);
    });
  } catch (err) {
    if (err instanceof ProviderError) throw new LoginRefused('anbieter', `${provider.name}: ${err.message}`);
    throw err;
  }
  const identity = identityFrom(claims, provider.groupsClaim);
  if (!identity.subject) throw new LoginRefused('anbieter', `${provider.name}: das Token nennt keine Kennung`);
  return { attempt: slip, provider, identity, claims };
}

/** Der Benutzer zu einer geprüften Antwort. */
export const signedIn = ({ provider, identity, attempt }: Finished): Promise<Account> =>
  accountFor(provider, identity, attempt.purpose === 'link' ? (attempt.userId ?? null) : null);

/**
 * Wohin die Rückkehradresse weiterschickt. `null`: nirgendwohin, die Antwort gehört zu nichts, was
 * Strix begonnen hat. `isLocked`: ob vor dieser Domain gerade eine Anmeldung steht.
 */
export async function returnLocation(url: URL, settings: Pick<Settings, 'publicUrl'>, isLocked: (host: string) => Promise<boolean>): Promise<string | null> {
  const state = readState(url.searchParams.get('state') ?? '');
  if (!state) return null;
  const given = new URLSearchParams();
  for (const key of ['code', 'state', 'error', 'iss']) {
    const value = url.searchParams.get(key);
    if (value !== null) given.set(key, value);
  }
  if (state.surface) return state.host === surfaceHost(settings) ? `https://${state.host}/api/auth/oidc/callback?${given}` : null;
  return (await isLocked(state.host)) ? `https://${state.host}/.strix/anmelden?${given}` : null;
}
