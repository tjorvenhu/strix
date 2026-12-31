/**
 * Der Zugang zu OVHcloud. Gebaut nach der veröffentlichten Beschreibung der API (Fassung 1.0),
 * noch an keinem echten Konto erprobt.
 *
 * ── Drei Schlüssel und eine Uhr ──
 *
 * Jede Anfrage trägt den Schlüssel der Anwendung und den des Kontos und ist mit dem Geheimnis
 * unterschrieben, samt Uhrzeit. Geht die Uhr hier anders als dort, lehnt OVH ab: deshalb fragt
 * Strix einmal je Stunde, wie spät es bei OVH ist, und rechnet den Abstand ein. Europa, Kanada
 * und USA sind getrennt, ein Schlüssel gilt nur in seiner Region.
 *
 * ── Ein Schlüssel darf nur, was man ihm erlaubt hat ──
 *
 * Er wird mit einer Liste von Pfaden angelegt, oft nur für eine Zone, und die Liste aller Zonen
 * ist ihm dann verboten. Deshalb fragt Strix zuerst nach der Zone selbst und zählt nur auf, wenn
 * es keine findet. Beim Anbinden sieht es nach, ob Anlegen und Entfernen erlaubt sind.
 *
 * OVH führt einzelne Einträge mit Kennung. Eine Änderung gilt erst nach `refresh`.
 */

import { createHash } from 'node:crypto';
import { ApiError } from '../api';
import { msg } from '../i18n';
import { callProvider, credentialsRejected, readFields, refused } from './http';
import { withDelegation, zoneCandidates } from './nameservers';
import type { DnsProvider, ProviderZone, RecordWrite, ZoneRef } from './provider';
import type { DnsRecord } from './records';
import { readValue, rrsetFqdn, rrsetName, writeValue } from './rrsets';
import { normalizeDomain } from './zones';

const LABEL = 'OVHcloud';

/** Die Regionen, unter den Namen, die auch acme.sh benutzt. Die erste ist die Vorgabe. */
export const OVH_ENDPOINTS = {
  'ovh-eu': 'https://eu.api.ovh.com/1.0',
  'ovh-ca': 'https://ca.api.ovh.com/1.0',
  'ovh-us': 'https://api.us.ovhcloud.com/1.0',
} as const;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** So lange gilt ein Abstand der Uhren: die eigene kann inzwischen gestellt worden sein. */
const CLOCK_MS = 60 * 60_000;
const clockOffsets = new Map<string, { offset: number; until: number }>();

/** Wie weit die Uhr dieser Region vor der eigenen geht, in Sekunden. */
async function clockOffset(base: string): Promise<number> {
  const known = clockOffsets.get(base);
  if (known && known.until > Date.now()) return known.offset;
  const { json } = await callProvider(LABEL, `${base}/auth/time`);
  // Keine Uhrzeit: mit der eigenen versuchen und beim nächsten Mal wieder fragen.
  if (typeof json !== 'number') return 0;
  const offset = json - Math.floor(Date.now() / 1000);
  clockOffsets.set(base, { offset, until: Date.now() + CLOCK_MS });
  return offset;
}

/** So lehnt OVH eine Unterschrift ab, auch wenn nur die Uhrzeit darin nicht stimmt. */
const SIGNATURE_ERRORS = ['INVALID_SIGNATURE', 'QUERY_TIME_OUT'];

