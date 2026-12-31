/**
 * Was Strix an den `bind`-Zeilen von Port 80 und 443 ändert, wenn etwas davon eingeschaltet ist, und wie es
 * wieder verschwindet.
 *
 * ── Drei Zusätze, ein Weg ──
 *
 * - Client-Zertifikate (`client-cert.ts`): vor `crt …` steht die Liste der Namen, bei denen HAProxy nach einem
 *   Zertifikat fragt.
 * - TLS durchreichen (`passthrough.ts`): Port 443 gehört einem Frontend davor, das nur den Namen liest.
 * - PROXY-Protokoll von einem Load Balancer davor: eine Regel für dessen Adressen.
 *
 * Sie greifen ineinander: wer Port 443 öffnet, erwartet auch das PROXY-Protokoll. Deshalb nimmt Strix vor jeder
 * Prüfung erst alles heraus (`plainListeners`) und setzt dann ein, was heute gilt (`syncListeners`). Ohne
 * eingeschalteten Zusatz kommt dabei Zeichen für Zeichen dieselbe Datei heraus. Hat jemand die Blöcke von Hand
 * geändert, bricht es vorher ab (`assertUntouched`): die Änderung wäre sonst still weg.
 *
 * ── Das Frontend davor ──
 *
 * `strix_sni` lauscht auf Port 443 und gibt alles, was kein Ziel durchreicht, an `public_https` weiter, über einen
 * Unix-Socket und mit dem PROXY-Protokoll. Dort kommt der Besucher mit seiner echten Adresse an: Statistik,
 * Sperren, Länder und Raten rechnen wie vorher. Die eigentliche Zeile steht als Kommentar über der inneren, wie bei
 * der Probe auf anderen Ports (`trial-ports.ts`):
 *
 *     # STRIX SNI: bind :443 ssl crt /etc/haproxy/certs/ …
 *     bind unix@/var/lib/haproxy/strix-https.sock accept-proxy … ssl crt /etc/haproxy/certs/ …
 *
 * Ein Unix-Socket und kein Port auf 127.0.0.1: HAProxy glaubt dort jeder Adresse, die im PROXY-Protokoll steht.
 * Die Datei gehört dem Benutzer von HAProxy, sonst öffnet sie niemand. Sie liegt im `chroot`, weil HAProxy sie
 * nach dem Start von dort aus sucht. HTTP/3 läuft über UDP und bleibt, wo es ist.
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-tls-edge.ts`).
 */

import { msg, type Message } from '../i18n/translate';
import { clean, HTTPS_MARKER, SECTION_KEYWORDS } from './blocks';
import { CLIENT_CERT_LIST } from './client-cert';
import { groupedRules, HTTPS_RELAY, nameRules, SNI_FRONTEND, type PassthroughEntry } from './passthrough';
import { isValidSourceAddress, touchesMappedIpv4 } from './source-address';

const SNI_MARKER = '# TLS durchreichen: verteilt Port 443 nach dem Namen, von Strix geschrieben';
const SNI_BIND = '# STRIX SNI: ';
const MISDIRECTED_MARKER = '# Durchgereichte Domains';
const PROXY_MARKER = '# PROXY-Protokoll vom Load Balancer davor';
const SOCKET = 'strix-https.sock';

/** Ein Zustand der Datei, der sich nicht umstellen lässt. Der Aufrufer macht daraus seinen Fehler. */
export class ListenerError extends Error {
  constructor(readonly reason: Message) {
    super(reason.text);
    this.name = 'ListenerError';
  }
}

interface Section {
  /** Die Zeile `frontend …`. */
  start: number;
  /** Die Zeile danach, in der er endet. */
  end: number;
}

function frontends(lines: readonly string[]): Section[] {
  const found: Section[] = [];
  lines.forEach((line, start) => {
    if (!/^frontend\s/.test(clean(line))) return;
    let end = start + 1;
    while (end < lines.length && !SECTION_KEYWORDS.test(clean(lines[end]))) end++;
    found.push({ start, end });
  });
  return found;
}

