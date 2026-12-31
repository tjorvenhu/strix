/**
 * Der Zugang zu INWX über die JSON-Fassung ihrer Domrobot-API. Gebaut nach den Methoden der
 * Dokumentation und den Clients von INWX, libdns und lego, noch an keinem echten Konto erprobt.
 *
 * ── Eine Sitzung, kein Token ──
 *
 * INWX kennt nur Benutzer und Passwort. Die Anmeldung gibt ein Cookie. Strix hält es im Speicher
 * und meldet sich neu an, wenn INWX es nicht mehr annimmt.
 *
 * ── Zweiter Faktor ──
 *
 * Verlangt das Konto einen, rechnet Strix den Code aus dem hinterlegten Geheimnis der
 * Authenticator-App. INWX nimmt denselben Code kein zweites Mal: liegt die letzte Anmeldung in
 * derselben halben Minute, wartet Strix auf den nächsten. Auch deshalb bleibt die Sitzung
 * erhalten.
 *
 * INWX führt einzelne Einträge mit Kennung, unter ihrem vollen Namen, mit einer TTL ab 300.
 */

import { createHash } from 'node:crypto';
import * as OTPAuth from 'otpauth';
import { ApiError } from '../api';
import { msg } from '../i18n';
import { callProvider, credentialsRejected, readFields, refused, tooMany } from './http';
import type { DnsProvider, ProviderZone, RecordWrite } from './provider';
import type { DnsRecord } from './records';
import { parseTxt, rrsetFqdn } from './rrsets';
import { normalizeDomain, zoneCovers } from './zones';

const LABEL = 'INWX';
const API = 'https://api.domrobot.com/jsonrpc/';

const MIN_TTL = 300;
const DEFAULT_TTL = 3600;
const PAGE_SIZE = 100;
const MAX_PAGES = 100;

const HOST_TYPES = ['CNAME', 'MX', 'NS'];

/** Die Codes von INWX sind die von EPP. */
const CODE = { ok: 1000, authentication: 2200, authorization: 2201, exists: 2302, missing: 2303 };

interface Answer<T> {
  code: number;
  msg?: string;
  reason?: string;
  resData?: T;
}

async function send<T>(method: string, params: object, cookie: string | null) {
  const { json, status, headers } = await callProvider(LABEL, API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ method, params }),
  });
  const answer = json as Answer<T> | null;
  if (typeof answer?.code !== 'number') throw refused(LABEL, status, null);
  return { answer, cookie: headers.getSetCookie().map((entry) => entry.split(';')[0]).join('; ') };
}

function failure(answer: Answer<unknown>): ApiError {
  switch (answer.code) {
    case CODE.authentication:
      return credentialsRejected(LABEL);
    case CODE.authorization:
      return refused(LABEL, 403, null);
    case CODE.missing:
      return refused(LABEL, 404, null);
    case CODE.exists:
      return new ApiError(msg('Ein Eintrag mit diesem Namen, dieser Art und diesem Wert steht dort bereits.'), 409);
    default:
      return refused(LABEL, 400, answer.reason || answer.msg || String(answer.code));
  }
}

/* ── Sitzung ── */

const PERIOD_S = 30;

// Über alle Bündel von Next hinweg: zwei Anmeldungen in derselben halben Minute hätten denselben Code.
const g = globalThis as typeof globalThis & {
  __strixInwx?: { sessions: Map<string, Promise<string>>; lastStep: Map<string, number> };
};
const shared = (g.__strixInwx ??= { sessions: new Map(), lastStep: new Map() });

/** Ein Code gehört zum Geheimnis: zwei Zugänge zum selben Konto teilen sich die halben Minuten. */
async function unlockCode(secret: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000 / PERIOD_S);
  const last = shared.lastStep.get(secret) ?? 0;
  // Vor dem Warten vergeben: wer dazukommt, nimmt die halbe Minute danach. Weit voraus liegt die
  // letzte nur, wenn die Uhr zurückgestellt wurde.
  const step = last < now || last > now + 10 ? now : last + 1;
  shared.lastStep.set(secret, step);
  if (step > now) await new Promise((resolve) => setTimeout(resolve, step * PERIOD_S * 1000 - Date.now() + 500));
  return new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), algorithm: 'SHA1', digits: 6, period: PERIOD_S }).generate({
    timestamp: step * PERIOD_S * 1000,
  });
}

