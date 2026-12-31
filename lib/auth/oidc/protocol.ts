/**
 * Das Gespräch mit dem Anbieter: Discovery, Anmeldeadresse, Token holen, Token prüfen.
 *
 * Was sich falsch machen lässt, kommt von Better-Auth (`better-auth/oauth2`): die Anfrage mit PKCE
 * und Nonce und die Prüfung des ID-Tokens (Signatur, Aussteller, Empfänger, Ablauf, Nonce). Dessen
 * fertiges Plugin nicht: es legt Konten nach eigenen Regeln an, eröffnet immer eine Sitzung (die es
 * vor einer Website nicht gibt) und kennt nur Anbieter, die beim Start feststehen.
 *
 * Alles geht über `outbound`, damit ein Anbieter im eigenen Netz ein Zertifikat der eigenen Stelle
 * haben darf: die unter „Zertifikate, Zertifizierungsstellen“ hochgeladenen gelten auch hier.
 */

import { createPublicKey, type JsonWebKey, type KeyObject } from 'node:crypto';
import { createAuthorizationURL, verifyProviderIdToken } from 'better-auth/oauth2';
import { BACKEND_CA_DIR } from '../../haproxy/config';
import { TRUST_DIR } from '../../haproxy/dns-credentials';
import { germanText, msg, type Message } from '../../i18n/translate';
import { outbound } from '../../outbound';

const TIMEOUT_MS = 10_000;
/** Adressen und Schlüssel eines Anbieters ändern sich selten. Ein unbekannter Schlüssel holt sie sofort neu. */
const CACHE_MS = 60 * 60 * 1000;
/** So oft höchstens, sonst löste jedes erfundene Token eine Anfrage aus. */
const REFETCH_MS = 60_000;

/** Ein Fehler im Gespräch mit dem Anbieter. `detail` darf in Oberfläche und Protokoll stehen. */
export class ProviderError extends Error {
  constructor(readonly detail: Message, cause?: unknown) {
    super(germanText(detail), { cause });
    this.name = 'ProviderError';
  }
}

export interface Endpoints {
  issuer: string;
  authorization: string;
  token: string;
  userinfo: string | null;
  jwks: string;
  /** Womit der Anbieter das ID-Token unterschreibt. Nur unsymmetrische Verfahren. */
  algorithms: string[];
  /** Wie der Client sich am Token-Endpunkt ausweist. */
  basicAuth: boolean;
  /** Der Anbieter nennt sich in der Rückkehr selbst (RFC 9207). */
  namesItself: boolean;
}

