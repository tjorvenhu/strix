/**
 * TCP-Weiterleitungen: ein Port des Proxys, durchgereicht an ein Ziel
 * im Netz dahinter.
 *
 * ── Warum eine eigene Datei und nicht ein Feld an `HaproxyService` ──
 *
 * Ein Dienst in `config.ts` ist eine Domain. Er besteht aus einer Host-ACL im
 * Frontend, einer Weiche und einem Backend, er braucht ein Zertifikat, er kann
 * verdeckt werden (`shadowedBy`), und die Reihenfolge seines Blocks trägt
 * Bedeutung. Von alldem gilt hier nichts: eine TCP-Weiterleitung hat keine
 * Domain, kein Zertifikat, keine ACL und keine Nachbarn, die sie verdecken
 * könnten. Sie ist ein `listen`-Abschnitt, und der steht für sich.
 *
 * Beides in denselben Typ zu zwingen hieße, an jeder Stelle in `config.ts` ein
 * `if (stream)` einzuziehen — in der Domainprüfung, in der Einfügereihenfolge,
 * im Zertifikatspfad, im Sperrpfad.
 *
 * ── Was sie mit den Diensten teilt ──
 *
 * Die Marker-Blöcke. Eine TCP-Weiterleitung liegt im BACKENDS-Teil ihrer
 * Gruppe — dem einzigen der beiden, der außerhalb des Frontends liegt, und ein
 * `listen` innerhalb eines `frontend` wäre keine gültige Konfiguration. Sie
 * erscheint deshalb in derselben Liste wie die Dienste, und
 * `scopeMarkers`/`scopeResolver` kommen aus `config.ts` statt hier noch einmal
 * dazustehen.
 *
 * ── Der Port ist das Gefährliche ──
 *
 * Ein doppelt vergebener Port fällt `haproxy -c` NICHT auf: die Prüfung liest
 * die Datei, sie bindet keine Sockets. Bemerkt wird er erst beim Reload, und
 * dann steht die Maschine mit einer Konfiguration da, die durch die Prüfung
 * gekommen ist. Deshalb `bindConflict` — gegen jede `bind`-Zeile der Datei,
 * bevor überhaupt etwas geschrieben wird. Was auf der Maschine sonst noch auf
 * dem Port sitzt (sshd, ein Postgres, ein Docker-Mapping), weiß diese Datei
 * nicht; danach fragt die Vorabprüfung in `provision.ts`.
 *
 * ── TLS durchreichen ──
 *
 * Eine Weiterleitung mit `domains` statt eines eigenen Ports: Port 443, nach dem Namen verteilt. Für das
 * Formular ist es dieselbe Sache (Ziele, wer darf hin, Verfahren), in der Datei ein Backend statt eines
 * `listen`, denn den Port öffnet `strix_sni` für alle zusammen (`passthrough.ts`, `listeners.ts`).
 *
 * Ohne Importe außer denen aus `config.ts` und `lib/i18n` (rein), damit
 * Formular und Route dieselbe Prüfung benutzen und `tests/haproxy/streams.test.ts`
 * jede Einfügung an echtem Konfigurationstext nachrechnen kann.
 */

import { msg, msgid, type Message } from '../i18n/translate';
import { clean, quoted, SECTION_KEYWORDS, unquoted } from './blocks';
import { countriesOf, countryLines, guessCountries, isCountryLine, readCountries, readCountryLines, validateCountries, type CountryRule } from './countries';
import { PORTAL_STREAM_OPEN, portalAclFor, portalAclLines, portalStreamRule, readPortalAcl, readPortalInput, validatePortalAccess } from './portal';
import {
  PASSTHROUGH_PREFIX,
  passthroughAclFor,
  passthroughAclLines,
  passthroughConflict,
  passthroughEntries,
  readPassthroughAcl,
} from './passthrough';
import { isSendProxy, readSendProxyInput, type SendProxy } from './send-proxy';
import type { Subjects } from './subjects';
import {
  DOMAIN_PASSED,
  HaproxyConfigError,
  escapeRegExp,
  firstFreeId,
  insertBeforeScopeMarker,
  isValidBackendName,
  isValidBackendTarget,
  isValidDomain,
  isValidServiceId,
  isWildcardDomain,
  findDomainConflict,
  parseHaproxyConfig,
  serviceIdFor,
  isValidSourceAddress,
  isReservedSection,
  isValidWeight,
  wordsOverLimit,
  readServerParams,
  serverNames,
  readWeight,
  scopeMarkers,
  scopeResolver,
  serverParams,
  validateReserve,
  WEIGHT_MAX,
  WEIGHT_MIN,
  type HaproxyBackendServer,
  type HaproxyScope,
} from './config';

/* ── Das Verteilverfahren ──
 *
 * Eine eigene, kürzere Liste als bei den Diensten: `balance uri` liest den
 * angefragten Pfad, und den gibt es in `mode tcp` nicht — HAProxy lehnt die
 * Datei mit „only supported in HTTP mode" ab. Das fiele zwar schon beim
 * `haproxy -c` auf, aber eine Auswahl, die eine Möglichkeit anbietet, die
 * anschließend abgelehnt wird, ist keine Auswahl. */
export const STREAM_BALANCE = ['roundrobin', 'leastconn', 'source', 'random'] as const;
export type StreamBalance = (typeof STREAM_BALANCE)[number];

/** Dieselben etablierten Namen wie bei den Diensten, siehe `BALANCE_LABELS`.
 *  Eine eigene Karte statt eines `Pick<…>`, weil `uri` hier gar nicht
 *  existiert — ein Eintrag, der nur im Typ fehlt, stünde trotzdem in der
 *  Auswahl. */
export const STREAM_BALANCE_LABELS: Record<StreamBalance, string> = {
  roundrobin: 'Round Robin',
  leastconn: 'Least Connections',
  source: 'Source IP Hash',
  random: 'Random',
};

