/**
 * Der Zugang zu netcup über die DNS-Schnittstelle des CCP. Gebaut nach ihrer Beschreibung
 * (`endpoint.php`), noch an keinem echten Konto erprobt.
 *
 * ── Eine Sitzung je Vorgang ──
 *
 * Kundennummer, API-Key und API-Passwort ergeben eine Sitzung, die nach 15 Minuten ohne Anfrage
 * verfällt. Strix öffnet je Vorgang eine und meldet sich danach ab.
 *
 * ── Zonen werden gesucht, nicht gelistet ──
 *
 * Eine Liste der Domains gibt netcup nur an Wiederverkäufer. Gefragt wird nach der Domain und
 * dann ihren Eltern.
 *
 * ── Die neue API von netcup reicht nicht ──
 *
 * Sie (`api.netcup.com`) setzt nur Einträge für Zertifikate, keine für Ziele. Ihre Schlüssel
 * haben 64 Zeichen, die der CCP-Schnittstelle weniger: wer einen neuen einträgt, liest gleich,
 * welcher hierher gehört.
 *
 * Eine eigene TTL hat ein Eintrag dort nicht, sie gehört der Zone. Geschrieben wird eine Liste, in
 * der nur die Einträge stehen, um die es geht: die übrigen lässt netcup stehen.
 */

import { ApiError } from '../api';
import { msg } from '../i18n';
import { callProvider, credentialsRejected, readFields, refused } from './http';
import { zoneCandidates } from './nameservers';
import type { DnsProvider, ProviderZone, RecordWrite, ZoneRef } from './provider';
import type { DnsRecord } from './records';
import { readValue, rrsetFqdn, rrsetName, writeValue } from './rrsets';
import { normalizeDomain } from './zones';

const LABEL = 'netcup';
const API = 'https://ccp.netcup.net/run/webservice/servers/endpoint.php?JSON';

/** So lang ist ein Schlüssel der neuen API. */
const REST_KEY_LENGTH = 64;

/**
 * „Diese Zone gibt es hier nicht" (5028) und „das ist kein Domainname" (4013). Die Beschreibung
 * nennt keine Codes, beide stehen so im Hook `dns_netcup` von acme.sh.
 */
const NO_ZONE = [5028, 4013];

interface Answer<T> {
  status: string;
  statuscode: number;
  shortmessage?: string;
  longmessage?: string;
  responsedata?: T;
}

interface RawRecord {
  id: string;
  hostname: string;
  type: string;
  priority: string;
  destination: string;
}

type Ask = <T>(action: string, param?: object) => Promise<Answer<T>>;

const failed = (answer: Answer<unknown>) => refused(LABEL, 400, answer.longmessage || answer.shortmessage || String(answer.statuscode));

/** Anmelden, die Arbeit tun, abmelden. */
async function withSession<R>(token: string, work: (ask: Ask) => Promise<R>): Promise<R> {
  const fields = readFields(token, LABEL, ['NC_Apikey', 'NC_Apipw', 'NC_CID']);
  if (fields.NC_Apikey.length === REST_KEY_LENGTH) {
    throw new ApiError(
      msg('Dieser API-Key gehört zur neuen API von netcup, sie kann nur Zertifikate. Legen Sie im CCP unter Stammdaten, API einen Legacy API Key an.'),
      502
    );
  }
  const send = async <T>(action: string, param: object): Promise<Answer<T>> => {
    const { json, status } = await callProvider(LABEL, API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action, param: { customernumber: fields.NC_CID, apikey: fields.NC_Apikey, ...param } }),
    });
    const answer = json as Answer<T> | null;
    if (typeof answer?.status !== 'string') throw refused(LABEL, status, null);
    return answer;
  };
  const opened = await send<{ apisessionid?: string }>('login', { apipassword: fields.NC_Apipw });
  const apisessionid = opened.responsedata?.apisessionid;
  if (opened.status !== 'success' || !apisessionid) throw credentialsRejected(LABEL);
  try {
    return await work((action, param) => send(action, { apisessionid, ...param }));
  } finally {
    // Bleibt sie offen, verfällt sie von selbst.
    await send('logout', { apisessionid }).catch(() => null);
  }
}