interface Client {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

interface Remembered {
  endpoints: Endpoints;
  at: number;
  keys: { list: { kid: string | null; key: KeyObject }[]; at: number } | null;
}

// Next lädt ein Modul je Route neu, der Zwischenspeicher soll für alle derselbe sein.
const g = globalThis as typeof globalThis & { __strixOidc?: Map<string, Remembered> };
const remembered = (g.__strixOidc ??= new Map());

function connectionProblem(url: string, err: unknown): ProviderError {
  const host = new URL(url).host;
  const code = String((err as NodeJS.ErrnoException | null)?.code ?? '');
  if (/CERT|SELF_SIGNED|ISSUER|VERIFY|ALTNAME/.test(code)) {
    return new ProviderError(
      msg('Das Zertifikat von {host} ist für Strix nicht gültig ({code}). Bei einer eigenen Zertifizierungsstelle laden Sie sie unter „Zertifikate“ hoch.', { host, code }),
      err
    );
  }
  return new ProviderError(msg('{host} ist nicht erreichbar{code}.', { host, code: code ? ` (${code})` : '' }), err);
}

async function fetchJson(url: string, init: { headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; data: Record<string, unknown> }> {
  if (!url.startsWith('https://')) throw new ProviderError(msg('Der Anbieter nennt eine Adresse ohne https://: {url}', { url }));
  const answer = await outbound(url, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', ...init.headers },
    body: init.body,
    trust: [TRUST_DIR, BACKEND_CA_DIR],
    timeoutMs: TIMEOUT_MS,
  }).catch((err: unknown) => {
    throw connectionProblem(url, err);
  });
  try {
    const data: unknown = JSON.parse(answer.body);
    if (data && typeof data === 'object' && !Array.isArray(data)) return { status: answer.status, data: data as Record<string, unknown> };
  } catch {
    // Unten dieselbe Meldung.
  }
  return { status: answer.status, data: {} };
}

const withoutSlash = (value: string) => value.replace(/\/+$/, '');

/** Was der Anbieter über sich sagt. `fresh`: nicht aus dem Zwischenspeicher, für den Verbindungstest. */
export async function discover(issuer: string, fresh = false): Promise<Endpoints> {
  const known = remembered.get(issuer);
  if (!fresh && known && Date.now() - known.at < CACHE_MS) return known.endpoints;

  const url = `${withoutSlash(issuer)}/.well-known/openid-configuration`;
  const { status, data } = await fetchJson(url);
  const text = (key: string) => (typeof data[key] === 'string' ? data[key] : '');
  if (status !== 200 || !text('issuer') || !text('authorization_endpoint') || !text('token_endpoint') || !text('jwks_uri')) {
    throw new ProviderError(msg('Unter {url} steht keine Auskunft eines OpenID-Anbieters (Status {status}). Prüfen Sie die Adresse.', { url, status }));
  }
  // Sonst könnte, wer die eine Adresse beherrscht, Token im Namen eines anderen ausstellen.
  if (withoutSlash(text('issuer')) !== withoutSlash(issuer)) {
    throw new ProviderError(msg('Der Anbieter nennt sich {issuer}. Tragen Sie genau diese Adresse ein.', { issuer: text('issuer') }));
  }
  const strings = (key: string) => (Array.isArray(data[key]) ? data[key].filter((entry): entry is string => typeof entry === 'string') : []);
  const methods = strings('token_endpoint_auth_methods_supported');
  const endpoints: Endpoints = {
    issuer: text('issuer'),
    authorization: text('authorization_endpoint'),
    token: text('token_endpoint'),
    userinfo: text('userinfo_endpoint') || null,
    jwks: text('jwks_uri'),
    // Nie `none` und nie `HS…`: dort wäre der Schlüssel das Client-Secret.
    algorithms: strings('id_token_signing_alg_values_supported').filter((alg) => /^(RS|PS|ES)(256|384|512)$|^EdDSA$/.test(alg)),
    basicAuth: methods.length === 0 || methods.includes('client_secret_basic'),
    namesItself: data.authorization_response_iss_parameter_supported === true,
  };
  if (endpoints.algorithms.length === 0) endpoints.algorithms = ['RS256'];
  remembered.set(issuer, { endpoints, at: Date.now(), keys: known?.keys ?? null });
  return endpoints;
}

/** Ob der Anbieter versprochen hat, sich in jeder Antwort zu nennen. Antwortet er gerade nicht, scheitert das Einlösen ohnehin. */
export const namesItself = (issuer: string): Promise<boolean> => discover(issuer).then((endpoints) => endpoints.namesItself, () => false);

async function signingKeys(issuer: string, endpoints: Endpoints, again: boolean): Promise<{ kid: string | null; key: KeyObject }[]> {
  const entry = remembered.get(issuer);
  const age = entry?.keys ? Date.now() - entry.keys.at : Infinity;
  if (entry?.keys && age < (again ? REFETCH_MS : CACHE_MS)) return entry.keys.list;
  const { status, data } = await fetchJson(endpoints.jwks);
  const list = (Array.isArray(data.keys) ? (data.keys as (JsonWebKey & { kid?: unknown; use?: unknown })[]) : []).flatMap((jwk) => {
    if (jwk?.use !== undefined && jwk.use !== 'sig') return [];
    try {
      return [{ kid: typeof jwk.kid === 'string' ? jwk.kid : null, key: createPublicKey({ key: jwk, format: 'jwk' }) }];
    } catch {
      return [];
    }
  });
  if (status !== 200 || list.length === 0) throw new ProviderError(msg('Der Anbieter nennt keine Schlüssel, mit denen sich seine Anmeldung prüfen lässt.'));
  if (entry) entry.keys = { list, at: Date.now() };
  return list;
}

/** Ob der Anbieter antwortet und seine Schlüssel nennt. Für den Verbindungstest. */
export async function checkEndpoints(issuer: string): Promise<Endpoints> {
  const endpoints = await discover(issuer, true);
  await signingKeys(issuer, endpoints, true);
  return endpoints;
}

export interface Secrets {
  state: string;
  nonce: string;
  verifier: string;
}

/** Wohin der Browser geschickt wird. `fresh`: der Anbieter soll noch einmal nach dem Passwort fragen. */
export async function authorizationUrl(
  client: Pick<Client, 'issuer' | 'clientId'>,
  secrets: Secrets,
  redirectUri: string,
  options: { fresh?: boolean } = {}
): Promise<string> {
  const endpoints = await discover(client.issuer);
  const url = await createAuthorizationURL({
    id: 'strix',
    options: { clientId: client.clientId },
    authorizationEndpoint: endpoints.authorization,
    redirectURI: redirectUri,
    state: secrets.state,
    nonce: secrets.nonce,
    codeVerifier: secrets.verifier,
    scopes: ['openid', 'profile', 'email'],
    ...(options.fresh ? { prompt: 'login' as const } : {}),
  });
  // Nur damit muss der Anbieter `auth_time` mitschicken (OpenID Connect Core, 3.1.2.1).
  if (options.fresh) url.searchParams.set('max_age', '0');
  return url.toString();
}

async function tokenRequest(client: Client, endpoints: Endpoints, fields: Record<string, string>) {
  const form = new URLSearchParams({ grant_type: 'authorization_code', ...fields });
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (endpoints.basicAuth) {
    // RFC 6749, 2.3.1: beide Hälften erst wie in einem Formular kodiert.
    const encoded = [client.clientId, client.clientSecret].map((part) => new URLSearchParams({ part }).toString().slice('part='.length)).join(':');
    headers.Authorization = `Basic ${Buffer.from(encoded).toString('base64')}`;
  } else {
    form.set('client_id', client.clientId);
    form.set('client_secret', client.clientSecret);
  }
  return fetchJson(endpoints.token, { headers, body: form.toString() });
}

/**
 * Ob der Anbieter Client-ID und Secret kennt, ohne dass sich jemand anmeldet: ein erfundener Code
 * scheitert mit `invalid_grant`, ein falsches Secret schon davor mit `invalid_client`.
 */
export async function checkClient(client: Client, redirectUri: string): Promise<'ok' | 'wrong' | 'unknown'> {
  const { data } = await tokenRequest(client, await discover(client.issuer), {
    code: 'strix-verbindungstest',
    redirect_uri: redirectUri,
    code_verifier: 'strix-verbindungstest-strix-verbindungstest-strix',
  });
  if (data.error === 'invalid_client' || data.error === 'unauthorized_client') return 'wrong';
  return data.error === 'invalid_grant' ? 'ok' : 'unknown';
}

/** Der Inhalt eines JWT, ungeprüft. Wer ihm glaubt, hat die Unterschrift vorher geprüft. */
function claimsIn(token: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Den Code gegen das geprüfte ID-Token tauschen. Liefert, was der Anbieter über die Person sagt. */
export async function redeem(
  client: Client,
  code: string,
  secrets: Pick<Secrets, 'nonce' | 'verifier'>,
  redirectUri: string,
  wanted: (claims: Record<string, unknown>) => boolean
): Promise<Record<string, unknown>> {
  const endpoints = await discover(client.issuer);
  const { status, data } = await tokenRequest(client, endpoints, { code, redirect_uri: redirectUri, code_verifier: secrets.verifier });
  const token = data.id_token;
  if (status !== 200 || typeof token !== 'string') {
    const reason = typeof data.error === 'string' ? data.error.slice(0, 80) : String(status);
    throw new ProviderError(
      data.error === 'invalid_client'
        ? msg('Der Anbieter nimmt das Client-Secret nicht an. Ist es abgelaufen?')
        : msg('Der Anbieter hat die Anmeldung nicht bestätigt ({reason}).', { reason })
    );
  }

  const verified = await verifyProviderIdToken(
    {
      id: 'strix',
      idToken: {
        issuer: endpoints.issuer,
        audience: client.clientId,
        algorithms: endpoints.algorithms,
        jwks: async (header: { kid?: string }) => {
          const find = (list: { kid: string | null; key: KeyObject }[]) =>
            header.kid ? list.find((entry) => entry.kid === header.kid) : list.length === 1 ? list[0] : undefined;
          // Ein unbekannter Schlüssel heißt meist: der Anbieter hat gewechselt.
          const found = find(await signingKeys(client.issuer, endpoints, false)) ?? find(await signingKeys(client.issuer, endpoints, true));
          if (!found) throw new Error('Unbekannter Schlüssel');
          return found.key;
        },
      },
    } as unknown as Parameters<typeof verifyProviderIdToken>[0],
    token,
    secrets.nonce
  );
  const claims = claimsIn(token);
  // Mit mehreren Empfängern muss dabeistehen, für wen das Token ausgestellt ist (OIDC Core, 3.1.3.7).
  const party = claims.azp;
  if (!verified || (party !== undefined && party !== client.clientId)) {
    throw new ProviderError(msg('Das Token des Anbieters ist nicht gültig. Stimmt die Uhrzeit auf diesem Server?'));
  }

  // Manche Anbieter schicken Adresse oder Gruppen nur auf Nachfrage.
  if (!wanted(claims) && endpoints.userinfo && typeof data.access_token === 'string') {
    const more = await fetchJson(endpoints.userinfo, { headers: { Authorization: `Bearer ${data.access_token}` } }).catch(() => null);
    if (more?.status === 200 && more.data.sub === claims.sub) return { ...more.data, ...claims };
  }
  return claims;
}