/** Die Erklärungen hinter dem „i". Bis auf `uri` dieselben wie bei den
 *  Diensten; `source` steht hier anders da, weil es in `mode tcp` die einzige
 *  Bindung überhaupt ist — einen Cookie gibt es ohne HTTP nicht. */
export const STREAM_BALANCE_HINTS: Record<StreamBalance, string> = {
  roundrobin: msgid(
    'Jede Verbindung geht an das nächste Ziel, der Reihe nach. Der Normalfall.'
  ),
  leastconn: msgid(
    'Immer an das Ziel mit den wenigsten offenen Verbindungen. Gut für Datenbanken, deren Verbindungen lange offen bleiben.'
  ),
  source: msgid(
    'Dieselbe Adresse landet immer beim selben Ziel, bis eines ausfällt oder dazukommt.'
  ),
  random: msgid('Ein zufällig gewähltes Ziel.'),
};

/** Ports, die auf dem Proxy bereits vergeben sind — nicht in der
 *  Datei, sondern durch den Zweck der Maschine. Sie stehen hier als Meldung mit
 *  Grund, damit nicht erst der Reload sagt, was los ist. Je Port ein ganzer
 *  Satz, damit der Grund nicht als Wert in einer übersetzten Meldung steht. */
const RESERVED_PORTS: Record<number, Message> = {
  22: msg('Port {port} ist auf einem Reverse-Proxy belegt: SSH. Darüber wird dieser Server verwaltet.', { port: 22 }),
  80: msg('Port {port} ist auf einem Reverse-Proxy belegt: HTTP. Darüber läuft die Weiterleitung auf HTTPS.', {
    port: 80,
  }),
  443: msg('Port {port} ist belegt: darüber laufen die Websites.', {
    port: 443,
  }),
  8888: msg(
    'Port {port} ist belegt: Strix braucht ihn, um Zertifikate zu erneuern.',
    { port: 8888 }
  ),
};

/** Die Länder gelten zusätzlich zu Absendern und angemeldeten Adressen: keine Freigabe hebt sie auf. */
export interface HaproxyStream extends CountryRule {
  /** Der Name des `listen`-Abschnitts. Er ist die Kennung. */
  id: string;
  /** In welchem Marker-Block der Eintrag steht. `null` heißt: außerhalb — von
   *  Hand gepflegt, wird angezeigt und nicht angefasst. */
  scope: HaproxyScope | null;
  /** Wie der Eintrag heißen soll (`description` im Abschnitt). Leer: er heißt nach seinem Port. */
  name: string;
  /**
   * Der Port aus der `bind`-Zeile. `null` heißt: keine lesbare Zeile — keine,
   * mehrere, oder eine mit Parametern, die dieses Formular nicht kennt.
   *
   * Nicht 0: ein Eintrag ohne bestimmbaren Port ist unbekannt und nicht „Port
   * null".
   */
  port: number | null;
  /** Gesetzt heißt: TLS dieser Domains wird auf Port 443 durchgereicht. Sonst leer. */
  domains: string[];
  servers: HaproxyBackendServer[];
  /** Ob das Ziel die Adresse des Besuchers über das PROXY-Protokoll bekommt. */
  sendProxy: SendProxy | null;
  balance: StreamBalance | null;
  /** Ob die server-Zeilen ein `check` tragen. In `mode tcp` ist das eine reine
   *  Verbindungsprobe: nimmt der Port drüben Verbindungen an. */
  check: boolean;
  /**
   * Von welchen festen Adressen der Port erreichbar ist. Leer heißt nur ohne `portal`: von überall.
   *
   * Eine eigene Liste je Eintrag, wie bei den Zielen (`HaproxyService.allowedIps`).
   */
  allowedSources: string[];
  /** Wessen angemeldete Adressen den Port erreichen (`portal.ts`), zusätzlich zu den festen. */
  portal: Subjects | null;
  /** Trägt den `# AUTO: id`-Kommentar, stammt also aus einem Vorgang wie diesem. */
  auto: boolean;
  /** Zeilen des Abschnitts, die dieses Modul nicht abbildet. Wie bei einem
   *  Dienst der Grund, warum `editable` existiert. */
  extras: string[];
  removable: boolean;
  editable: boolean;
}

interface StreamServerInput {
  /** Leer heißt: `server1`, `server2`, … nach Position. */
  name: string;
  target: string;
  /** Der Anteil dieses Ziels. `null` schreibt keine `weight`-Angabe. Dieselbe
   *  Bedeutung wie beim Dienst, siehe `HaproxyBackendServer.weight`. */
  weight: number | null;
  /** Springt ein, wenn kein anderes Ziel Verbindungen annimmt. Siehe `HaproxyBackendServer.backup`. */
  backup?: boolean;
}

export interface CreateStreamInput extends Partial<CountryRule> {
  scope: HaproxyScope;
  id: string;
  name: string;
  /** Mit `domains` immer 443. */
  port: number;
  domains?: string[];
  sendProxy?: SendProxy | null;
  servers: StreamServerInput[];
  balance: StreamBalance | null;
  check: boolean;
  allowedSources: string[];
  /** Fehlt das Feld, bleibt es beim Ändern, wie es ist: ein Aufrufer, der es nicht kennt, soll den Port nicht öffnen. */
  portal?: Subjects | null;
}

/** Ob jeder den Port erreicht. Gesperrte Länder ändern daran nichts, erlaubte schon. */
export const isOpenToAll = ({ allowedSources, portal, allowedCountries }: Pick<CreateStreamInput, 'allowedSources' | 'portal' | 'allowedCountries'>): boolean =>
  allowedSources.length === 0 && !portal && !allowedCountries?.length;

/* ── Was in einen Abschnitt geschrieben wird ── */