async function call<T>(token: string, method: string, path: string, body?: unknown, again = false): Promise<T> {
  const fields = readFields(token, LABEL, ['OVH_AK', 'OVH_AS', 'OVH_CK']);
  const base = OVH_ENDPOINTS[(fields.OVH_END_POINT || 'ovh-eu') as keyof typeof OVH_ENDPOINTS] ?? OVH_ENDPOINTS['ovh-eu'];
  const url = `${base}${path}`;
  const payload = body === undefined ? '' : JSON.stringify(body);
  const at = Math.floor(Date.now() / 1000) + (await clockOffset(base));
  const signature = createHash('sha1').update([fields.OVH_AS, fields.OVH_CK, method, url, payload, at].join('+')).digest('hex');
  const answer = await callProvider(LABEL, url, {
    method,
    headers: {
      'X-Ovh-Application': fields.OVH_AK,
      'X-Ovh-Consumer': fields.OVH_CK,
      'X-Ovh-Timestamp': String(at),
      'X-Ovh-Signature': `$1$${signature}`,
      Accept: 'application/json',
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(payload ? { body: payload } : {}),
  });
  if (answer.status >= 400) {
    const error = answer.json as { errorCode?: string; message?: string } | null;
    if (!again && SIGNATURE_ERRORS.includes(error?.errorCode ?? '')) {
      clockOffsets.delete(base);
      return call(token, method, path, body, true);
    }
    // Ein unbekannter oder abgelaufener Schlüssel kommt hier als 403, wie ein fehlendes Recht.
    if (error?.errorCode === 'INVALID_CREDENTIAL' || error?.errorCode === 'NOT_CREDENTIAL' || error?.errorCode === 'INVALID_KEY') {
      throw credentialsRejected(LABEL);
    }
    throw refused(LABEL, answer.status, error?.message ?? null);
  }
  return answer.json as T;
}

const notHere = (err: unknown) => err instanceof ApiError && (err.status === 404 || err.status === 403);

const zonePath = (zone: Pick<ZoneRef, 'name'>) => `/domain/zone/${encodeURIComponent(zone.name)}`;

async function listZones(token: string, near?: string): Promise<ProviderZone[]> {
  for (const name of zoneCandidates(near ?? '').filter((candidate) => !candidate.startsWith('*'))) {
    const found = await call<{ nameServers?: string[] }>(token, 'GET', zonePath({ name })).catch((err: unknown) => {
      if (notHere(err)) return null;
      throw err;
    });
    if (found) return withDelegation([{ id: name, name, delegated: null }], near, async () => found.nameServers ?? []);
  }
  const names = await call<string[]>(token, 'GET', '/domain/zone');
  return names.map((name) => ({ id: name, name, delegated: null }));
}

/** Ob eine Regel des Schlüssels den Pfad erlaubt. `*` steht für alles, auch über einen Schrägstrich. */
function granted(rules: readonly { method: string; path: string }[], method: string, path: string): boolean {
  return rules.some((rule) => {
    const pattern = rule.path.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return rule.method === method && new RegExp(`^${pattern}$`).test(path);
  });
}

interface RawRecord {
  id: number;
  fieldType: string;
  subDomain: string | null;
  target: string;
  ttl: number | null;
}

function toRecord(raw: RawRecord, zone: ZoneRef): DnsRecord {
  return {
    id: String(raw.id),
    type: raw.fieldType,
    name: rrsetFqdn(raw.subDomain ?? '', zone.name),
    // Ein Ziel ohne Punkt am Ende ist dort relativ zur Zone, wie in einer Zonendatei.
    ...readValue(raw.fieldType, raw.target, zone.name),
    // 0 heißt dort: die Vorgabe der Zone.
    ttl: raw.ttl || null,
    proxied: false,
    comment: null,
    locked: false,
  };
}

const values = (input: RecordWrite, zone: ZoneRef) => ({
  subDomain: rrsetName(input.name, zone.name).replace(/^@$/, ''),
  // Anführungszeichen setzt OVH um einen Text selbst.
  target: input.type === 'TXT' ? input.content : writeValue(input.type, input.content, input.priority ?? null),
  ttl: input.ttl ?? 0,
});

const REFRESH_DELAYS_MS = [1_000, 3_000];

/** Ohne `refresh` steht die Änderung nur in der Verwaltung, und kein Nameserver zeigt sie. */
async function refresh(token: string, zone: ZoneRef): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await call(token, 'POST', `${zonePath(zone)}/refresh`);
      return;
    } catch (err) {
      if (notHere(err) || attempt >= REFRESH_DELAYS_MS.length) throw err;
      await pause(REFRESH_DELAYS_MS[attempt]);
    }
  }
}