const httpsFrontend = (lines: readonly string[]): Section | null =>
  frontends(lines).find(({ start, end }) => lines.slice(start, end).some((line) => clean(line) === HTTPS_MARKER)) ?? null;

/* ── Eine bind-Zeile ── */

/** Angaben zur Verbindung selbst. Sie bleiben am öffentlichen Port, alles andere gehört zu TLS und geht mit nach innen. */
const PORT_FLAGS = new Set(['v6only', 'v4v6', 'accept-proxy', 'tfo', 'defer-accept', 'transparent', 'tcp-ss']);
const PORT_VALUES = new Set(['interface', 'mss', 'backlog', 'maxconn', 'namespace', 'tcp-ut', 'nice', 'id', 'name', 'shards', 'thread', 'process']);

interface Bind {
  indent: string;
  address: string;
  /** Die Angaben zum Port. */
  outer: string[];
  /** Die Angaben zu TLS. */
  tls: string[];
}

function readBind(line: string): Bind | null {
  const match = /^(\s*)bind\s+(\S+)\s*(.*)$/.exec(line.replace(/\r$/, ''));
  if (!match) return null;
  const words = match[3].split(/\s+/).filter(Boolean);
  const outer: string[] = [];
  const tls: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (PORT_FLAGS.has(words[i])) outer.push(words[i]);
    else if (PORT_VALUES.has(words[i])) outer.push(words[i], words[++i] ?? '');
    else tls.push(words[i]);
  }
  return { indent: match[1], address: match[2], outer, tls };
}

/** Die Ports einer Adresse über TCP. Leer: ein Socket oder UDP. */
function tcpPorts(address: string): number[] {
  return address.split(',').flatMap((part) => (/^(\/|(unix|abns|abnsx|fd|sockpair|rhttp|rev|quic4|quic6|udp4|udp6)@)/.test(part) ? [] : [Number(/:(\d+)$/.exec(part)?.[1])]));
}

const isHttpsBind = (bind: Bind | null): bind is Bind => {
  const ports = bind ? tcpPorts(bind.address) : [];
  return ports.length > 0 && ports.every((port) => port === 443) && bind!.tls.includes('ssl');
};

/* ── Das PROXY-Protokoll ── */

const EXPECT = /^tcp-request connection expect-proxy layer4 if \{ src ([^{}]+) \}$/;
/** So viele Adressen hat kein Load Balancer. Eine Zeile muss reichen: zwei passende läsen zweimal. */
export const PROXY_FROM_MAX = 20;

/** Von wo HAProxy das PROXY-Protokoll annimmt. `null`: von Hand geändert. */
export function readProxyFrom(text: string): string[] | null {
  const lines = text.split('\n').map(clean);
  const blocks = lines.flatMap((line, index) => (line === PROXY_MARKER ? [EXPECT.exec(lines[index + 1] ?? '')?.[1] ?? ''] : []));
  const foreign = lines.filter((line) => /\bexpect-proxy\b/.test(line) && !line.startsWith('#')).length !== blocks.length;
  if (foreign || blocks.some((block) => block === '' || block !== blocks[0])) return null;
  return blocks[0]?.split(/\s+/) ?? [];
}

/** Fast jeder: dann schriebe jeder Besucher selbst, von welcher Adresse er kommt. */
const isTooWide = (address: string) => {
  const bits = /\/(\d+)$/.exec(address)?.[1];
  return bits !== undefined && Number(bits) < (address.includes(':') ? 16 : 8);
};