const MODE_LINE = 'mode tcp';
/**
 * Das Zugriffsprotokoll.
 *
 * Ohne die Zeile gilt, was im `defaults`-Block steht, und dort steht in der
 * Grundkonfiguration `option httplog` — ein HTTP-Format für einen Abschnitt ohne HTTP.
 * HAProxy meldet das als Warnung und schreibt danach Zeilen, in denen die
 * interessanten Felder leer sind. Eine Warnung, die jeder Neustart wiederholt,
 * liest irgendwann niemand mehr.
 */
const LOG_LINE = 'option tcplog';

/** Die Sperre auf die erlaubten Absender. `connection` und nicht `content`: die
 *  Entscheidung hängt allein an der Quell-IP, und dann soll sie fallen, bevor
 *  ein einziges Byte gelesen wird. */
function sourceRuleFor(sources: string[], portal: boolean): string {
  const allowed = [...(sources.length > 0 ? [`{ src ${sources.join(' ')} }`] : []), ...(portal ? [PORTAL_STREAM_OPEN] : [])];
  return `tcp-request connection reject if ${allowed.map((condition) => `!${condition}`).join(' ')}`;
}

/** Eine durchgereichte Verbindung hat `strix_sni` schon angenommen. In einem Backend gibt es nur noch `content`. */
const inBackend = (rule: string) => rule.replace(/^tcp-request connection /, 'tcp-request content ');

/** Wer den Port erreicht. Keine Zeile heißt: jeder. */
function accessLines(id: string, sources: string[], portal: Subjects | null | undefined, passed = false): string[] {
  if (sources.length === 0 && !portal) return [];
  const rules = [...(portal ? [portalStreamRule(id)] : []), sourceRuleFor(sources, Boolean(portal))];
  return [...portalAclLines(id, portal), ...(passed ? rules.map(inBackend) : rules)];
}

const SOURCE_RULE = /^tcp-request\s+(?:connection|content)\s+reject\s+if\s+!\{\s*src\s+([^}]+?)\s*\}(\s.*)?$/;
const BALANCE_RULE = /^balance\s+(\S+)$/;
/** Die `bind`-Zeile, so wie `renderStreamBlock` sie schreibt: nur der Port,
 *  ohne Adresse davor und ohne Parameter dahinter. Alles andere (`ssl`, `v4v6`,
 *  eine feste Adresse) wird gelesen und nicht nachgebaut. */
const BIND_LINE = /^bind\s+:(\d{1,5})$/;

/** `description` ist reiner Text für Menschen: HAProxy zeigt ihn auf seiner Statistikseite. */
const NAME_LINE = /^description "(.*)"$/;
export const STREAM_NAME_MAX = 60;
const isStreamName = (name: string) => name.length <= STREAM_NAME_MAX && name === name.trim() && !/\p{C}/u.test(name);

/** Der Eintrag in einer Zeile, für Protokoll, Meldungen und Historie. */
export function streamLabel({ name, port, domains }: Pick<CreateStreamInput, 'name' | 'domains'> & { port: number | null }): string {
  const address = domains?.length ? domains.join(', ') : port === null ? '' : `Port ${port}`;
  return name && address ? `${name} (${address})` : name || address;
}

/** Der Port aller Websites, und damit der jeder durchgereichten Verbindung. */
export const TLS_PORT = 443;

export const STREAM_PORT_MIN = 1;
export const STREAM_PORT_MAX = 65535;

/**
 * Die Eingabe prüfen. Gibt die Meldung zurück, die der Benutzer lesen soll,
 * oder `null` — wie `validateCreateInput`, und aus demselben Grund: dieselbe
 * Funktion läuft im Browser und in der Route.
 *
 * Was hier NICHT geprüft wird, ist der Portkonflikt. Dafür braucht es die
 * Konfiguration, und die liegt erst in `addStream` vor.
 */
export function validateStreamInput(input: CreateStreamInput): Message | null {
  return validateStream(input, true);
}

/**
 * Dasselbe für eine Weiterleitung, die es noch nicht gibt: eine leere Kennung
 * heißt dort „wird beim Anlegen vergeben" (`assignStreamId`).
 */
export function validateNewStream(input: CreateStreamInput): Message | null {
  return validateStream(input, input.id !== '');
}

/** Die Domains einer durchgereichten Verbindung. */
function validatePassedDomains({ domains = [], port, id }: CreateStreamInput, idGiven: boolean): Message | null {
  const seen = new Set<string>();
  for (const domain of domains) {
    if (domain.includes('*') && !isWildcardDomain(domain)) return msg('Eine Wildcard wird als *.beispiel.example geschrieben: {domain}', { domain });
    if (!isValidDomain(domain)) return msg('Ungültiger Domainname: {domain}', { domain });
    if (seen.has(domain)) return msg('Die Domain {domain} steht doppelt in der Liste.', { domain });
    seen.add(domain);
  }
  if (port !== TLS_PORT) return msg('TLS lässt sich nur auf Port 443 durchreichen.');
  if (idGiven && !id.startsWith(PASSTHROUGH_PREFIX)) return msg('Die Kennung beginnt hier mit {prefix}.', { prefix: PASSTHROUGH_PREFIX });
  return null;
}

