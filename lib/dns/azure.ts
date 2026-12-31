/**
 * Der Zugang zu Azure DNS über den Azure Resource Manager (Fassung 2018-05-01). Gebaut nach der
 * API-Referenz, noch an keinem echten Konto erprobt.
 *
 * Angemeldet wird ein Dienstprinzipal: Verzeichnis, Anwendung und ihr Geheimnis ergeben ein Token
 * für eine Stunde. Es bleibt im Speicher, sonst wäre jede Anfrage zwei. Die Kennung einer Zone
 * ist ihr ganzer Pfad samt Ressourcengruppe: die muss so niemand angeben.
 *
 * Azure führt Sätze (`rrset-provider.ts`). Ein ETag sorgt dafür, dass Strix keinen Satz ersetzt,
 * den inzwischen jemand anderes geändert hat. Nur die öffentliche Azure-Cloud, nicht die für
 * China oder US-Behörden.
 */

import { createHash } from 'node:crypto';
import { ApiError } from '../api';
import { msg } from '../i18n';
import { callProvider, credentialsRejected, readFields, refused, tooMany } from './http';
import { withDelegation } from './nameservers';
import type { DnsProvider, ProviderZone } from './provider';
import { rrsetProvider, type RecordSet } from './rrset-provider';
import { formatTxt } from './rrsets';

const LABEL = 'Azure DNS';
const API = 'https://management.azure.com';
const LOGIN = 'https://login.microsoftonline.com';
const VERSION = 'api-version=2018-05-01';
const MAX_PAGES = 100;

/** Jeder Satz braucht seine TTL. */
const DEFAULT_TTL = 3600;

const fieldsOf = (token: string) =>
  readFields(token, LABEL, ['AZUREDNS_SUBSCRIPTIONID', 'AZUREDNS_TENANTID', 'AZUREDNS_APPID', 'AZUREDNS_CLIENTSECRET']);

/* ── Anmelden ── */

const sessions = new Map<string, { bearer: string; until: number }>();

async function bearerFor(token: string): Promise<string> {
  const key = createHash('sha256').update(token).digest('hex');
  const known = sessions.get(key);
  if (known && known.until > Date.now()) return known.bearer;

  const fields = fieldsOf(token);
  const { status, json } = await callProvider(LABEL, `${LOGIN}/${encodeURIComponent(fields.AZUREDNS_TENANTID)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: fields.AZUREDNS_APPID,
      client_secret: fields.AZUREDNS_CLIENTSECRET,
      scope: `${API}/.default`,
    }).toString(),
  });
  const answer = json as { access_token?: string; expires_in?: number } | null;
  // Unbekanntes Verzeichnis, unbekannte Anwendung, falsches oder abgelaufenes Geheimnis: alles 400 oder 401.
  if (status >= 400 || !answer?.access_token) throw credentialsRejected(LABEL);
  sessions.set(key, { bearer: answer.access_token, until: Date.now() + ((answer.expires_in ?? 600) - 300) * 1000 });
  return answer.access_token;
}

/* ── Anfragen ── */

async function call<T>(token: string, url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<T> {
  const answer = await callProvider(LABEL, url, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${await bearerFor(token)}`,
      Accept: 'application/json',
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (answer.status === 412) {
    throw new ApiError(msg('Diesen Eintrag hat gerade jemand anderes geändert. Bitte noch einmal versuchen.'), 409);
  }
  if (answer.status >= 400) {
    throw refused(LABEL, answer.status, (answer.json as { error?: { message?: string } } | null)?.error?.message ?? null);
  }
  return answer.json as T;
}

async function list<T>(token: string, path: string): Promise<T[]> {
  const found: T[] = [];
  let url: string | undefined = `${API}${path}?${VERSION}&$top=500`;
  for (let page = 0; url; page += 1) {
    if (page >= MAX_PAGES) throw tooMany(LABEL);
    const body: { value: T[]; nextLink?: string } = await call(token, url);
    found.push(...body.value);
    // Mit der Anfrage geht das Token mit: nur zu Azure selbst.
    url = body.nextLink?.startsWith(`${API}/`) ? body.nextLink : undefined;
  }
  return found;
}

/* ── Sätze ── */

interface RawSet {
  name: string;
  /** `Microsoft.Network/dnsZones/TXT` */
  type: string;
  etag?: string;
  properties: Record<string, unknown> & {
    TTL?: number;
    metadata?: Record<string, string>;
    targetResource?: { id?: string };
  };
}

/** Je Art, wo die Werte stehen, und wie einer zwischen Azure und der Zonendatei übersetzt wird. */
const KINDS: Record<string, { read: (properties: RawSet['properties']) => string[]; write: (values: string[]) => object }> = {
  A: {
    read: (raw) => ((raw.ARecords ?? []) as { ipv4Address: string }[]).map((entry) => entry.ipv4Address),
    write: (values) => ({ ARecords: values.map((ipv4Address) => ({ ipv4Address })) }),
  },
  AAAA: {
    read: (raw) => ((raw.AAAARecords ?? []) as { ipv6Address: string }[]).map((entry) => entry.ipv6Address),
    write: (values) => ({ AAAARecords: values.map((ipv6Address) => ({ ipv6Address })) }),
  },
  CNAME: {
    read: (raw) => (raw.CNAMERecord ? [`${(raw.CNAMERecord as { cname: string }).cname.replace(/\.$/, '')}.`] : []),
    write: ([value]) => ({ CNAMERecord: { cname: value.replace(/\.$/, '') } }),
  },
  TXT: {
    read: (raw) => ((raw.TXTRecords ?? []) as { value: string[] }[]).map((entry) => entry.value.map(formatTxt).join(' ')),
    // `"a" "b"` wird wieder die Liste, die es war: jedes Stück höchstens 255 Zeichen.
    write: (values) => ({
      TXTRecords: values.map((value) => ({
        value: [...value.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1].replace(/\\(.)/g, '$1')),
      })),
    }),
  },
  NS: {
    read: (raw) => ((raw.NSRecords ?? []) as { nsdname: string }[]).map((entry) => `${entry.nsdname.replace(/\.$/, '')}.`),
    write: (values) => ({ NSRecords: values.map((nsdname) => ({ nsdname })) }),
  },
};