async function login(token: string): Promise<string> {
  const fields = readFields(token, LABEL, ['INWX_User', 'INWX_Password']);
  const { answer, cookie } = await send<{ tfa?: string }>('account.login', { user: fields.INWX_User, pass: fields.INWX_Password }, null);
  if (answer.code !== CODE.ok) throw failure(answer);
  const tfa = answer.resData?.tfa;
  if (!tfa || tfa === '0') return cookie;
  if (!fields.INWX_Shared_Secret) {
    throw new ApiError(
      msg('Dieses INWX-Konto verlangt einen zweiten Faktor. Tragen Sie das Geheimnis der Authenticator-App ein, oder nehmen Sie ein Unterkonto ohne zweiten Faktor.'),
      502
    );
  }
  const unlocked = await send('account.unlock', { tan: await unlockCode(fields.INWX_Shared_Secret) }, cookie);
  if (unlocked.answer.code !== CODE.ok) {
    throw new ApiError(msg('INWX hat den Code des zweiten Faktors abgelehnt. Bitte prüfen Sie das Geheimnis und die Uhrzeit dieses Servers.'), 502);
  }
  return unlocked.cookie || cookie;
}

async function call<T>(token: string, method: string, params: object): Promise<T> {
  const key = createHash('sha256').update(token).digest('hex');
  // Nur die eigene verwerfen: eine andere Anfrage kann sich inzwischen neu angemeldet haben.
  const drop = (own: Promise<string>) => {
    if (shared.sessions.get(key) === own) shared.sessions.delete(key);
  };
  for (let fresh = false; ; fresh = true) {
    let session = shared.sessions.get(key);
    const reused = session !== undefined;
    if (!session) {
      const opened = login(token);
      session = opened;
      shared.sessions.set(key, opened);
      opened.catch(() => drop(opened));
    }
    const { answer } = await send<T>(method, params, await session);
    if (answer.code === CODE.ok) return answer.resData as T;
    if (answer.code === CODE.authentication && reused && !fresh) {
      drop(session);
      continue;
    }
    throw failure(answer);
  }
}

/* ── Einträge ── */

interface RawRecord {
  id: number | string;
  name: string;
  type: string;
  content: string;
  ttl: number;
  prio?: number;
}

function toRecord(raw: RawRecord, zoneName: string): DnsRecord {
  return {
    id: String(raw.id),
    type: raw.type,
    name: zoneCovers(zoneName, raw.name) ? normalizeDomain(raw.name) : rrsetFqdn(raw.name, zoneName),
    content: raw.type === 'TXT' ? parseTxt(raw.content) : HOST_TYPES.includes(raw.type) ? normalizeDomain(raw.content) : raw.content,
    ttl: raw.ttl ?? null,
    proxied: false,
    priority: raw.type === 'MX' ? (raw.prio ?? null) : null,
    comment: null,
    locked: raw.type === 'SOA',
  };
}

const values = (input: RecordWrite) => ({
  type: input.type,
  name: normalizeDomain(input.name),
  content: HOST_TYPES.includes(input.type) ? normalizeDomain(input.content) : input.content.trim(),
  ttl: Math.max(MIN_TTL, input.ttl ?? DEFAULT_TTL),
  ...(input.priority === undefined ? {} : { prio: input.priority }),
});

export const inwx: DnsProvider = {
  id: 'inwx',

  async listZones(token): Promise<ProviderZone[]> {
    const zones: ProviderZone[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const { domains = [], count } = await call<{ count: number; domains?: { domain: string }[] }>(token, 'nameserver.list', {
        page,
        pagelimit: PAGE_SIZE,
      });
      zones.push(...domains.map(({ domain }) => ({ id: domain, name: domain, delegated: null })));
      if (domains.length === 0 || zones.length >= count) return zones;
    }
    throw tooMany(LABEL);
  },

  async listRecords(token, zone, names) {
    const queries = names ? [...new Set(names)].map((name) => ({ name: normalizeDomain(name) })) : [{}];
    const found = await Promise.all(
      queries.map((query) => call<{ record?: RawRecord[] }>(token, 'nameserver.info', { domain: zone.name, ...query }))
    );
    return found.flatMap((answer) => answer.record ?? []).map((raw) => toRecord(raw, zone.name));
  },

  async createRecord(token, zone, input) {
    const next = values(input);
    const { id } = await call<{ id: number | string }>(token, 'nameserver.createRecord', { domain: zone.name, ...next });
    return toRecord({ id, ...next }, zone.name);
  },

  async updateRecord(token, zone, current, input) {
    const next = values(input);
    await call(token, 'nameserver.updateRecord', { id: current.id, ...next });
    return toRecord({ id: current.id, ...next }, zone.name);
  },

  async deleteRecord(token, _zone, current) {
    await call(token, 'nameserver.deleteRecord', { id: current.id });
  },
};