/** Eine `Message`: das Formular übersetzt sie mit `t()`, die Route wirft sie als `ApiError`. */
function validateStream(input: CreateStreamInput, idGiven: boolean): Message | null {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(input.scope)) return msg('Es wurde keine Gruppe ausgewählt.');
  if (idGiven && !isValidServiceId(input.id)) {
    return msg('Die Kennung darf nur a-z, 0-9 und _ enthalten und muss mit einem Buchstaben oder einer Ziffer beginnen.');
  }

  if (!isStreamName(input.name)) {
    return msg('Der Name darf höchstens {max} Zeichen haben und keine Zeilenumbrüche.', { max: STREAM_NAME_MAX });
  }

  if (!Number.isInteger(input.port) || input.port < STREAM_PORT_MIN || input.port > STREAM_PORT_MAX) {
    return msg('Der Port muss eine ganze Zahl zwischen {min} und {max} sein.', {
      min: STREAM_PORT_MIN,
      max: STREAM_PORT_MAX,
    });
  }
  const domainsInvalid = input.domains?.length ? validatePassedDomains(input, idGiven) : (RESERVED_PORTS[input.port] ?? null);
  if (domainsInvalid) return domainsInvalid;
  if (!isSendProxy(input.sendProxy)) return msg('Unbekannte Fassung des PROXY-Protokolls. Erlaubt sind v1 und v2.');

  if (input.balance !== null && !STREAM_BALANCE.includes(input.balance)) {
    return msg('Unbekanntes Verteilverfahren.');
  }

  if (input.servers.length === 0) return msg('Mindestens ein Ziel wird benötigt.');
  const seenNames = new Set<string>();
  for (const server of input.servers) {
    if (server.name) {
      if (!isValidBackendName(server.name)) return msg('Ungültiger Zielname: {name}', { name: server.name });
      if (seenNames.has(server.name)) {
        return msg(
          'Der Zielname {name} steht doppelt.',
          { name: server.name }
        );
      }
      seenNames.add(server.name);
    }
    if (!isValidBackendTarget(server.target)) {
      return msg('Ungültiges Ziel: {target}. Erwartet wird host:port.', { target: server.target });
    }
    if (server.weight !== null && !isValidWeight(server.weight)) {
      return msg(
        'Ungültige Gewichtung für {target}: {weight}. HAProxy nimmt eine ganze Zahl von {min} bis {max}.',
        { target: server.target, weight: server.weight, min: WEIGHT_MIN, max: WEIGHT_MAX }
      );
    }
  }

  const seenSources = new Set<string>();
  for (const source of input.allowedSources) {
    if (!isValidSourceAddress(source)) {
      return msg('Ungültige Absenderadresse: {source}. Erwartet wird eine IP oder ein CIDR-Block.', { source });
    }
    if (seenSources.has(source)) return msg('Die Adresse {address} steht doppelt in der Liste.', { address: source });
    seenSources.add(source);
  }
  const over = wordsOverLimit(sourceRuleFor(input.allowedSources, Boolean(input.portal)));
  if (over > 0) {
    return msg('Zu viele Absenderadressen: {count}. In eine Zeile von HAProxy passen {max}. Fassen Sie sie zu Netzen zusammen.', {
      count: input.allowedSources.length,
      max: input.allowedSources.length - over,
    });
  }

  return validateReserve(input.servers, input.check) ?? validateCountries(countriesOf(input)) ?? validatePortalAccess(input.portal);
}

/* ── Lesen ── */

/** Wo ein `listen`-Abschnitt aufhört: beim nächsten Abschnitt oder bei einer
 *  Marke, die zu einem anderen Eintrag gehört. Dieselben Fälle wie beim
 *  Herausnehmen eines Dienstes — ohne die beiden Marker-Formen risse das
 *  Löschen die Stelle mit heraus, an der der nächste Eintrag eingefügt wird. */
function endsSection(line: string): boolean {
  return (
    SECTION_KEYWORDS.test(line) ||
    /^#\s*AUTO:/.test(line) ||
    /^#\s*(BEGIN|END)\s+AUTO/.test(line) ||
    /^#\s*=+/.test(line)
  );
}

/**
 * Alle Ports, die in dieser Konfiguration schon gebunden sind, mit dem
 * Abschnitt, der sie bindet.
 *
 * Gelesen wird jede `bind`-Zeile, auch die, die dieses Modul selbst nicht
 * schreiben würde: `bind *:80`, `bind 10.0.0.1:8404 ssl crt …`, mehrere
 * Adressen durch Komma getrennt. Für den Konflikt zählt der Port und nicht die
 * Form der Zeile — wer hier nur die eigene Form erkennt, hält ausgerechnet das
 * bestehende Frontend für frei.
 */
export function parseBindPorts(text: string): { port: number; section: string }[] {
  const found: { port: number; section: string }[] = [];
  let section = '(global)';

  for (const raw of text.split('\n')) {
    const line = clean(raw);
    const head = /^(frontend|backend|listen)\s+(\S+)/.exec(line);
    if (head) {
      section = `${head[1]} ${head[2]}`;
      continue;
    }
    if (SECTION_KEYWORDS.test(line)) {
      section = line.split(/\s+/)[0];
      continue;
    }
    const bind = /^bind\s+(\S+)/.exec(line);
    if (!bind) continue;

    for (const address of bind[1].split(',')) {
      // Der Port steht hinter dem LETZTEN Doppelpunkt: `:::443` und
      // `[2001:db8::1]:443` haben davor beliebig viele.
      const cut = address.lastIndexOf(':');
      if (cut === -1) continue;
      const port = Number(address.slice(cut + 1));
      if (Number.isInteger(port) && port > 0) found.push({ port, section });
    }
  }
  return found;
}

/**
 * Die Ports, auf denen die Maschine gerade lauscht — aus `ss -Hltn`.
 *
 * `null` heißt **unbekannt** und nicht „keiner": eine leere Ausgabe kommt
 * daher, dass `ss` fehlt oder nichts liefert, denn es lauscht immer mindestens
 * Strix selbst. Ein leeres Ergebnis als „alle Ports frei" zu lesen wäre eine
 * beruhigende Zahl ohne Deckung: die Prüfung ginge dann still durch und der
 * Reload scheiterte.
 *
 * Die vierte Spalte ist die lokale Adresse, der Port steht hinter ihrem letzten
 * Doppelpunkt (`0.0.0.0:22`, `[::]:443`, `*:80`).
 */