interface Credential {
  status?: string;
  rules?: { method: string; path: string }[];
}

const missingRight = (method: string, path: string) =>
  new ApiError(
    msg('Dem OVH-Schlüssel fehlt ein Recht: {method} auf {path}. Legen Sie ihn mit diesem Recht neu an.', { method, path }),
    403
  );

/** So viele Einträge auf einmal: OVH nennt zu einer Zone nur Kennungen, jeder ist eine eigene Anfrage. */
const PARALLEL = 10;

export const ovh: DnsProvider = {
  id: 'ovh',
  listZones,

  /** Die Liste der Zonen taugt dafür nicht: ein Schlüssel für eine einzige Zone darf sie nicht sehen. */
  async probe(token) {
    const credential = await call<Credential>(token, 'GET', '/auth/currentCredential').catch((err: unknown) => {
      // Abgelehnt ist nur diese Auskunft, der Schlüssel selbst gilt.
      if (notHere(err)) return null;
      throw err;
    });
    if (credential?.status && credential.status !== 'validated') throw credentialsRejected(LABEL);
    const zones = '/domain/zone/';
    const writes = ({ method, path }: { method: string; path: string }) =>
      method === 'POST' && (path.startsWith(zones) || (path.includes('*') && zones.startsWith(path.split('*')[0])));
    if (credential?.rules && !credential.rules.some(writes)) throw missingRight('POST', `${zones}*`);
  },

  async assertWritable(token, zone) {
    const credential = await call<Credential>(token, 'GET', '/auth/currentCredential').catch(() => null);
    // Ohne Auskunft entscheidet der erste Eintrag.
    if (!credential?.rules) return;
    const needed = [
      ['POST', `${zonePath(zone)}/record`],
      ['DELETE', `${zonePath(zone)}/record/1`],
      ['POST', `${zonePath(zone)}/refresh`],
    ];
    const missing = needed.find(([method, path]) => !granted(credential.rules!, method, path));
    if (missing) throw missingRight(missing[0], missing[1].replace(/\/1$/, '/*'));
  },

  async listRecords(token, zone, names) {
    const queries = names
      ? [...new Set(names)].map((name) => `?subDomain=${encodeURIComponent(rrsetName(normalizeDomain(name), zone.name).replace(/^@$/, ''))}`)
      : [''];
    const ids = (await Promise.all(queries.map((query) => call<number[]>(token, 'GET', `${zonePath(zone)}/record${query}`)))).flat();
    const records: DnsRecord[] = [];
    for (let at = 0; at < ids.length; at += PARALLEL) {
      const raws = await Promise.all(ids.slice(at, at + PARALLEL).map((id) => call<RawRecord>(token, 'GET', `${zonePath(zone)}/record/${id}`)));
      records.push(...raws.map((raw) => toRecord(raw, zone)));
    }
    return records;
  },

  async createRecord(token, zone, input) {
    const created = await call<RawRecord>(token, 'POST', `${zonePath(zone)}/record`, { fieldType: input.type, ...values(input, zone) });
    await refresh(token, zone).catch(async (err: unknown) => {
      // Sonst gälte er beim nächsten Versuch als vorhanden, und kein Nameserver zeigte ihn.
      await call(token, 'DELETE', `${zonePath(zone)}/record/${created.id}`).catch(() => null);
      throw err;
    });
    return toRecord(created, zone);
  },

  async updateRecord(token, zone, current, input) {
    const next = values(input, zone);
    await call(token, 'PUT', `${zonePath(zone)}/record/${encodeURIComponent(current.id)}`, next);
    await refresh(token, zone);
    return toRecord({ id: Number(current.id), fieldType: input.type, ...next }, zone);
  },

  async deleteRecord(token, zone, current) {
    await call(token, 'DELETE', `${zonePath(zone)}/record/${encodeURIComponent(current.id)}`);
    await refresh(token, zone);
  },
};