export function validateProxyFrom(addresses: readonly string[]): Message | null {
  const seen = new Set<string>();
  for (const address of addresses) {
    if (!isValidSourceAddress(address)) return msg('Keine gültige Adresse: {address}. Erwartet wird eine IP oder ein Netz wie 10.0.0.0/8.', { address });
    if (isTooWide(address)) return msg('Das Netz {address} ist zu groß. Jeder darin könnte sich mit dem PROXY-Protokoll eine beliebige Adresse geben. Tragen Sie die Adressen des Load Balancers ein.', { address });
    if (touchesMappedIpv4(address)) return msg('{address} meint auch IPv4-Adressen in der Schreibweise von IPv6. Tragen Sie IPv4-Adressen als solche ein, zum Beispiel 10.0.0.0/8.', { address });
    if (seen.has(address)) return msg('Die Adresse {address} steht doppelt in der Liste.', { address });
    seen.add(address);
  }
  return addresses.length > PROXY_FROM_MAX ? msg('Mehr als {max} Einträge gehen nicht.', { max: PROXY_FROM_MAX }) : null;
}

/* ── Die Blöcke fürs Durchreichen ── */

type NameGroup = ReturnType<typeof groupedRules>[number];

const SNI = 'req.ssl_sni';
const HOST = 'req.hdr(host),host_only';

/** Eine Verbindung zu einer anderen Domain, über die jemand nach einer durchgereichten fragt: ein Browser baut danach eine neue auf. */
const misdirectedLines = (groups: readonly NameGroup[]): string[] => [
  MISDIRECTED_MARKER,
  ...groups.toReversed().map(({ id, condition }) => `http-request set-var(txn.strix_tls) bool(${id === null ? 'false' : 'true'}) if { ${condition.replace(SNI, HOST)} }`),
  'http-request return status 421 content-type "text/plain; charset=utf-8" string "Misdirected Request" hdr Cache-Control no-store if { var(txn.strix_tls) -m bool }',
];

const sniLines = (groups: readonly NameGroup[], binds: readonly Bind[], server: string): string[] => [
  SNI_MARKER,
  `frontend ${SNI_FRONTEND}`,
  '    mode tcp',
  '    option tcplog',
  ...binds.map((bind) => `    bind ${[bind.address, ...bind.outer].join(' ')}`),
  '    tcp-request inspect-delay 5s',
  '    tcp-request content accept if { req.ssl_hello_type 1 }',
  ...groups.map(({ id, condition }) => `    use_backend ${id ?? HTTPS_RELAY} if { ${condition} }`),
  `    default_backend ${HTTPS_RELAY}`,
  '',
  `backend ${HTTPS_RELAY}`,
  '    mode tcp',
  // Wie lange eine Verbindung ohne Daten offen bleibt, entscheidet das Frontend dahinter.
  '    timeout tunnel 24h',
  // Dieselbe Verbindung steht dort noch einmal im Log, mit Anfrage und Ziel.
  '    tcp-request content set-log-level silent',
  `    server https ${server} send-proxy-v2`,
];

/** Die Zeile hinter dem Block, der bei `start` beginnt. `null`: ihm fehlt das Ende. */
function sniEnd(lines: readonly string[], start: number): number | null {
  let end = start;
  while (end < lines.length && clean(lines[end]) !== `backend ${HTTPS_RELAY}`) end++;
  if (end === lines.length) return null;
  do end++;
  while (end < lines.length && /^\s+\S/.test(lines[end]));
  return end;
}

const RULE = /^use_backend (\S+) if \{ (req\.ssl_sni (?:-m end )?-i [^{}]+) \}$/;
const INNER_BIND = new RegExp(`^bind unix@\\S*/${SOCKET.replace('.', '\\.')} accept-proxy(?: user \\S+)?(?: group \\S+)? mode 600 (.+)$`);
const SERVER = new RegExp(`^server https (unix@\\S*/${SOCKET.replace('.', '\\.')}) `);

const changedByHand = (found: string, expected: string): ListenerError =>
  new ListenerError(
    found === ''
      ? msg('Für TLS durchreichen schreibt Strix Zeilen in haproxy.cfg, und dort hat jemand etwas geändert. Es fehlt „{expected}“. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.', { expected })
      : expected === ''
        ? msg('Für TLS durchreichen schreibt Strix Zeilen in haproxy.cfg, und dort hat jemand etwas geändert. Vor „{found}“ gehört eine Leerzeile. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.', { found })
        : msg('Für TLS durchreichen schreibt Strix Zeilen in haproxy.cfg, und dort hat jemand etwas geändert. Statt „{found}“ gehört dorthin „{expected}“. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.', { found, expected })
  );