export function parseListeningPorts(output: string): number[] | null {
  const ports = new Set<number>();
  for (const raw of output.split('\n')) {
    const cells = clean(raw).split(/\s+/).filter(Boolean);
    if (cells.length < 4) continue;
    const address = cells[3];
    const cut = address.lastIndexOf(':');
    if (cut === -1) continue;
    const port = Number(address.slice(cut + 1));
    if (Number.isInteger(port) && port > 0) ports.add(port);
  }
  return ports.size === 0 ? null : [...ports].sort((a, b) => a - b);
}

/**
 * Ob dieser Port schon vergeben ist. Gibt den Abschnitt zurück, der ihn hält,
 * oder `null`.
 *
 * `exclude` ist der eigene Abschnitt beim Ändern: ohne ihn meldete jede
 * Änderung, die den Port behält, einen Konflikt mit sich selbst.
 */
export function bindConflict(text: string, port: number, exclude?: string): string | null {
  const own = exclude ? `listen ${exclude}` : null;
  const hit = parseBindPorts(text).find((b) => b.port === port && b.section !== own);
  return hit ? hit.section : null;
}

/**
 * Die TCP-Weiterleitungen einer Konfiguration.
 *
 * Ausgegangen wird von `listen`, und zwar von JEDEM — auch von einem in
 * `mode http`. Der ist keine TCP-Weiterleitung und wird deshalb nur lesbar
 * angezeigt; ganz wegzulassen wäre ein blinder Fleck, und der fällt erst auf,
 * wenn jemand denselben Port ein zweites Mal vergibt.
 */
