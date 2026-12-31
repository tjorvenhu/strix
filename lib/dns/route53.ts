/**
 * Der Zugang zu Amazon Route 53. Gebaut nach der API-Referenz (Fassung 2013-04-01), noch an
 * keinem echten Konto erprobt.
 *
 * ── Ein Satz wird getauscht, nicht überschrieben ──
 *
 * Route 53 führt Sätze (`rrset-provider.ts`). Ein Auftrag trägt „alten Satz entfernen, neuen
 * anlegen" und wird ganz ausgeführt oder gar nicht. Der alte muss dabei genau so dastehen, wie er
 * gelesen wurde: hat ihn inzwischen jemand geändert, lehnt Route 53 ab, und nichts geht verloren.
 *
 * ── Mehrere Zonen mit demselben Namen ──
 *
 * Route 53 lässt sie zu, eine private neben einer öffentlichen und auch mehrere öffentliche.
 * Private bleiben außen vor. Unter den öffentlichen steht die vorn, auf deren Nameserver die
 * Domain zeigt (`withDelegation`).
 *
 * ── Eine Änderung braucht bis zu einer Minute ──
 *
 * Erst dann kennen sie alle Nameserver (`INSYNC`). Strix wartet darauf, weil auf den Eintrag oft
 * gleich ein Zertifikat folgt. Steht sie nach der Frist noch aus, ist sie trotzdem angenommen.
 *
 * Die Antworten sind XML mit flachen, eindeutigen Namen: dafür reichen die zwei Funktionen unten.
 */

import { ApiError } from '../api';
import { msg } from '../i18n';
import { callProvider, credentialsRejected, rateLimited, readFields, refused, tooMany } from './http';
import { withDelegation } from './nameservers';
import type { DnsProvider, ProviderZone, ZoneRef } from './provider';
import { rrsetProvider, type RecordSet } from './rrset-provider';
import { rrsetFqdn, rrsetName } from './rrsets';
import { signAws } from './sigv4';
import { normalizeDomain } from './zones';

const LABEL = 'Amazon Route 53';
const API = 'https://route53.amazonaws.com';
const VERSION = '/2013-04-01';

/** Eine Vorgabe der Zone gibt es nicht, jeder Satz braucht seine TTL. */
const DEFAULT_TTL = 300;

const MAX_PAGES = 100;

/** Zusammen gut 45 Sekunden. */
const SYNC_DELAYS_MS = [2_000, 3_000, 5_000, 5_000, 10_000, 10_000, 10_000];
/** Fünf Anfragen je Sekunde und Konto, und an einer Zone eine nach der anderen. */
const BUSY_DELAYS_MS = [1_000, 2_000, 4_000];

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/* ── XML ── */

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name.startsWith('#')) return String.fromCodePoint(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
    return ENTITIES[name] ?? whole;
  });
}

const escapeXml = (value: string) => value.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Der Inhalt jedes Elements mit diesem Namen, roh. */
function blocks(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map((match) => match[1]);
}

const textOf = (xml: string, tag: string): string | null => {
  const [found] = blocks(xml, tag);
  return found === undefined ? null : decodeXml(found.trim());
};

/** Route 53 schreibt Sonderzeichen in Namen oktal: `*` kommt als `\052` zurück. */
const readName = (name: string) =>
  normalizeDomain(name.replace(/\\(\d{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8))));

/* ── Anfragen ── */

async function call(token: string, method: 'GET' | 'POST', path: string, body = ''): Promise<string> {
  const { AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret } = readFields(token, LABEL, [
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
  ]);
  const url = new URL(`${API}${VERSION}${path}`);
  for (let attempt = 0; ; attempt += 1) {
    const { status, text } = await callProvider(LABEL, url.href, {
      method,
      headers: {
        ...signAws({ id, secret }, { method, url, body, region: 'us-east-1', service: 'route53', at: new Date() }),
        ...(body ? { 'Content-Type': 'application/xml' } : {}),
      },
      ...(body ? { body } : {}),
    });
    if (status < 300) return text;
    const code = textOf(text, 'Code');
    if (code === 'Throttling' || code === 'PriorRequestNotComplete') {
      if (attempt >= BUSY_DELAYS_MS.length) throw rateLimited(LABEL);
      await pause(BUSY_DELAYS_MS[attempt]);
      continue;
    }
    if (code === 'InvalidClientTokenId' || code === 'SignatureDoesNotMatch' || code === 'InvalidSignature') {
      throw credentialsRejected(LABEL);
    }
    if (code === 'RequestExpired') {
      throw new ApiError(msg('Amazon Route 53 lehnt die Anfrage ab, weil die Uhr dieses Servers falsch geht. Bitte die Uhrzeit stellen.'), 502);
    }
    // InvalidChangeBatch nennt seinen Grund in `<Messages>`, alles andere in `<Message>`.
    throw refused(LABEL, status, textOf(text, 'Message'));
  }
}

async function nameserversOf(token: string, zoneId: string): Promise<string[]> {
  return blocks(await call(token, 'GET', `/hostedzone/${zoneId}`), 'NameServer').map(decodeXml);
}