async function records(ask: Ask, zone: ZoneRef): Promise<DnsRecord[]> {
  const answer = await ask<{ dnsrecords?: RawRecord[] }>('infoDnsRecords', { domainname: zone.name });
  if (answer.status !== 'success') throw failed(answer);
  return (answer.responsedata?.dnsrecords ?? []).map((raw) => toRecord(raw, zone));
}

function toRecord(raw: RawRecord, zone: ZoneRef): DnsRecord {
  return {
    id: String(raw.id),
    type: raw.type,
    name: rrsetFqdn(raw.hostname, zone.name),
    ...readValue(raw.type, raw.type === 'MX' ? `${raw.priority} ${raw.destination}` : raw.destination, zone.name),
    ttl: null,
    proxied: false,
    comment: null,
    locked: false,
  };
}

const row = (input: RecordWrite, zone: ZoneRef) => ({
  hostname: rrsetName(input.name, zone.name),
  type: input.type,
  priority: String(input.priority ?? 0),
  destination: input.type === 'TXT' ? input.content : writeValue(input.type, input.content, null),
});

async function write(ask: Ask, zone: ZoneRef, record: object): Promise<void> {
  const answer = await ask('updateDnsRecords', { domainname: zone.name, dnsrecordset: { dnsrecords: [record] } });
  if (answer.status !== 'success') throw failed(answer);
}

/** Der geschriebene Eintrag, nachgelesen: die Kennung eines neuen vergibt netcup und nennt sie nicht einzeln. */
async function readBack(ask: Ask, zone: ZoneRef, input: RecordWrite): Promise<DnsRecord> {
  const wanted = toRecord({ id: '', ...row(input, zone) }, zone);
  const found = (await records(ask, zone)).find(
    (entry) => entry.type === wanted.type && entry.name === wanted.name && entry.content === wanted.content
  );
  if (!found) throw new ApiError(msg('netcup hat den Eintrag angenommen, zeigt ihn aber nicht. Bitte im CCP nachsehen.'), 502);
  return found;
}

export const netcup: DnsProvider & Required<Pick<DnsProvider, 'probe'>> = {
  id: 'netcup',

  probe: (token) => withSession(token, async () => undefined),

  listZones: (token, near) =>
    withSession(token, async (ask): Promise<ProviderZone[]> => {
      for (const domainname of zoneCandidates(normalizeDomain(near ?? '').replace(/^\*\./, ''))) {
        const answer = await ask('infoDnsZone', { domainname });
        if (answer.status === 'success') return [{ id: domainname, name: domainname, delegated: null }];
        // Eine Ratengrenze oder Störung sagt nichts über die Zone.
        if (!NO_ZONE.includes(Number(answer.statuscode))) throw failed(answer);
      }
      return [];
    }),

  async listRecords(token, zone, names) {
    const found = await withSession(token, (ask) => records(ask, zone));
    const wanted = names && new Set(names.map(normalizeDomain));
    return wanted ? found.filter((record) => wanted.has(record.name)) : found;
  },

  createRecord: (token, zone, input) =>
    withSession(token, async (ask) => {
      await write(ask, zone, { id: '', ...row(input, zone), deleterecord: false, state: 'yes' });
      return readBack(ask, zone, input);
    }),

  updateRecord: (token, zone, current, input) =>
    withSession(token, async (ask) => {
      await write(ask, zone, { id: current.id, ...row(input, zone), deleterecord: false, state: 'yes' });
      return readBack(ask, zone, input);
    }),

  deleteRecord: (token, zone, current) =>
    withSession(token, (ask) => {
      const { name, type, content, priority } = current;
      const input = { type, name, content, ttl: null, priority: priority ?? 0 };
      return write(ask, zone, { id: current.id, ...row(input, zone), deleterecord: true, state: 'yes' });
    }),
};