function readSet(raw: RawSet): RecordSet {
  const type = raw.type.split('/').pop() ?? '';
  const values = KINDS[type]?.read(raw.properties) ?? [];
  return {
    name: raw.name.toLowerCase(),
    type,
    ttl: raw.properties.TTL ?? null,
    // Eine Art, die Strix nicht schreibt, oder ein Alias auf eine Azure-Ressource: der Name ist belegt.
    values: values.length > 0 ? values : [''],
    locked: !KINDS[type] || Boolean(raw.properties.targetResource?.id),
    state: { etag: raw.etag, metadata: raw.properties.metadata },
  };
}

async function listZones(token: string, near?: string): Promise<ProviderZone[]> {
  const { AZUREDNS_SUBSCRIPTIONID: subscription } = fieldsOf(token);
  const raw = await list<{ id: string; name: string; properties?: { nameServers?: string[]; zoneType?: string } }>(
    token,
    `/subscriptions/${encodeURIComponent(subscription)}/providers/Microsoft.Network/dnszones`
  );
  const open = raw.filter((zone) => zone.properties?.zoneType !== 'Private');
  const nameservers = new Map(open.map((zone) => [zone.id, zone.properties?.nameServers ?? []]));
  // Dieselbe Zone darf in zwei Ressourcengruppen stehen.
  return withDelegation(
    open.map(({ id, name }) => ({ id, name, delegated: null })),
    near,
    async (zone) => nameservers.get(zone.id) ?? []
  );
}

export const azure: DnsProvider = rrsetProvider({
  id: 'azure',
  listZones,

  // Nach einem Namen lässt sich nicht suchen, nur nach einer Endung: gelesen wird die Zone.
  readSets: async (token, zone) => (await list<RawSet>(token, `${zone.id}/recordsets`)).map(readSet),

  async writeSet(token, zone, before, after) {
    const { name, type } = (after ?? before)!;
    const url = `${API}${zone.id}/${type}/${encodeURIComponent(name).replace('%40', '@')}?${VERSION}`;
    const { etag, metadata } = (before?.state ?? {}) as { etag?: string; metadata?: Record<string, string> };
    const condition: Record<string, string> = etag ? { 'If-Match': etag } : before ? {} : { 'If-None-Match': '*' };
    if (!after) {
      await call(token, url, { method: 'DELETE', headers: condition });
      return;
    }
    await call(token, url, {
      method: 'PUT',
      headers: condition,
      body: { properties: { ...(metadata ? { metadata } : {}), TTL: after.ttl ?? DEFAULT_TTL, ...KINDS[type].write(after.values) } },
    });
  },
});