async function listZones(token: string, near?: string): Promise<ProviderZone[]> {
  const zones: ProviderZone[] = [];
  let marker = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const xml = await call(token, 'GET', `/hostedzone?maxitems=100${marker && `&marker=${encodeURIComponent(marker)}`}`);
    for (const raw of blocks(xml, 'HostedZone')) {
      // Darin steht noch ein `<Name>`, der nicht der Name der Zone ist.
      const zone = raw.replace(/<Features>[\s\S]*?<\/Features>/, '');
      if (textOf(zone, 'PrivateZone') === 'true') continue;
      zones.push({
        id: (textOf(zone, 'Id') ?? '').replace(/^\/hostedzone\//, ''),
        name: readName(textOf(zone, 'Name') ?? ''),
        delegated: null,
      });
    }
    marker = textOf(xml, 'IsTruncated') === 'true' ? (textOf(xml, 'NextMarker') ?? '') : '';
    if (!marker) break;
    if (page === MAX_PAGES - 1) throw tooMany(LABEL);
  }
  // Ohne das Recht `GetHostedZone` bleibt offen, ob die Domain dorthin zeigt.
  return withDelegation(zones, near, (zone) => nameserversOf(token, zone.id)).catch(() => zones);
}

function readSet(xml: string, zone: ZoneRef): RecordSet {
  const alias = blocks(xml, 'AliasTarget')[0];
  return {
    name: rrsetName(readName(textOf(xml, 'Name') ?? ''), zone.name),
    type: textOf(xml, 'Type') ?? '',
    ttl: textOf(xml, 'TTL') === null ? null : Number(textOf(xml, 'TTL')),
    values: alias ? [textOf(alias, 'DNSName') ?? ''] : blocks(xml, 'Value').map((value) => decodeXml(value.trim())),
    // Ein Alias, oder einer von mehreren Sätzen mit Gewichtung, Region oder Ausfall.
    locked: alias !== undefined || textOf(xml, 'SetIdentifier') !== null,
  };
}

/** Eine Seite ab einem Namen. Darin stehen zuerst alle Sätze genau dieses Namens. */
const page = (token: string, zone: ZoneRef, from: string) =>
  call(token, 'GET', `/hostedzone/${zone.id}/rrset?maxitems=300${from}`);

function changeXml(action: 'CREATE' | 'DELETE', set: RecordSet, zone: ZoneRef): string {
  const values = set.values.map((value) => `<ResourceRecord><Value>${escapeXml(value)}</Value></ResourceRecord>`).join('');
  return (
    `<Change><Action>${action}</Action><ResourceRecordSet><Name>${escapeXml(rrsetFqdn(set.name, zone.name))}.</Name>` +
    `<Type>${set.type}</Type><TTL>${set.ttl ?? DEFAULT_TTL}</TTL><ResourceRecords>${values}</ResourceRecords></ResourceRecordSet></Change>`
  );
}

export const route53: DnsProvider = rrsetProvider({
  id: 'route53',
  listZones,

  async readSets(token, zone, names): Promise<RecordSet[]> {
    if (names) {
      const found = await Promise.all(
        [...new Set(names)].map(async (name) => {
          const xml = await page(token, zone, `&name=${encodeURIComponent(`${rrsetFqdn(name, zone.name)}.`)}`);
          return blocks(xml, 'ResourceRecordSet').map((raw) => readSet(raw, zone)).filter((set) => set.name === name);
        })
      );
      return found.flat();
    }
    const sets: RecordSet[] = [];
    let from = '';
    for (let count = 0; count < MAX_PAGES; count += 1) {
      const xml = await page(token, zone, from);
      sets.push(...blocks(xml, 'ResourceRecordSet').map((raw) => readSet(raw, zone)));
      if (textOf(xml, 'IsTruncated') !== 'true') return sets;
      const next = { name: textOf(xml, 'NextRecordName'), type: textOf(xml, 'NextRecordType'), identifier: textOf(xml, 'NextRecordIdentifier') };
      from = Object.entries(next).map(([key, value]) => (value ? `&${key}=${encodeURIComponent(value)}` : '')).join('');
    }
    throw tooMany(LABEL);
  },

  async writeSet(token, zone, before, after) {
    const changes = (before ? changeXml('DELETE', before, zone) : '') + (after ? changeXml('CREATE', after, zone) : '');
    const xml = await call(
      token,
      'POST',
      `/hostedzone/${zone.id}/rrset`,
      `<?xml version="1.0" encoding="UTF-8"?><ChangeResourceRecordSetsRequest xmlns="https://route53.amazonaws.com/doc/2013-04-01/"><ChangeBatch><Changes>${changes}</Changes></ChangeBatch></ChangeResourceRecordSetsRequest>`
    );
    const change = (textOf(xml, 'Id') ?? '').replace(/^\/change\//, '');
    // Aufzuräumen eilt nicht: niemand wartet darauf, dass ein Wert verschwindet, auch wenn andere bleiben.
    const added = after?.values.some((value) => !before?.values.includes(value));
    if (!added || !change) return;
    for (const delay of SYNC_DELAYS_MS) {
      await pause(delay);
      // Ohne das Recht `GetChange` ist nicht nachzusehen. Angenommen ist die Änderung trotzdem.
      const status = await call(token, 'GET', `/change/${change}`).then((answer) => textOf(answer, 'Status')).catch(() => 'INSYNC');
      if (status === 'INSYNC') return;
    }
  },
});