export function parseStreams(text: string): HaproxyStream[] {
  const lines = text.split('\n');
  const scopeOf = scopeResolver(lines, 'backends');

  const autoIds = new Set<string>();
  const streams: HaproxyStream[] = [];

  let current: {
    id: string;
    index: number;
    /** Ein `backend` und kein `listen`: zählt nur, wenn es eine durchgereichte Verbindung ist. */
    backend: boolean;
    sni: string[];
    sendProxy: (SendProxy | null)[];
    name: string;
    binds: number[];
    /** Wie viele `bind`-Zeilen dastanden, auch die unlesbaren. Aus `binds`
     *  allein ließe sich „keine" nicht von „eine, aber mit Parametern"
     *  unterscheiden. */
    bindLines: number;
    mode: string | null;
    log: boolean;
    balance: StreamBalance | null;
    servers: HaproxyBackendServer[];
    /** Die Zeilen, die sagen, wer den Port erreicht: Absage, Nachschlagen und wessen Adressen zählen. */
    access: string[];
    /** Die Zeilen der Länderregel (`countries.ts`). */
    countryLines: string[];
    extras: string[];
  } | null = null;

  const finish = () => {
    if (!current) return;
    const c = current;
    current = null;
    if (c.backend && c.sni.length === 0) return;

    const extras = [...c.extras];
    const domains = c.backend ? readPassthroughAcl(c.id, c.sni) : [];
    if (domains === null || (c.backend && !c.id.startsWith(PASSTHROUGH_PREFIX))) extras.push(...c.sni);
    // Genau eine lesbare `bind`-Zeile. Zwei Ports in einem Abschnitt sind
    // gültige Konfiguration und trotzdem nichts, was dieses Formular
    // zurückschriebe — es hat ein Feld.
    const port = c.backend ? TLS_PORT : c.bindLines === 1 && c.binds.length === 1 ? c.binds[0] : null;
    if (port === null && c.bindLines > 0) extras.push(`bind (${c.bindLines}×, nicht abbildbar)`);
    if (c.bindLines === 0 && !c.backend) extras.push(msgid('ohne bind-Zeile'));
    if (c.mode !== 'tcp') extras.push(c.mode === null ? msgid('ohne mode-Zeile') : `mode ${c.mode}`);
    if (!c.log && !c.backend) extras.push(msgid('ohne option tcplog'));

    const portal = readPortalAcl(c.id, c.access.filter((line) => line.startsWith(`acl ${portalAclFor(c.id)} `)));
    const rules = c.access.filter((line) => line.startsWith('tcp-request'));
    const allowedSources = SOURCE_RULE.exec(rules.at(-1) ?? '')?.[1].split(/\s+/) ?? [];
    // Leerzeichen in der Klammer schreibt mancher von Hand anders, am Sinn ändert das nichts.
    const plain = (lines: string[]) => lines.join('\n').replace(/[^\S\n]+/g, ' ');
    if (plain(accessLines(c.id, allowedSources, portal, c.backend)) !== plain(c.access)) {
      if (rules.length > 1 && !portal) extras.push(msgid('mehrere tcp-request-connection-Regeln'));
      else extras.push(...c.access);
    }

    // `check` gilt für alle oder für keinen: gemischt geschrieben käme beim
    // Speichern für die Hälfte etwas anderes heraus, als dasteht.
    const check = c.servers.length > 0 && c.servers.every((s) => s.check);
    if (c.servers.some((s) => s.check !== check)) {
      extras.push(msgid('server-Zeilen mit unterschiedlichem check'));
    }
    const sendProxy = c.sendProxy[0] ?? null;
    if (c.sendProxy.some((version) => version !== sendProxy)) extras.push(msgid('server-Zeilen mit unterschiedlichem PROXY-Protokoll'));

    // Verglichen wird in der Form eines `listen`. Was dort nicht hingehört, darf auch hier nicht passen.
    const swapped = (line: string) => line.replace(/^tcp-request (content|connection) /, (_, when) => `tcp-request ${when === 'content' ? 'connection' : 'content'} `);
    if (!readCountryLines(c.backend ? c.countryLines.map(swapped) : c.countryLines, 'tcp')) extras.push(...c.countryLines);
    if (validateReserve(c.servers, check)) {
      extras.push(...c.servers.filter((s) => s.backup).map((s) => `server ${s.name} ${s.target} backup`));
    }

    const scope = scopeOf(c.index);
    const removable = scope !== null;

    streams.push({
      id: c.id,
      scope,
      name: c.name,
      port,
      domains: domains ?? [],
      servers: c.servers,
      sendProxy,
      balance: c.balance,
      check,
      allowedSources,
      portal,
      ...guessCountries(c.countryLines),
      auto: autoIds.has(c.id),
      extras,
      removable,
      // Wie bei einem Dienst: Bearbeiten heißt entfernen und aus der
      // Eingabemaske neu schreiben, und das setzt voraus, dass sich der ganze
      // Abschnitt daraus reproduzieren lässt.
      editable: removable && extras.length === 0 && port !== null && c.servers.length > 0,
    });
  };

  lines.forEach((raw, index) => {
    const line = clean(raw);

    const auto = /^#\s*AUTO:\s*(\S+)$/.exec(line);
    if (auto) {
      finish();
      autoIds.add(auto[1]);
      return;
    }

    const listen = /^(listen|backend)\s+(\S+)\s*$/.exec(line);
    if (listen) {
      finish();
      current = {
        id: listen[2],
        index,
        backend: listen[1] === 'backend',
        sni: [],
        sendProxy: [],
        name: '',
        binds: [],
        bindLines: 0,
        mode: null,
        log: false,
        balance: null,
        servers: [],
        access: [],
        countryLines: [],
        extras: [],
      };
      return;
    }

    if (!current) return;
    if (endsSection(line)) {
      finish();
      return;
    }
    if (line === '' || line.startsWith('#')) return;

    const bind = BIND_LINE.exec(line);
    if (bind) {
      current.bindLines++;
      current.binds.push(Number(bind[1]));
      return;
    }
    if (/^bind\s/.test(line)) {
      current.bindLines++;
      return;
    }

    const name = unquoted(NAME_LINE.exec(line)?.[1] ?? '"');
    if (name && current.name === '' && isStreamName(name)) {
      current.name = name;
      return;
    }

    const mode = /^mode\s+(\S+)$/.exec(line);
    if (mode) {
      // Eine zweite mode-Zeile gewinnt bei HAProxy; hier zählt sie als
      // Abweichung, denn das Formular schreibt eine.
      if (current.mode !== null) current.extras.push(line);
      current.mode = mode[1];
      return;
    }

    if (line === LOG_LINE) {
      if (current.log) current.extras.push(line);
      current.log = true;
      return;
    }

    const balance = BALANCE_RULE.exec(line);
    if (balance) {
      if (current.balance === null && STREAM_BALANCE.includes(balance[1] as StreamBalance)) {
        current.balance = balance[1] as StreamBalance;
      } else {
        current.extras.push(line);
      }
      return;
    }

    if (line.startsWith(`acl ${passthroughAclFor(current.id)} `)) {
      current.sni.push(line);
      return;
    }

    if (isCountryLine(line)) {
      current.countryLines.push(line);
      return;
    }

    if (/^tcp-request\s+(connection|content)\s/.test(line) || line.startsWith(`acl ${portalAclFor(current.id)} `)) {
      current.access.push(line);
      return;
    }

    const server = /^server\s+(\S+)\s+(\S+)(\s.*)?$/.exec(line);
    if (server) {
      // Dieselbe Zeilenform wie in einem Backend, also derselbe Leser. Ein
      // eigener hier wäre der, der die Gewichtung vergisst.
      const { check, weight, cookie, tls, sendProxy, backup, leftover } = readServerParams(server[3] ?? '');
      current.servers.push({ name: server[1], target: server[2], check, weight, tls, ...(backup ? { backup } : {}) });
      current.sendProxy.push(sendProxy);
      // Eine Cookie-Marke gibt es in `mode tcp` nicht: sie setzt HTTP voraus.
      // Steht sie da, hat sie jemand von Hand hingeschrieben. Dasselbe für
      // `ssl`: eine Weiterleitung reicht durch, was kommt, und entschlüsselt
      // nichts (docs/reverse-proxy.md, „Ziele, die HTTPS sprechen").
      if (leftover.length > 0 || cookie !== null || tls !== 'off') current.extras.push(line);
      return;
    }

    current.extras.push(line);
  });

  finish();
  return streams;
}

/* ── Schreiben ── */

/**
 * Der ganze Abschnitt, mit seinem `# AUTO:`-Kommentar darüber.
 *
 * `listen` und nicht `frontend` plus `backend`: es gibt nichts zu entscheiden
 * zwischen den beiden Hälften — ein Port, ein Satz Ziele. Zwei Abschnitte wären
 * zwei Namen, zwei Stellen beim Löschen und eine `use_backend`-Zeile dazwischen,
 * die nichts unterscheidet.
 */
export function renderStreamBlock(input: CreateStreamInput): string[] {
  const passed = Boolean(input.domains?.length);
  const lines = ['', `# AUTO: ${input.id}`, `${passed ? 'backend' : 'listen'} ${input.id}`, `    ${MODE_LINE}`];
  // Ein Backend führt kein Protokoll, das tut das Frontend davor.
  if (!passed) lines.push(`    ${LOG_LINE}`);

  if (input.name) lines.push(`    description ${quoted(input.name)}`);
  if (passed) lines.push(...passthroughAclLines(input.id, input.domains!).map((line) => `    ${line}`));
  else lines.push(`    bind :${input.port}`);

  // Vor allem anderen: wer die Datei liest, soll sehen, dass der Port nicht
  // offen ist, bevor er sieht, wohin er zeigt.
  lines.push(...countryLines(countriesOf(input), 'tcp').map((line) => `    ${passed ? inBackend(line) : line}`));
  lines.push(...accessLines(input.id, input.allowedSources, input.portal, passed).map((line) => `    ${line}`));
  if (input.balance) lines.push(`    balance ${input.balance}`);

  lines.push('');
  const names = serverNames(input.servers);
  input.servers.forEach((server, position) => {
    const name = names[position];
    lines.push(
      `    server ${name} ${server.target}${serverParams({
        check: input.check,
        weight: server.weight,
        cookie: null,
        tls: 'off',
        checkSni: null,
        sendProxy: input.sendProxy,
        backup: server.backup,
      })}`
    );
  });

  return lines;
}

