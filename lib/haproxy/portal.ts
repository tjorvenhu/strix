/**
 * Angemeldete Adressen: was das Captive Portal freischaltet, und wie HAProxy es prüft.
 *
 * ── Wer was tut ──
 *
 * Wer sich auf der Portalseite anmeldet, dessen öffentliche Adresse kommt für eine begrenzte Zeit in
 * die Listen der Einträge, für die sein Konto zählt. Je Eintrag eine Datei:
 *
 *     /etc/haproxy/strix-portal/<id>.map      198.51.100.7 1798761600
 *
 * Daneben steht das Ende als Unix-Zeit, und HAProxy vergleicht es bei jeder Anfrage und jeder neuen
 * Verbindung selbst mit der Uhr. Steht Strix, läuft eine Freischaltung trotzdem ab. Weil die Liste
 * eine Datei ist, übersteht sie ein Neuladen, und das Ende verschiebt sich dabei nicht. Gesetzt wird
 * sie zur Laufzeit über den Stats-Socket, ohne Neuladen (`lib/portal/sync.ts`).
 *
 * Eine `stick-table` täte es nicht: sie ist nach jedem Neuladen leer, und ihr Ablauf begänne neu.
 *
 * ── Im Zweifel zu ──
 *
 * Wer nicht in der Liste steht, bekommt als Ende 0. Ohne Anmeldung, mit ausgeschaltetem Portal und mit
 * einer leeren Datei kommt also niemand durch. Fehlt die Datei, lehnt HAProxy die Konfiguration ab:
 * deshalb legt `prepareConfig` sie vor jeder Prüfung an.
 *
 * ── Wer zählt ──
 *
 * Steht als ACL `portal_<id>` in der Datei, die keine Regel benutzt: HAProxy rechnet sie nie aus. So
 * bleibt `haproxy.cfg` die Wahrheit, auch für Fassungen und den Abgleich.
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-portal.ts`).
 */

import { msg, type Message } from '../i18n/translate';
import { chunks, clean } from './blocks';
import { GROUP_MARK, hasSubjects, isUserId, readSubjects, type Subjects } from './subjects';

export const PORTAL_DIR = '/etc/haproxy/strix-portal';
export const portalMapFile = (id: string): string => `${PORTAL_DIR}/${id}.map`;

export const portalAclFor = (id: string): string => `portal_${id}`;

/** Das Ende der Freischaltung liegt in der Zukunft. `scope`: `txn` in einem Frontend, `sess` vor der ersten Anfrage. */
const isOpen = (scope: 'txn' | 'sess') => `{ date,sub(${scope}.strix_portal) -m int lt 0 }`;
const lookUp = (id: string, scope: 'txn' | 'sess') =>
  `set-var(${scope}.strix_portal) src,map_ip_int(${portalMapFile(id)},0)`;

/** Wer zählt. Die feste Zeichenkette kommt in keiner Kennung vor, die Bedingung träfe also nie. */
export function portalAclLines(id: string, access: Subjects | null | undefined): string[] {
  if (!access) return [];
  const values = [...access.users, ...access.groups.map((group) => GROUP_MARK + group)];
  return chunks(values).map((part) => `acl ${portalAclFor(id)} str(.) -m str -- ${part.join(' ')}`);
}

/** Die Auswahl aus den ACL-Zeilen eines Eintrags. `null`: keine, oder nicht so, wie Strix sie schreibt. */
export function readPortalAcl(id: string, lines: readonly string[]): Subjects | null {
  const start = `acl ${portalAclFor(id)} str(.) -m str -- `;
  const values = lines.flatMap((line) => (line.startsWith(start) ? line.slice(start.length).split(/\s+/) : []));
  const access: Subjects = {
    users: values.filter((value) => !value.startsWith(GROUP_MARK)),
    groups: values.filter((value) => value.startsWith(GROUP_MARK)).map((value) => value.slice(1)),
  };
  const same = portalAclLines(id, access).join('\n') === lines.join('\n');
  return same && isValidPortalAccess(access) ? access : null;
}

export const isValidPortalAccess = (access: Subjects): boolean =>
  hasSubjects(access) && [...access.users, ...access.groups].every(isUserId);

/** Aus einem Request-Rumpf. `undefined`: nicht genannt, beim Ändern bleibt es dann, wie es ist. */
export function readPortalInput(raw: Readonly<Record<string, unknown>>): Subjects | null | undefined {
  const given = readSubjects(raw, { users: 'portalUsers', groups: 'portalGroups', whole: 'portal' });
  if (given === undefined) return raw.portal === null ? null : undefined;
  return hasSubjects(given) ? given : null;
}

export function validatePortalAccess(access: Subjects | null | undefined): Message | null {
  return access && !isValidPortalAccess(access)
    ? msg('Die Angaben zu den angemeldeten Adressen haben nicht die erwartete Form.')
    : null;
}

/** An einem Ziel: `flag` ist die Variable, die „durchgelassen“ heißt (`lock-exceptions.ts`). */
export function portalPassRules(id: string, target: string, flag: string): string[] {
  return [`http-request ${lookUp(id, 'txn')} if ${target}`, `http-request set-var(${flag}) bool(true) if ${target} ${isOpen('txn')}`];
}