function assertSame(found: readonly string[], expected: readonly string[]): void {
  for (let i = 0; i < Math.max(found.length, expected.length); i++) {
    const [is, should] = [found[i] ?? '', clean(expected[i] ?? '')];
    if (is !== should) throw changedByHand(is, should);
  }
}

/**
 * Wirft, wenn die Blöcke fürs Durchreichen nicht mehr so dastehen, wie Strix sie schreibt. Verglichen wird mit dem, was
 * dieselben Funktionen aus den gelesenen Namen und Ports noch einmal schrieben. `entries`: die Ziele von jetzt. Mit den
 * gemeinten Ports, nicht denen einer Probe.
 */
export function assertUntouched(text: string, entries: readonly PassthroughEntry[]): void {
  if (![SNI_MARKER, SNI_BIND, MISDIRECTED_MARKER, `frontend ${SNI_FRONTEND}`, `backend ${HTTPS_RELAY}`].some((mark) => text.includes(mark))) return;
  const ownProxy = readProxyFrom(text) !== null;
  const lines = text.split('\n').map(clean).filter((line, index, all) => !ownProxy || (line !== PROXY_MARKER && all[index - 1] !== PROXY_MARKER));

  const start = lines.indexOf(SNI_MARKER);
  if (start === -1) throw changedByHand('', SNI_MARKER);
  const next = lines.findIndex((line, index) => index > start && line === `backend ${HTTPS_RELAY}`);
  if (next === -1) throw changedByHand('', `backend ${HTTPS_RELAY}`);
  let end = next + 1;
  while (end < lines.length && !SECTION_KEYWORDS.test(lines[end])) end++;
  // Eine Überschrift dahinter gehört schon zum nächsten Abschnitt.
  while (lines[end - 1] === '' || lines[end - 1].startsWith('#')) end--;
  const block = lines.slice(start, end);

  const groups = block.flatMap((line): NameGroup[] => {
    const rule = RULE.exec(line);
    return rule ? [{ id: rule[1] === HTTPS_RELAY ? null : rule[1], condition: rule[2] }] : [];
  });
  const kept = lines.flatMap((line, index) => (line.startsWith(SNI_BIND) ? [index] : []));
  const binds = kept.flatMap((index) => readBind(lines[index].slice(SNI_BIND.length)) ?? []);
  const server = block.flatMap((line) => SERVER.exec(line)?.[1] ?? [])[0] ?? `unix@/${SOCKET}`;
  assertSame(block, sniLines(groups, binds, server));

  const expected = [...misdirectedLines(groups), ''];
  const marker = lines.indexOf(MISDIRECTED_MARKER);
  if (marker === -1) throw changedByHand('', MISDIRECTED_MARKER);
  assertSame(lines.slice(marker, marker + expected.length), expected);

  const inner = lines[kept[0] + 1] ?? '';
  const tls = binds[0]?.tls.join(' ') ?? '';
  if (INNER_BIND.exec(inner)?.[1] !== tls) throw changedByHand(inner, `bind unix@…/${SOCKET} accept-proxy … ${tls}`);

  // Steht das Ziel noch da und nennt keine lesbaren Domains, fiele es still aus der Verteilung.
  const lost = groups.find(({ id }) => id !== null && !entries.some((entry) => entry.id === id) && lines.includes(`backend ${id}`));
  if (lost) {
    throw new ListenerError(
      msg('Die Domains von „{id}“ (acl sni_{id}) hat jemand in haproxy.cfg so geändert, dass Strix sie nicht mehr liest. Das Ziel bekäme keine Verbindungen mehr. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.', { id: lost.id! })
    );
  }
}

/* ── Herausnehmen ── */

const withoutList = (bind: string): string => bind.replace(` crt-list ${CLIENT_CERT_LIST}`, '');