/**
 * Eine TCP-Weiterleitung einsetzen.
 *
 * Prüft vorher, was HAProxy erst beim Laden oder — beim Port — erst beim Reload
 * bemerken würde. Der Portkonflikt ist der teure Fall: `haproxy -c` bindet
 * keine Sockets und sieht daran nichts Falsches.
 */
export function addStream(text: string, input: CreateStreamInput): string {
  return insertStream(text, input, null);
}

/** Eine Domain gehört entweder einem Ziel, dessen Verbindungen HAProxy öffnet, oder einem, das sie durchreicht. */
function assertDomainsFree(text: string, domains: string[]): void {
  const passed = passthroughConflict(passthroughEntries(text), domains);
  if (passed) throw new HaproxyConfigError(DOMAIN_PASSED(passed));
  const served = findDomainConflict(parseHaproxyConfig(text), domains);
  if (served) {
    throw new HaproxyConfigError(msg('Die Domain {domain} wird bereits von "{id}" bedient.', { domain: served.domain, id: served.service.id }));
  }
}

/** `kept`: der Name, den der Abschnitt vor der Änderung schon trug. */
function insertStream(text: string, input: CreateStreamInput, kept: string | null): string {
  const invalid = validateStreamInput(input);
  if (invalid) throw new HaproxyConfigError(invalid);
  if (isReservedSection(input.id) && input.id !== kept) {
    throw new HaproxyConfigError(
      msg('Den Namen „{name}“ benutzt Strix selbst. Bitte einen anderen wählen.', { name: input.id })
    );
  }

  const lines = text.split('\n');

  const taken = sectionNamed(lines, input.id);
  if (taken) {
    throw new HaproxyConfigError(
      msg('Der Name "{name}" ist in der Konfiguration bereits vergeben ({line}).', {
        name: input.id,
        line: clean(taken),
      })
    );
  }

  if (input.domains?.length) assertDomainsFree(text, input.domains);
  const conflict = input.domains?.length ? null : bindConflict(text, input.port);
  if (conflict) {
    throw new HaproxyConfigError(
      msg(
        'Port {port} ist schon durch „{section}“ belegt.',
        { port: input.port, section: conflict }
      )
    );
  }

  const scope = findBackendScope(lines, input.scope);
  if (!scope) {
    throw new HaproxyConfigError(
      msg(
        'In der Konfiguration gibt es keinen Marker "# END AUTO {scope} BACKENDS". Ohne ihn ist nicht bestimmbar, wo der Abschnitt hingehört.',
        { scope: input.scope.toUpperCase() }
      )
    );
  }

  return insertBeforeScopeMarker(lines, scope, 'backends', renderStreamBlock(input)).join('\n');
}

/**
 * Der Abschnitt, der diesen Namen schon trägt, oder `undefined`.
 *
 * Ein Name gilt in HAProxy über `frontend`, `backend` und `listen` hinweg.
 * Nur gegen `listen` zu prüfen ließe einen Abschnitt entstehen, der so heißt
 * wie ein bestehendes Backend, und die Datei wird als Ganzes abgelehnt.
 */
function sectionNamed(lines: string[], id: string): string | undefined {
  return lines.find((line) =>
    new RegExp(`^\\s*(frontend|backend|listen)\\s+${escapeRegExp(id)}\\s*$`).test(clean(line))
  );
}

/**
 * Die Kennung für eine neue Weiterleitung, frei in DIESER Konfiguration: `tcp_5432`, und ist sie
 * vergeben, mit Zähler. Der Port ist, was sie eindeutig macht: zwei auf demselben lehnt `addStream`
 * ab. Eine durchgereichte Verbindung heißt nach ihrer ersten Domain. `reserved` wie bei `assignServiceId`: vergeben, aber noch nicht geschrieben.
 */
export function assignStreamId(
  text: string,
  port: number,
  reserved: Iterable<string> = [],
  domains: readonly string[] = []
): string {
  const lines = text.split('\n');
  const held = new Set(reserved);
  return firstFreeId(
    domains.length > 0 ? `${PASSTHROUGH_PREFIX}${serviceIdFor(domains[0])}` : `tcp_${port}`,
    (id) => held.has(id) || sectionNamed(lines, id) !== undefined
  );
}

/** Der Name der Gruppe, wie er im Marker steht — die Schreibweise aus dem
 *  Formular muss ihn nicht auf das Zeichen treffen. */
function findBackendScope(lines: string[], scope: string): string | null {
  const marker = scopeMarkers(lines).find(
    (m) => m.edge === 'end' && m.kind === 'backends' && m.name.toUpperCase() === scope.toUpperCase()
  );
  return marker ? marker.name : null;
}

/**
 * Eine TCP-Weiterleitung herausnehmen: der Kommentar und der ganze Abschnitt.
 *
 * Wie bei einem Dienst geht die Leerzeile davor mit — eingefügt wird immer mit
 * einer, und bliebe sie stehen, wüchse die Datei bei jedem Anlegen und Löschen
 * um eine weitere leere Zeile.
 */