/** An einer TCP-Weiterleitung: die Zeile vor der Absage, und die Bedingung in ihr. */
export const portalStreamRule = (id: string): string => `tcp-request connection ${lookUp(id, 'sess')}`;
export const PORTAL_STREAM_OPEN = isOpen('sess');

export interface PortalEntry extends Subjects {
  id: string;
}

const PORTAL_ACL = /^acl portal_(\S+) str\(\.\) -m str -- /;

/** Die Einträge mit angemeldeten Adressen, ohne die ganze Datei zu deuten: gefragt wird oft. */
export function portalEntries(text: string): PortalEntry[] {
  const lines = new Map<string, string[]>();
  for (const raw of text.split('\n')) {
    const line = clean(raw);
    const id = PORTAL_ACL.exec(line)?.[1];
    if (id) lines.set(id, [...(lines.get(id) ?? []), line]);
  }
  return [...lines].flatMap(([id, own]) => {
    const access = readPortalAcl(id, own);
    return access ? [{ id, ...access }] : [];
  });
}

/* ── Die Dateien ── */

/** Adresse oder Netz → Ende als Unix-Zeit. */
export type PortalMap = ReadonlyMap<string, number>;

export function renderPortalMap(map: PortalMap): string {
  return [...map].map(([address, until]) => `${address} ${until}\n`).sort().join('');
}

export function parsePortalMap(text: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const line of text.split('\n')) {
    const [address, until] = line.trim().split(/\s+/);
    if (address && Number.isInteger(Number(until))) map.set(address, Number(until));
  }
  return map;
}

/* ── Die Seite selbst ──
 *
 * Ein Ziel, dessen Backend Strix ist und das nur die Pfade der Anmeldung kennt. Genaue Pfade, nie ein
 * Anfang, aus demselben Grund wie bei `ACCESS_PATHS`: dahinter läge sonst die ganze Oberfläche. */

export const PORTAL_PATHS = {
  page: '/',
  login: '/.strix/anmelden',
  state: '/.strix/portal',
  address: '/.strix/adresse',
} as const;

const PORTAL_ROUTES: Record<keyof typeof PORTAL_PATHS, string> = {
  page: '/api/access/portal',
  login: '/api/access/login',
  state: '/api/access/portal/state',
  address: '/api/access/portal/address',
};

const names = Object.keys(PORTAL_PATHS) as (keyof typeof PORTAL_PATHS)[];

/** Woran das Backend der Portalseite zu erkennen ist. Alle Zeilen oder keine. */
export const PORTAL_PAGE_LINES: readonly string[] = [
  `http-request deny deny_status 404 if !{ path -m str -- ${names.map((name) => PORTAL_PATHS[name]).join(' ')} }`,
  // Die Adresse, um die es geht, hängt nicht daran, was im Block der globalen Einstellungen steht.
  'http-request set-header X-Forwarded-For %[src]',
  ...names.map((name) => `http-request set-path ${PORTAL_ROUTES[name]} if { path -m str -- ${PORTAL_PATHS[name]} }`),
];

/** Die Kennung des Ziels mit der Portalseite, oder `null`. */
export function portalPageId(text: string): string | null {
  if (!text.includes(PORTAL_PAGE_LINES[0])) return null;
  let backend: string | null = null;
  for (const raw of text.split('\n')) {
    const line = clean(raw);
    backend = /^backend\s+(\S+)$/.exec(line)?.[1] ?? backend;
    if (line === PORTAL_PAGE_LINES[0]) return backend;
  }
  return null;
}

/* ── Zwei Adressen ──
 *
 * Wer IPv4 und IPv6 hat, kommt mit dem Browser über das eine und mit SSH vielleicht über das andere.
 * Die Seite ruft deshalb zwei weitere Namen auf, einen nur mit A und einen nur mit AAAA. Sie stehen
 * als weitere Domains am Ziel: dasselbe Zertifikat, dieselben Pfade. */

export type AddressFamily = 4 | 6;

/** `vpn.example.org` → `vpn-v4.example.org`: neben dem Namen und nicht darunter, dann passt auch ein Wildcard-Zertifikat. */
export function familyDomain(domain: string, family: AddressFamily, apex: boolean): string {
  if (apex) return `v${family}.${domain}`;
  const [first, ...rest] = domain.split('.');
  return [`${first}-v${family}`, ...rest].join('.');
}

/** Unter welchem Namen die Seite je Adressfamilie erreichbar ist. Leer: sie erfasst nur die Adresse, von der jemand kommt. */
export function familyHosts(domains: readonly string[]): Partial<Record<AddressFamily, string>> {
  const [main = ''] = domains;
  const hosts: Partial<Record<AddressFamily, string>> = {};
  for (const family of [4, 6] as const) {
    const host = domains.find((domain) => domain === familyDomain(main, family, false) || domain === familyDomain(main, family, true));
    if (host) hosts[family] = host;
  }
  return hosts;
}