/** Ob einer der Zusätze eingesetzt ist. */
export const hasListeners = (text: string): boolean => [SNI_MARKER, SNI_BIND, MISDIRECTED_MARKER, PROXY_MARKER, CLIENT_CERT_LIST].some((mark) => text.includes(mark));

/** Die Datei ohne die drei Zusätze: so, wie sie wäre, hätte sie nie jemand eingeschaltet. Wer sie danach schreibt, ruft vorher `assertUntouched`. */
export function plainListeners(text: string): string {
  if (!hasListeners(text)) return text;
  const keepsProxy = readProxyFrom(text) === null;
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = clean(lines[i]);
    const blockEnd = line === SNI_MARKER ? sniEnd(lines, i) : null;
    if (blockEnd !== null) {
      // Bis hinter das zweite Backend. Die Leerzeile davor kam mit dem Block.
      if (clean(out.at(-1) ?? 'x') === '') out.pop();
      i = blockEnd - 1;
      continue;
    }
    if (line === MISDIRECTED_MARKER) {
      while (i + 1 < lines.length && lines[i + 1].includes('txn.strix_tls')) i++;
      if (clean(lines[i + 1] ?? 'x') === '') i++;
      continue;
    }
    if (line === PROXY_MARKER && !keepsProxy) {
      i++;
      continue;
    }
    if (line.startsWith(SNI_BIND)) {
      out.push(withoutList(lines[i].replace(SNI_BIND, '')));
      if (clean(lines[i + 1] ?? '').startsWith('bind ') && lines[i + 1].includes(SOCKET.replace('.sock', ''))) i++;
      continue;
    }
    out.push(line.startsWith('bind ') ? withoutList(lines[i]) : lines[i]);
  }
  return out.join('\n');
}

/* ── Einsetzen ── */

export interface ListenerContext {
  /** Es gibt ein Ziel mit Client-Zertifikaten. */
  clientCerts: boolean;
  passthrough: readonly PassthroughEntry[];
  /** Die Domains aller Ziele, deren Verbindungen HAProxy selbst öffnet. Gebraucht nur neben einer durchgereichten Wildcard. */
  httpDomains: readonly string[];
  /** Fehlt es, bleibt, was dasteht. */
  proxyFrom?: readonly string[];
}

const NO_HTTPS = msg('In der Konfiguration fehlt eine Zeile „bind“ für Port 443 mit eigenen Zertifikaten. Client-Zertifikate und TLS durchreichen brauchen sie.');

function withClientCertList(lines: string[]): string[] {
  const section = httpsFrontend(lines);
  let found = false;
  const next = lines.map((line, index) => {
    if (!section || index <= section.start || index >= section.end || !/^\s*bind\s.*\sssl\s.*\bcrt\s/.test(line)) return line;
    found = true;
    return line.replace(/\scrt\s/, (crt) => ` crt-list ${CLIENT_CERT_LIST}${crt}`);
  });
  if (!found) throw new ListenerError(NO_HTTPS);
  return next;
}

/** Wo der innere Socket liegt, von außen und aus dem `chroot` gesehen. */
function relaySocket(lines: readonly string[]): { bind: string; server: string } {
  const setting = (name: string) => {
    const start = lines.findIndex((line) => clean(line) === 'global');
    for (let i = start + 1; start !== -1 && i < lines.length && !SECTION_KEYWORDS.test(clean(lines[i])); i++) {
      const value = new RegExp(`^${name}\\s+(\\S+)`).exec(clean(lines[i]))?.[1];
      if (value) return value;
    }
    return null;
  };
  const chroot = setting('chroot');
  const owner = ['user', 'group'].flatMap((name) => (setting(name) ? [`${name} ${setting(name)}`] : []));
  // Ein `chroot`, dessen Ordner HAProxy selbst anlegt (`auto`, ab 3.3), ist leer, dorthin kommt keine Datei. Einen abstrakten
  // Socket öffnete jedes Programm auf dem Server und gäbe sich mit dem PROXY-Protokoll eine beliebige Adresse.
  if (chroot && !chroot.startsWith('/')) {
    throw new ListenerError(
      msg('Mit „chroot {value}“ geht TLS durchreichen nicht: HAProxy braucht dort einen festen Ordner. Tragen Sie in haproxy.cfg unter „global“ einen ein, zum Beispiel „chroot /var/lib/haproxy“.', { value: chroot })
    );
  }
  const dir = (chroot ?? '/var/lib/haproxy').replace(/\/+$/, '');
  return { bind: [`unix@${dir}/${SOCKET} accept-proxy`, ...owner, 'mode 600'].join(' '), server: `unix@${chroot ? '' : dir}/${SOCKET}` };
}