export function removeStream(text: string, id: string): string {
  const out: string[] = [];
  let skipping = false;
  let touched = false;
  let lastWasSkipped = false;
  // Ein Backend nur, wenn es keins eines anderen Ziels ist.
  const passed = passthroughEntries(text).some((entry) => entry.id === id);

  const skip = () => {
    if (!lastWasSkipped && out.length > 0 && clean(out[out.length - 1]) === '') out.pop();
    lastWasSkipped = true;
    touched = true;
  };

  for (const raw of text.split('\n')) {
    const line = clean(raw);

    if (skipping) {
      if (!endsSection(line)) {
        skip();
        continue;
      }
      skipping = false;
    }

    if (line === `# AUTO: ${id}`) {
      skip();
      continue;
    }

    if (new RegExp(`^${passed ? 'backend' : 'listen'}\\s+${escapeRegExp(id)}\\s*$`).test(line)) {
      skip();
      skipping = true;
      continue;
    }

    out.push(raw);
    lastWasSkipped = false;
  }

  if (!touched) {
    throw new HaproxyConfigError(msg('Die TCP-Weiterleitung "{id}" steht nicht in der Konfiguration.', { id }));
  }
  return out.join('\n');
}

/**
 * Ersetzen: entfernen und neu einsetzen, in EINEM Text.
 *
 * Entfernen zuerst, aus demselben Grund wie bei `replaceService`: erst danach
 * sind Name und Port wieder frei, und `addStream` kann seine Prüfungen
 * unverändert durchlaufen. Ein Vorgang und nicht zwei, damit zwischen den
 * beiden kein Reload liegt, in dem der Port nicht bedient wird.
 */
export function replaceStream(text: string, oldId: string, input: CreateStreamInput): string {
  const before = parseStreams(text).find((stream) => stream.id === oldId);
  const portal = input.portal === undefined ? before?.portal : input.portal;
  if (before && before.domains.length > 0 !== Boolean(input.domains?.length)) {
    throw new HaproxyConfigError(
      msg('Aus einer Weiterleitung mit eigenem Port wird keine durchgereichte Domain und umgekehrt. Legen Sie sie neu an.')
    );
  }
  return insertStream(removeStream(text, oldId), { ...input, portal }, oldId);
}

/**
 * Einen gelesenen Abschnitt zurück in die Form bringen, aus der er entstanden
 * ist. Nur für `editable`-Einträge sinnvoll; bei allen anderen wäre das
 * Ergebnis eine Behauptung darüber, was in der Datei steht.
 */
export function toStreamInput(stream: HaproxyStream): CreateStreamInput {
  if (!stream.editable || !stream.scope || stream.port === null) {
    throw new HaproxyConfigError(
      msg(
        '„{id}“ wurde von Hand geändert und lässt sich hier nicht bearbeiten.',
        { id: stream.id }
      )
    );
  }
  return {
    scope: stream.scope,
    id: stream.id,
    name: stream.name,
    port: stream.port,
    ...(stream.domains.length > 0 ? { domains: [...stream.domains] } : {}),
    ...(stream.sendProxy ? { sendProxy: stream.sendProxy } : {}),
    servers: stream.servers.map((s) => ({ name: s.name, target: s.target, weight: s.weight, ...(s.backup ? { backup: true } : {}) })),
    balance: stream.balance,
    check: stream.check,
    allowedSources: [...stream.allowedSources],
    ...(stream.portal ? { portal: structuredClone(stream.portal) } : {}),
    ...(stream.blockedCountries.length > 0 ? { blockedCountries: [...stream.blockedCountries] } : {}),
    ...(stream.allowedCountries.length > 0 ? { allowedCountries: [...stream.allowedCountries] } : {}),
  };
}

/**
 * Einen Request-Rumpf in eine Eingabe umformen — normalisiert, aber nicht
 * geprüft. Wie `readServiceInput`: das Prüfen bleibt an einer Stelle.
 */
export function readStreamInput(body: unknown): CreateStreamInput {
  const raw = (body ?? {}) as Record<string, unknown>;

  const rawBalance = String(raw.balance ?? '').trim();
  const portal = readPortalInput(raw);
  // Genaue zuerst, so stehen und lesen sie sich in der Datei.
  const domains = Array.isArray(raw.domains) ? raw.domains.map((entry) => String(entry).trim().toLowerCase()).filter(Boolean) : [];
  const { blockedCountries, allowedCountries } = readCountries(raw);

  return {
    scope: String(raw.scope ?? '').trim(),
    id: String(raw.id ?? '').trim().toLowerCase(),
    name: String(raw.name ?? '').trim(),
    // `Number` und nicht `parseInt`: „8080abc" soll als ungültig durchfallen
    // und nicht als 8080 durchgehen. NaN scheitert an `Number.isInteger`.
    port: Number(String(raw.port ?? (domains.length > 0 ? TLS_PORT : '')).trim()),
    ...(domains.length > 0 ? { domains: [...domains.filter((name) => !isWildcardDomain(name)), ...domains.filter(isWildcardDomain)] } : {}),
    ...(raw.sendProxy ? { sendProxy: readSendProxyInput(raw.sendProxy) } : {}),
    servers: Array.isArray(raw.servers)
      ? raw.servers.map((entry) => {
          const s = (entry ?? {}) as Record<string, unknown>;
          return {
            name: String(s.name ?? '').trim(),
            target: String(s.target ?? '').trim(),
            weight: readWeight(s.weight),
            ...(s.backup === true ? { backup: true } : {}),
          };
        })
      : [],
    // Ein unbekannter Wert wird durchgereicht und abgelehnt, nicht gebogen.
    balance: rawBalance === '' ? null : (rawBalance as StreamBalance),
    check: raw.check === true,
    allowedSources: Array.isArray(raw.allowedSources)
      ? raw.allowedSources.map((entry) => String(entry).trim()).filter(Boolean)
      : [],
    ...(portal !== undefined ? { portal } : {}),
    ...(blockedCountries.length > 0 ? { blockedCountries } : {}),
    ...(allowedCountries.length > 0 ? { allowedCountries } : {}),
  };
}