function withPassthrough(lines: string[], context: ListenerContext): string[] {
  const section = httpsFrontend(lines);
  if (!section) throw new ListenerError(NO_HTTPS);
  const binds = lines.slice(section.start, section.end).map(readBind).filter(isHttpsBind);
  if (binds.length === 0) throw new ListenerError(NO_HTTPS);
  if (new Set(binds.map((bind) => bind.tls.join(' '))).size > 1) {
    throw new ListenerError(msg('Die Zeilen „bind“ für Port 443 unterscheiden sich in ihren Angaben zu TLS. TLS durchreichen geht nur, wenn sie gleich sind.'));
  }
  const socket = relaySocket(lines);
  const groups = groupedRules(nameRules(context.passthrough, context.httpDomains), SNI);

  let first = true;
  const inner = lines.slice(section.start, section.end).flatMap((line) => {
    const bind = readBind(line);
    if (!isHttpsBind(bind)) return [line];
    const kept = `${bind.indent}${SNI_BIND}${line.trim()}`;
    if (!first) return [kept];
    first = false;
    return [kept, `${bind.indent}bind ${socket.bind} ${bind.tls.join(' ')}`];
  });
  const marker = inner.findIndex((line) => clean(line) === HTTPS_MARKER);
  const indent = /^\s*/.exec(inner[marker])![0];
  inner.splice(marker, 0, ...misdirectedLines(groups).map((line) => `${indent}${line}`), '');

  const block = sniLines(groups, binds, socket.server);
  const next = [...lines.slice(0, section.start), ...inner, ...lines.slice(section.end)];
  let last = next.length;
  while (last > 0 && clean(next[last - 1]) === '') last--;
  return [...next.slice(0, last), '', ...block, ...next.slice(last)];
}

function withProxyFrom(lines: string[], addresses: readonly string[]): string[] {
  const targets = frontends(lines).filter(({ start, end }) =>
    lines.slice(start, end).some((line) => tcpPorts(readBind(line)?.address ?? '/').some((port) => port === 80 || port === 443))
  );
  if (targets.length === 0) throw new ListenerError(NO_HTTPS);
  const next = [...lines];
  for (const { start } of targets.reverse()) {
    // Vor den Ports: dahinter setzen andere Blöcke ihre Zeilen ein und rechnen mit der letzten `bind`-Zeile.
    next.splice(start + 1, 0, `    ${PROXY_MARKER}`, `    tcp-request connection expect-proxy layer4 if { src ${addresses.join(' ')} }`);
  }
  return next;
}

/** Alle drei Zusätze auf den heutigen Stand bringen. Mit den gemeinten Ports, nicht denen einer Probe. */
export function syncListeners(text: string, context: ListenerContext): string {
  const current = readProxyFrom(text);
  if (current === null && (context.proxyFrom !== undefined || context.passthrough.length > 0)) {
    throw new ListenerError(msg('Das PROXY-Protokoll wurde in der Konfiguration von Hand eingerichtet. Entfernen Sie diese Zeilen („expect-proxy“) zuerst.'));
  }
  const from = context.proxyFrom ?? current ?? [];
  assertUntouched(text, context.passthrough);
  let lines = plainListeners(text).split('\n');
  if (context.clientCerts) lines = withClientCertList(lines);
  if (context.passthrough.length > 0) lines = withPassthrough(lines, context);
  if (from.length > 0) lines = withProxyFrom(lines, from);
  return lines.join('\n');
}
