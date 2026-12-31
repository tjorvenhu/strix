/**
 * Schutzregeln, die HAProxy allein durchsetzt: Angriffsmuster, auffälliges Verhalten,
 * öffentliche Sperrlisten und die Bot-Prüfung. Kein weiterer Container, kein Lua. Nach außen geht
 * nur Strix, um eine eingeschaltete Sperrliste zu holen (`blocklist-fetch.ts`).
 *
 * Alles steht als EIN Block unter `# Schutzregeln` im HTTPS-Frontend, hinter dem
 * Zugriffsschutz, dazu bis zu drei Backends, die nur eine `stick-table` tragen: `strix_bans`
 * zählt die Treffer der Angriffsmuster, `strix_watch` gescheiterte Anmeldungen und Seiten,
 * die es nicht gibt, und in `strix_caught` steht, wer dabei zu weit ging. Gelesen wird wie
 * überall aus der Datei: der Block zählt nur, wenn er neu geschrieben Zeile für Zeile so
 * dasteht (`parseShield`).
 *
 * ── Pause ──
 *
 * Alles hier kann auch jemanden treffen, der nichts Böses will, und gilt deshalb als
 * experimentell. Mit einem Schalter unter „Allgemein“ ist es ganz aus (`experimental.ts`):
 * dann bleibt vom Block höchstens die eine Zeile, die Ziele mit Bot-Prüfung durchlässt.
 *
 * ── Wie die Bot-Prüfung ohne Zustand auskommt ──
 *
 * HAProxy rechnet für jede Anfrage eine Aufgabe aus Netz des Besuchers, Zeitfenster
 * (vier Stunden) und einem Schlüssel, der nur in `haproxy.cfg` steht:
 *
 *     aufgabe = HMAC-SHA256(schlüssel, netz | fenster)
 *
 * Der Browser sucht eine Zahl, für die SHA-256(aufgabe.zahl) mit einigen Nullen
 * beginnt, und legt `fenster.zahl` in ein Cookie. HAProxy rechnet beides nach. Das
 * Cookie gilt damit nur für dieses Netz und höchstens zwei Fenster lang, und nach
 * einem Neuladen muss niemand die Aufgabe noch einmal lösen: gespeichert ist nichts.
 *
 * Was sie leistet: Programme ohne JavaScript kommen nicht durch, und jedes andere
 * zahlt Rechenzeit. Was nicht: einen Angreifer aufhalten, der einen echten Browser
 * fernsteuert.
 *
 * Rein und ohne Umgebung: Formular, Route und Lauf teilen sich die Datei.
 */

import { msg, type Message } from '../i18n/translate';
import { blockRange, clean, SECTION_KEYWORDS } from './blocks';
import { BROKEN, TRICKS } from './lock-exceptions';
import { isValidSourceAddress } from './source-address';

export const SHIELD_MARKER = '# Schutzregeln';
const BANS_MARKER = '# Schutzregeln: gesperrte Adressen';
const WATCH_MARKER = '# Schutzregeln: auffälliges Verhalten';
const CAUGHT_MARKER = '# Schutzregeln: gesperrt nach auffälligem Verhalten';
export const BANS_BACKEND = 'strix_bans';
export const WATCH_BACKEND = 'strix_watch';
export const CAUGHT_BACKEND = 'strix_caught';
export const SHIELD_DIR = '/etc/haproxy/strix-shield';
export const SHIELD_FILES = {
  paths: `${SHIELD_DIR}/paths.lst`,
  queries: `${SHIELD_DIR}/queries.lst`,
  agents: `${SHIELD_DIR}/agents.lst`,
  challenge: `${SHIELD_DIR}/challenge.html`,
} as const;
export const BOT_COOKIE = 'strix_bot';

/** Länge eines Zeitfensters. Gelöst gilt eine Aufgabe in ihrem und im nächsten Fenster. */
export const BOT_SLOT_SECONDS = 4 * 60 * 60;

const PROBE_MODES = ['off', 'log', 'block'] as const;
export type ProbeMode = (typeof PROBE_MODES)[number];

/** `targets`: nur Ziele mit eigenem Schalter. `surge`: dazu alle, solange viel los ist. `always`: alle. */
const BOT_MODES = ['targets', 'surge', 'always'] as const;
export type BotMode = (typeof BOT_MODES)[number];

/** Führende Nullen (hexadezimal): im Mittel 4096, 65 536 und 1 048 576 Versuche. */
export const BOT_DIFFICULTY = { easy: '000', normal: '0000', hard: '00000' } as const;
export type BotDifficulty = keyof typeof BOT_DIFFICULTY;

const BAN_DURATIONS = ['10m', '1h', '24h'] as const;
export type BanDuration = (typeof BAN_DURATIONS)[number];

/** Öffentliche Sperrlisten, die Strix täglich holt (`blocklists.ts`). */
export const BLOCKLIST_IDS = ['spamhaus', 'attackers', 'tor', 'vpn', 'hosting'] as const;
export type BlocklistId = (typeof BLOCKLIST_IDS)[number];

/** Sagt nur, woher jemand kommt, nicht, dass er etwas will: hier geht auch die Bot-Prüfung statt der Sperre. */
export const ORIGIN_LISTS = ['tor', 'vpn', 'hosting'] as const satisfies readonly BlocklistId[];
export type OriginList = (typeof ORIGIN_LISTS)[number];
/** Darauf stehen auch Suchmaschinen, iCloud Privat-Relay und eigene Server (`KNOWN_FILE`). */
const BROAD_LISTS: readonly BlocklistId[] = ['vpn', 'hosting'];

/** Eine Datei mit Netzen in `SHIELD_DIR`. `known`: wer trotz `vpn`, `hosting` und Prüfung immer durchkommt. */
export type ListFileId = BlocklistId | 'known';

export function blocklistFile(id: ListFileId): string {
  return `${SHIELD_DIR}/list-${id}.lst`;
}

/** Welche Dateien die Regeln brauchen. */
export function shieldListFiles({ lists, checks }: Pick<ShieldSettings, 'lists' | 'checks'>): ListFileId[] {
  const broad = checks.length > 0 || lists.some((id) => BROAD_LISTS.includes(id));
  return [...lists, ...checks, ...(broad ? (['known'] as const) : [])];
}

/** Wer sich so verhält, ist für `duration` gesperrt. `null`: danach wird nicht gesehen. */
export interface GuardSettings {
  /** Gescheiterte Anmeldungen (401 oder 403) in zehn Minuten. */
  logins: number | null;
  /** Seiten, die es nicht gibt (404), in einer Minute. */
  scans: number | null;
  duration: BanDuration;
}

export interface ShieldSettings {
  probes: ProbeMode;
  /** Nach so vielen Treffern ist die Adresse gesperrt. Nur mit `probes: 'block'`. */
  ban: { hits: number; duration: BanDuration } | null;
  guard: GuardSettings | null;
  /** Wer darauf steht, bekommt 403. */
  lists: BlocklistId[];
  /** Wer darauf steht, löst erst die Aufgabe der Bot-Prüfung. */
  checks: OriginList[];
  bot: BotMode;
  /** Anfragen je Sekunde über alle Ziele, ab denen `surge` jeden prüft. */
  surgeRate: number;
  difficulty: BotDifficulty;
  /** Pfade, für die keine dieser Regeln gilt (Webhooks, Schnittstellen). */
  freePaths: string[];
  /** Adressen und Netze, für die keine dieser Regeln gilt. */
  freeIps: string[];
}

/** Was in der Datei steht, dazu, was Strix selbst beisteuert. */
export interface ShieldState extends ShieldSettings {
  /** Base64. `null`: es wird nirgends geprüft, also steht keiner da. */
  botKey: string | null;
  /** Die Adresse der Oberfläche. Ihre API und der MCP-Server lösen keine Aufgaben, und
   *  Anmeldungen dort begrenzt Strix selbst. */
  freeHost: string | null;
  /** Experimentelles ist ausgeschaltet: nichts davon wirkt. */
  paused?: boolean;
  /** Die Bot-Prüfung ist ausgeschaltet: Ziele mit `BOT_LINE` lassen jeden durch, die übrigen Regeln gelten. */
  botOff?: boolean;
}

export const DEFAULT_SHIELD: ShieldSettings = {
  probes: 'off',
  ban: null,
  guard: null,
  lists: [],
  checks: [],
  bot: 'targets',
  surgeRate: 200,
  difficulty: 'normal',
  freePaths: [],
  freeIps: [],
};

/** Der Vorschlag beim Einschalten der Sperre. Ein Tippfehler in der Adresse sperrt noch niemanden. */
export const BAN_DEFAULT = { hits: 5, duration: '1h' } as const;
export const BAN_HITS = { min: 2, max: 100 } as const;
/** Zehn falsche Passwörter in zehn Minuten tippt niemand aus Versehen, hundert fehlende Bilder in einer Minute schon. */
export const GUARD_DEFAULT: GuardSettings = { logins: 10, scans: 100, duration: '1h' };
export const GUARD_LOGINS = { min: 3, max: 1000 } as const;
export const GUARD_SCANS = { min: 10, max: 10_000 } as const;
export const SURGE_RATE = { min: 10, max: 100_000 } as const;
const FREE_PATHS_MAX = 30;
/** Eine Zeile in HAProxy fasst 64 Wörter. */
const FREE_IPS_MAX = 50;

/** Die Zeile im Backend eines Ziels, das jeden Besucher prüft. Das Ergebnis rechnet das Frontend aus. */
export const BOT_LINE =
  `http-request return status 403 content-type "text/html; charset=utf-8" hdr cache-control no-store lf-file ${SHIELD_FILES.challenge} unless { var(txn.strix_bot_ok) -m bool }`;

/** Die Zeile im Backend eines Ziels, dessen Antworten nicht als auffällig zählen. */
export const CALM_LINE = 'http-request set-var(txn.strix_calm) bool(true)';

/** Was in der Pause übrig bleibt, solange ein Ziel `BOT_LINE` trägt: jeder kommt durch. */
const PAUSED_LINE = 'http-request set-var(txn.strix_bot_ok) bool(true)';

/** Ob irgendein Ziel seine Besucher selbst prüft. */
export function usesBotLine(text: string): boolean {
  return text.split('\n').some((line) => clean(line) === BOT_LINE);
}

/** Ob HAProxy für irgendjemanden Aufgaben rechnet. `targets`: ein Ziel verlangt es selbst. */
export function needsBot(state: Pick<ShieldSettings, 'bot' | 'checks'>, targets: boolean): boolean {
  return state.bot !== 'targets' || state.checks.length > 0 || targets;
}

/** Eine Fassung des Blocks bis 0.13.1: freie Pfade galten ungeprüft. */
interface FormerShield {
  /** Die ACL der gemeinsamen Adressliste (bis 0.11), deren Adressen von allem ausgenommen waren. */
  admin: string | null;
}

/**
 * Die Zeilen des Blocks ohne Marker und Einrückung. Leer heißt: kein Block.
 *
 * `former` ergibt die Zeilen einer älteren Fassung, nur zum Wiedererkennen (`parseShield`).
 */
export function shieldLines(state: ShieldState, targets: boolean, former: FormerShield | null = null): string[] {
  const admin = former?.admin ?? null;
  if (state.paused) return targets ? [PAUSED_LINE] : [];
  const bot = !state.botOff && needsBot(state, targets);
  const open = state.botOff && targets ? [PAUSED_LINE] : [];
  const { guard, lists } = state;
  if (state.probes === 'off' && !guard && lists.length === 0 && !bot) return open;
  const unlessAdmin = admin ? ` !${admin}` : '';
  const out: string[] = [];

  // Die ACL steht immer da: eine Bedingung auf eine unbekannte lehnt HAProxy ab.
  // Der erste Pfad gehört der Prüfung von Let's Encrypt und ähnlichen Diensten.
  const free = ['/.well-known/', ...state.freePaths].join(' ');
  if (former) out.push(`acl strix_shield_free path_beg ${free}`);
  else {
    out.push(
      `acl strix_shield_path path_beg ${free}`,
      // HAProxy vergleicht den Pfad roh, die Anwendung dahinter löst ihn oft auf: ohne diese
      // Zeilen wäre mit `/.well-known/../login` jede Seite frei.
      `acl strix_shield_unclear path -m reg -i -- ${BROKEN}`,
      `acl strix_shield_unclear path,url_dec -m reg -i -- ${TRICKS}`,
      `acl strix_shield_unclear path,url_dec,url_dec -m reg -i -- ${TRICKS}`,
      'http-request set-var(txn.strix_free) bool(true) if strix_shield_path !strix_shield_unclear',
      'acl strix_shield_free var(txn.strix_free) -m bool'
    );
  }
  if (state.freeIps.length > 0) out.push(`acl strix_shield_free src ${state.freeIps.join(' ')}`);

  const hit = `if strix_probe !strix_shield_free${unlessAdmin}`;
  const ban = state.probes === 'block' ? state.ban : null;
  /** Erst die Gründe fürs Log, dann ein Vermerk für alle, dann die Absagen. */
  const reasons: string[] = [];
  const denials: string[] = [];

  const broad = lists.filter((id) => BROAD_LISTS.includes(id));
  const strict = lists.filter((id) => !BROAD_LISTS.includes(id));
  if (broad.length > 0 || state.checks.length > 0) {
    // Wer hier gemeint ist, ist nur verdächtig, weil er von einem Server kommt. Suchmaschinen, die
    // eigenen Server, die Oberfläche von Strix und der Abgleich zwischen Knoten tun das auch.
    out.push(
      `acl strix_known src -f ${blocklistFile('known')}`,
      'http-request set-var(txn.strix_home) bool(true) if strix_known',
      ...(state.freeHost
        ? [`http-request set-var(txn.strix_home) bool(true) if { req.hdr(host),host_only -i ${state.freeHost} }`]
        : []),
      'http-request set-var(txn.strix_home) bool(true) if { path_beg /api/sync/ } !strix_shield_unclear'
    );
  }
  if (broad.length > 0) {
    for (const id of broad) reasons.push(`acl strix_origin src -f ${blocklistFile(id)}`);
    const from = 'if strix_origin !strix_shield_free !{ var(txn.strix_home) -m bool }';
    reasons.push(`http-request set-var(txn.strix_why) str(netz) ${from}`);
    denials.push(`http-request deny deny_status 403 ${from}`);
  }
  if (strict.length > 0) {
    for (const id of strict) reasons.push(`acl strix_listed src -f ${blocklistFile(id)}`);
    const listed = `if strix_listed !strix_shield_free${unlessAdmin}`;
    reasons.push(`http-request set-var(txn.strix_why) str(liste) ${listed}`);
    denials.push(`http-request deny deny_status 403 ${listed}`);
  }
  if (state.probes !== 'off') {
    reasons.push(
      `acl strix_probe path,url_dec -m reg -i -f ${SHIELD_FILES.paths}`,
      `acl strix_probe query,url_dec -m reg -i -f ${SHIELD_FILES.queries}`,
      `acl strix_probe req.fhdr(user-agent) -m reg -i -f ${SHIELD_FILES.agents}`,
      `http-request set-var(txn.strix_why) str(muster) ${hit}`
    );
    if (ban) {
      reasons.push(
        `acl strix_banned src,table_gpc0(${BANS_BACKEND}) ge ${ban.hits}`,
        `http-request set-var(txn.strix_why) str(sperre) if strix_banned${unlessAdmin}`
      );
      denials.push(`http-request deny deny_status 403 if strix_banned${unlessAdmin}`);
    }
  }
  if (guard) {
    reasons.push(`acl strix_caught src,table_gpc0(${CAUGHT_BACKEND}) gt 0`);
    if (guard.logins !== null) reasons.push(`acl strix_over src,table_gpc0_rate(${WATCH_BACKEND}) ge ${guard.logins}`);
    if (guard.scans !== null) reasons.push(`acl strix_over src,table_gpc1_rate(${WATCH_BACKEND}) ge ${guard.scans}`);
    // Wer eben zu weit ging, kommt in die zweite Tabelle. Danach wird für ihn nichts mehr
    // gezählt, und die Sperre läuft ab diesem Augenblick.
    const fresh = `if strix_over !strix_caught${unlessAdmin}`;
    reasons.push(
      `http-request track-sc0 src table ${CAUGHT_BACKEND} ${fresh}`,
      `http-request sc-inc-gpc0(0) ${fresh}`,
      `http-request set-var(txn.strix_why) str(sperre) if strix_caught${unlessAdmin}`
    );
    denials.push(`http-request deny deny_status 403 if strix_caught${unlessAdmin}`);
  }
  if (reasons.length > 0) {
    // Den Grund nennt das Log in geschweiften Klammern, auch wo nur gemeldet wird. Ein
    // Feld für alle Gründe: jede eigene `capture`-Regel hinge der Zeile ein weiteres an.
    out.push(...reasons, 'http-request capture var(txn.strix_why) len 6', ...denials);
  }
  if (ban) {
    out.push(`http-request track-sc0 src table ${BANS_BACKEND} ${hit}`, `http-request sc-inc-gpc0(0) ${hit}`);
  }
  if (state.probes === 'block') out.push(`http-request deny deny_status 403 ${hit}`);

  if (guard) {
    // Erst hier, hinter jeder Absage: gezählt wird nur, wer durchkam. Als Anmeldung gilt, was
    // etwas abschickt oder ein Passwort mitträgt. Ein 401 auf ein gewöhnliches GET ist meist
    // eine App, die noch nicht angemeldet ist.
    out.push(
      `http-request track-sc0 src table ${WATCH_BACKEND} if !strix_shield_free${unlessAdmin}`,
      ...(state.freeHost ? [`${CALM_LINE} if { req.hdr(host),host_only -i ${state.freeHost} }`] : [])
    );
    if (guard.logins !== null) {
      out.push(
        'http-request set-var(txn.strix_login) bool(true) if METH_POST',
        'http-request set-var(txn.strix_login) bool(true) if { req.hdr(authorization) -m beg -i basic }',
        'http-response sc-inc-gpc0(0) if { var(txn.strix_login) -m bool } { status 401 403 } !{ var(txn.strix_calm) -m bool }'
      );
    }
    if (guard.scans !== null) {
      out.push('http-response sc-inc-gpc1(0) if { status 404 } !{ var(txn.strix_calm) -m bool }');
    }
  }

  if (bot) {
    const key = state.botKey ?? '';
    const task = (slot: string) => `var(txn.strix_bot_net),concat(|,txn.${slot}),hmac(sha256,${key}),hex,lower`;
    out.push(
      'http-request set-var(txn.strix_bot_ok) bool(true) if strix_shield_free',
      ...(admin ? [`http-request set-var(txn.strix_bot_ok) bool(true) if ${admin}`] : []),
      ...(state.freeHost
        ? [`http-request set-var(txn.strix_bot_ok) bool(true) if { req.hdr(host),host_only -i ${state.freeHost} }`]
        : []),
      // Der Abgleich zwischen Knoten, auf jedem Host: ein Folgeknoten hat seine eigene
      // Adresse, und dieselbe Datei gilt auf beiden.
      `http-request set-var(txn.strix_bot_ok) bool(true) if { path_beg /api/sync/ }${former ? '' : ' !strix_shield_unclear'}`,
      // IPv6 nach dem Netz: Geräte wechseln ihre Adresse darin von selbst.
      'http-request set-var(txn.strix_bot_net) src,ipmask(32,64)',
      `http-request set-var(txn.strix_bot_slot) date,div(${BOT_SLOT_SECONDS})`,
      `http-request set-var(txn.strix_bot_key) ${task('strix_bot_slot')}`,
      `http-request set-var(txn.strix_bot_seen) req.cook(${BOT_COOKIE}),field(1,.)`,
      `http-request set-var(txn.strix_bot_nonce) req.cook(${BOT_COOKIE}),field(2,.)`,
      'http-request set-var(txn.strix_bot_age) var(txn.strix_bot_slot),sub(txn.strix_bot_seen)',
      `http-request set-var(txn.strix_bot_proof) ${task('strix_bot_seen')},concat(.,txn.strix_bot_nonce),sha2(256),hex,lower`,
      `http-request set-var(txn.strix_bot_ok) bool(true) if { var(txn.strix_bot_age) -m int 0 1 } { var(txn.strix_bot_proof) -m beg ${BOT_DIFFICULTY[state.difficulty]} }`
    );
    if (state.checks.length > 0) {
      out.push(
        ...state.checks.map((id) => `acl strix_doubt src -f ${blocklistFile(id)}`),
        BOT_LINE.replace(' unless { var(txn.strix_bot_ok) -m bool }', ' if strix_doubt !{ var(txn.strix_home) -m bool } !{ var(txn.strix_bot_ok) -m bool }')
      );
    }
    if (state.bot !== 'targets') {
      const surge = state.bot === 'surge' ? ` { fe_req_rate gt ${state.surgeRate} }` : '';
      out.push(BOT_LINE.replace(' unless { var(txn.strix_bot_ok) -m bool }', ` if${surge} !{ var(txn.strix_bot_ok) -m bool }`));
    }
  }
  return [...out, ...open];
}

export function shieldBlockRange(lines: string[]): { start: number; end: number } | null {
  return blockRange(lines, SHIELD_MARKER);
}

/**
 * Den Block lesen. `null` heißt: er steht da, aber nicht so, wie Strix ihn schreibt.
 * Dann wirkt er weiter und wird nicht angefasst. Dasselbe Vorgehen wie beim
 * Zugriffsschutz (`parseProtection` in `config.ts`): aus den Zeilen entsteht ein
 * Kandidat, und der zählt erst, wenn er neu geschrieben genau diese Zeilen ergibt.
 */
export function parseShield(text: string, formerAdmin: string): ShieldState | null {
  const lines = text.split('\n');
  const range = shieldBlockRange(lines);
  if (!range) return { ...DEFAULT_SHIELD, botKey: null, freeHost: null };
  const body = lines.slice(range.start + 1, range.end).map(clean);
  if (body.length === 1 && body[0] === PAUSED_LINE) {
    return { ...DEFAULT_SHIELD, botKey: null, freeHost: null, paused: true };
  }
  const state = guessShield(text);

  const same = (expected: string[]) => expected.length === body.length && expected.every((line, i) => line === body[i]);
  // Mit Schlüssel gerechnet wird, wenn einer dasteht, egal warum.
  const targets = state.botKey !== null || state.botOff === true;
  if (same(shieldLines(state, targets)) || same(shieldLines(state, targets, { admin: null }))) return state;
  if (!same(shieldLines(state, targets, { admin: formerAdmin }))) return null;
  // Die Ausnahme der gemeinsamen Liste wird zu Adressen ohne Prüfung: dieselbe Wirkung auf
  // diesen Block, und man sieht sie auf der Seite. Mehr als dort Platz haben, fallen weg.
  const freeIps = [...new Set([...state.freeIps, ...formerAddresses(lines, formerAdmin)])].slice(0, FREE_IPS_MAX);
  return { ...state, freeIps };
}

/**
 * Ob der Block von einer älteren Fassung von Strix stammt. Der nächste Vorgang schriebe ihn um,
 * und `site-access-refresh.ts` wartet darauf nicht.
 */
export function shieldOutdated(text: string, formerAdmin: string): boolean {
  const state = parseShield(text, formerAdmin);
  const lines = text.split('\n');
  const range = shieldBlockRange(lines);
  if (!state || !range) return false;
  const targets = state.paused || state.botOff || state.botKey !== null;
  return shieldLines(state, targets).join('\n') !== lines.slice(range.start + 1, range.end).map(clean).join('\n');
}

/** Die Adressen der gemeinsamen Liste aus der Zeit bis 0.11. HAProxy verodert mehrere Zeilen. */
export function formerAddresses(lines: string[], admin: string): string[] {
  const acl = new RegExp(`^acl\\s+${admin}\\s+src\\s+(.+)$`);
  const found = lines.flatMap((line) => acl.exec(clean(line))?.[1].split(/\s+/) ?? []);
  return [...new Set(found.filter(isValidSourceAddress))];
}

/**
 * Was der Block bedeutet, soweit es sich erkennen lässt, auch wenn er nicht so
 * dasteht, wie Strix ihn schreibt. Damit fängt das Formular an, wenn jemand ihn
 * ausdrücklich durch den von Strix ersetzen will. Allein taugt es nicht als Stand:
 * eine eigene Zeile darin ginge beim Schreiben verloren.
 */
export function guessShield(text: string): ShieldState {
  const lines = text.split('\n');
  const range = shieldBlockRange(lines);
  const body = range ? lines.slice(range.start + 1, range.end).map(clean) : [];

  const state: ShieldState = { ...DEFAULT_SHIELD, freePaths: [], freeIps: [], lists: [], checks: [], botKey: null, freeHost: null };
  const has = (needle: string) => body.some((line) => line.includes(needle));
  const find = (pattern: RegExp) => body.map((line) => pattern.exec(line)).find(Boolean) ?? null;

  const free = find(/^acl strix_shield_(?:free|path) path_beg (.+)$/);
  state.freePaths = free ? free[1].split(/\s+/).slice(1) : [];
  state.freeIps = find(/^acl strix_shield_free src (.+)$/)?.[1].split(/\s+/) ?? [];
  if (has('acl strix_probe ')) {
    state.probes = find(/^http-request deny deny_status 403 if strix_probe /) ? 'block' : 'log';
    const hits = find(/^acl strix_banned .* ge (\d+)$/);
    if (hits) state.ban = { hits: Number(hits[1]), duration: tableExpire(lines, BANS_MARKER) };
  }
  state.lists = BLOCKLIST_IDS.filter((id) =>
    has(`acl ${BROAD_LISTS.includes(id) ? 'strix_origin' : 'strix_listed'} src -f ${blocklistFile(id)}`)
  );
  state.checks = ORIGIN_LISTS.filter((id) => has(`acl strix_doubt src -f ${blocklistFile(id)}`));
  const logins = find(/^acl strix_over src,table_gpc0_rate\(\w+\) ge (\d+)$/);
  const scans = find(/^acl strix_over src,table_gpc1_rate\(\w+\) ge (\d+)$/);
  if (logins || scans) {
    state.guard = {
      logins: logins ? Number(logins[1]) : null,
      scans: scans ? Number(scans[1]) : null,
      duration: tableExpire(lines, CAUGHT_MARKER),
    };
  }
  state.freeHost = find(/host_only -i (\S+) \}$/)?.[1] ?? null;
  if (body.includes(PAUSED_LINE)) state.botOff = true;
  const key = find(/hmac\(sha256,([A-Za-z0-9+/=]+)\)/);
  if (key) {
    state.botKey = key[1];
    const zeros = find(/strix_bot_proof\) -m beg (0+) \}$/)?.[1];
    const level = (Object.keys(BOT_DIFFICULTY) as BotDifficulty[]).find((name) => BOT_DIFFICULTY[name] === zeros);
    if (level) state.difficulty = level;
    const surge = find(/ if \{ fe_req_rate gt (\d+) \} !\{/);
    if (surge) {
      state.bot = 'surge';
      state.surgeRate = Number(surge[1]);
    } else if (find(/^http-request return .* if !\{ var\(txn\.strix_bot_ok\)/)) {
      state.bot = 'always';
    }
  }
  return state;
}

/** Wie lange eine Adresse in der Tabelle unter diesem Marker bleibt. */
function tableExpire(lines: string[], marker: string): BanDuration {
  const range = tableRange(lines, marker);
  const table = range ? lines.slice(range.start, range.end).map(clean).find((line) => line.startsWith('stick-table')) : null;
  const value = /\sexpire (\S+)/.exec(table ?? '')?.[1];
  return (BAN_DURATIONS as readonly string[]).includes(value ?? '') ? (value as BanDuration) : BAN_DEFAULT.duration;
}

/* ── Die Backends mit den Tabellen ── */

function tableRange(lines: string[], marker: string): { start: number; end: number } | null {
  const start = lines.findIndex((line) => clean(line) === marker);
  if (start === -1) return null;
  let end = start + 2;
  while (end < lines.length && clean(lines[end]) !== '' && !SECTION_KEYWORDS.test(clean(lines[end]))) end++;
  return { start, end };
}

/** Welche Tabellen dieser Stand braucht. `null`: die Tabelle gehört weg. */
function tables(state: ShieldState): { marker: string; lines: string[] | null }[] {
  const active = !state.paused;
  const ban = active && state.probes === 'block' ? state.ban : null;
  const guard = active ? state.guard : null;
  const table = (marker: string, backend: string, rest: string) => [
    marker,
    `backend ${backend}`,
    `    stick-table type ipv6 size 100k ${rest}`,
  ];
  return [
    // Eine Adresse fällt heraus, wenn so lange kein Treffer mehr dazukam. Die Abfrage selbst verlängert nichts.
    { marker: BANS_MARKER, lines: ban ? table(BANS_MARKER, BANS_BACKEND, `expire ${ban.duration} store gpc0`) : null },
    {
      marker: WATCH_MARKER,
      // Das Doppelte des längeren Zeitraums, damit die Rate über den ganzen zählt.
      lines: guard
        ? table(WATCH_MARKER, WATCH_BACKEND, 'expire 20m store gpc0,gpc0_rate(10m),gpc1,gpc1_rate(1m)')
        : null,
    },
    {
      marker: CAUGHT_MARKER,
      lines: guard ? table(CAUGHT_MARKER, CAUGHT_BACKEND, `expire ${guard.duration} store gpc0`) : null,
    },
  ];
}

/** Block und Backend auf den gewünschten Stand bringen. `anchor`: hinter diese Zeile kommt ein neuer Block. */
export function applyShieldBlock(
  given: string[],
  state: ShieldState,
  options: { targets: boolean; anchor: number | null }
): string[] | null {
  let lines = [...given];
  const body = shieldLines(state, options.targets);
  const range = shieldBlockRange(lines);

  if (range) {
    const indent = /^\s*/.exec(lines[range.start])?.[0] ?? '    ';
    if (body.length > 0) {
      lines = [...lines.slice(0, range.start + 1), ...body.map((line) => `${indent}${line}`), ...lines.slice(range.end)];
    } else {
      const blank = range.start > 0 && clean(lines[range.start - 1]) === '' ? 1 : 0;
      lines = [...lines.slice(0, range.start - blank), ...lines.slice(range.end)];
    }
  } else if (body.length > 0) {
    if (options.anchor === null) return null;
    const indent = /^\s*/.exec(lines[options.anchor])?.[0] ?? '    ';
    lines.splice(options.anchor + 1, 0, '', `${indent}${SHIELD_MARKER}`, ...body.map((line) => `${indent}${line}`));
  }

  for (const { marker, lines: wanted } of tables(state)) {
    const range = tableRange(lines, marker);
    if (range) {
      const blank = !wanted && range.start > 0 && clean(lines[range.start - 1]) === '' ? 1 : 0;
      lines = [...lines.slice(0, range.start - blank), ...(wanted ?? []), ...lines.slice(range.end)];
    } else if (wanted) {
      if (clean(lines[lines.length - 1] ?? '') !== '') lines.push('');
      lines.splice(lines.length - 1, 0, '', ...wanted);
    }
  }
  return lines;
}

/** Ob die Konfiguration Dateien aus `SHIELD_DIR` lädt. */
export function usesShieldFiles(text: string): boolean {
  return text.includes(`${SHIELD_DIR}/`);
}

/* ── Eingabe ── */

/** Ohne Anführungszeichen: für HAProxy beginnt damit ein Text, der nirgends endet. */
const PATH = /^\/[A-Za-z0-9._~!$&()*+,;=:@/-]*$/;

export function isFreePath(path: string): boolean {
  return PATH.test(path);
}

export function validateShield(settings: ShieldSettings): Message | null {
  if (!PROBE_MODES.includes(settings.probes)) return msg('Unbekannte Einstellung für die Angriffsmuster.');
  if (!BOT_MODES.includes(settings.bot)) return msg('Unbekannte Einstellung für die Bot-Prüfung.');
  if (!(settings.difficulty in BOT_DIFFICULTY)) return msg('Unbekannter Schwierigkeitsgrad der Bot-Prüfung.');
  if (settings.ban) {
    const { hits, duration } = settings.ban;
    if (!Number.isInteger(hits) || hits < BAN_HITS.min || hits > BAN_HITS.max) {
      return msg('Die Sperre braucht eine ganze Zahl von {min} bis {max} Treffern.', { ...BAN_HITS });
    }
    if (!BAN_DURATIONS.includes(duration)) return msg('Unbekannte Dauer der Sperre.');
    if (settings.probes !== 'block') return msg('Sperren gibt es nur, wenn Angriffsmuster abgelehnt werden.');
  }
  if (settings.guard) {
    const { logins, scans, duration } = settings.guard;
    const outside = (value: number | null, range: { min: number; max: number }) =>
      value !== null && (!Number.isInteger(value) || value < range.min || value > range.max);
    if (logins === null && scans === null) return msg('Mindestens eins muss zählen: gescheiterte Anmeldungen oder fehlende Seiten.');
    if (outside(logins, GUARD_LOGINS)) {
      return msg('Gescheiterte Anmeldungen brauchen eine ganze Zahl von {min} bis {max}.', { ...GUARD_LOGINS });
    }
    if (outside(scans, GUARD_SCANS)) {
      return msg('Fehlende Seiten brauchen eine ganze Zahl von {min} bis {max}.', { ...GUARD_SCANS });
    }
    if (!BAN_DURATIONS.includes(duration)) return msg('Unbekannte Dauer der Sperre.');
  }
  for (const id of settings.lists) {
    if (!BLOCKLIST_IDS.includes(id)) return msg('Diese Sperrliste kennt Strix nicht: {id}.', { id });
  }
  for (const id of settings.checks) {
    if (!ORIGIN_LISTS.includes(id)) return msg('Prüfen statt sperren geht nur bei {lists}, nicht bei {id}.', { lists: ORIGIN_LISTS.join(', '), id });
    if (settings.lists.includes(id)) return msg('Die Liste {id} kann entweder sperren oder prüfen, nicht beides.', { id });
  }
  const { surgeRate } = settings;
  if (!Number.isInteger(surgeRate) || surgeRate < SURGE_RATE.min || surgeRate > SURGE_RATE.max) {
    return msg('Der Schwellwert braucht eine ganze Zahl von {min} bis {max} Anfragen pro Sekunde.', { ...SURGE_RATE });
  }
  if (settings.freePaths.length > FREE_PATHS_MAX) {
    return msg('Es gehen höchstens {max} Pfade ohne Prüfung.', { max: FREE_PATHS_MAX });
  }
  const seen = new Set<string>();
  for (const path of settings.freePaths) {
    if (!isFreePath(path)) {
      return msg('Kein gültiger Pfad: {path}. Erwartet wird der Anfang einer Adresse wie /api/webhook.', { path });
    }
    if (path === '/') return msg('Der Pfad / nimmt jede Anfrage von den Schutzregeln aus.');
    if (seen.has(path)) return msg('Der Pfad {path} steht doppelt in der Liste.', { path });
    seen.add(path);
  }
  if (settings.freeIps.length > FREE_IPS_MAX) {
    return msg('Es gehen höchstens {max} Adressen ohne Prüfung.', { max: FREE_IPS_MAX });
  }
  const addresses = new Set<string>();
  for (const address of settings.freeIps) {
    if (!isValidSourceAddress(address)) {
      return msg('Keine gültige Adresse: {address}. Erwartet wird eine IP oder ein Netz wie 10.0.0.0/8.', { address });
    }
    if (addresses.has(address)) return msg('Die Adresse {address} steht doppelt in der Liste.', { address });
    addresses.add(address);
  }
  return null;
}

/** Unbekanntes bleibt am Ende stehen: die Prüfung nennt es beim Namen. */
function orderedLists<T extends string>(ids: readonly T[], given: string[]): T[] {
  const known = ids.filter((id) => given.includes(id));
  const unknown = given.filter((id) => !(ids as readonly string[]).includes(id));
  return [...known, ...(unknown as T[])];
}

/** Eine Liste ganz ersetzen oder nur ergänzen. Was schon dasteht, kommt kein zweites Mal dazu. */
function patchedList(whole: unknown, added: unknown, current: string[]): string[] {
  const read = (value: unknown) => (Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean) : null);
  const base = read(whole) ?? current;
  return [...base, ...(read(added) ?? []).filter((entry, index, all) => !base.includes(entry) && all.indexOf(entry) === index)];
}

/** Aus einem Request-Rumpf, normalisiert und nicht geprüft. Was fehlt, bleibt, wie es ist. */
export function readShieldInput(value: unknown, current: ShieldSettings = DEFAULT_SHIELD): ShieldSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const ban = 'ban' in raw ? raw.ban : current.ban;
  const rawBan = ban && typeof ban === 'object' ? (ban as Record<string, unknown>) : null;
  const guard = 'guard' in raw ? raw.guard : current.guard;
  const rawGuard = guard && typeof guard === 'object' ? (guard as Record<string, unknown>) : null;
  const count = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  // In fester Reihenfolge und ohne Doppelte, damit dieselbe Auswahl dieselben Zeilen ergibt.
  const lists = Array.isArray(raw.lists) ? orderedLists(BLOCKLIST_IDS, raw.lists.map(String)) : null;
  const checks = Array.isArray(raw.checks) ? orderedLists(ORIGIN_LISTS, raw.checks.map(String)) : null;
  return {
    probes: String(raw.probes ?? current.probes) as ProbeMode,
    ban: rawBan ? { hits: Number(rawBan.hits), duration: String(rawBan.duration) as BanDuration } : null,
    guard: rawGuard
      ? {
          logins: count(rawGuard.logins),
          scans: count(rawGuard.scans),
          duration: String(rawGuard.duration ?? GUARD_DEFAULT.duration) as BanDuration,
        }
      : null,
    // Wer nur eines nennt, stellt um: eine Liste, die ab jetzt sperrt, prüft nicht mehr, und umgekehrt.
    lists: lists ?? current.lists.filter((id) => !(checks as readonly string[] | null)?.includes(id)),
    checks: checks ?? current.checks.filter((id) => !lists?.includes(id)),
    bot: String(raw.bot ?? current.bot) as BotMode,
    surgeRate: Number(raw.surgeRate ?? current.surgeRate),
    difficulty: String(raw.difficulty ?? current.difficulty) as BotDifficulty,
    freePaths: patchedList(raw.freePaths, raw.addFreePaths, current.freePaths),
    freeIps: patchedList(raw.freeIps, raw.addFreeIps, current.freeIps),
  };
}

/* ── Die Listen ──
 *
 * Nur, was auf keiner gewöhnlichen Seite vorkommt: Dateien, die nie öffentlich sein
 * sollen, Ausbrüche aus dem Verzeichnis, bekannte Einbruchsversuche und Scanner, die
 * sich selbst nennen. Lieber ein Muster zu wenig: ein falscher Treffer sperrt einen
 * Besucher aus. Gesucht wird im dekodierten Pfad, ohne Rücksicht auf die Schreibweise. */

export const PROBE_PATTERNS: Record<'paths' | 'queries' | 'agents', readonly string[]> = {
  paths: [
    // Geheimnisse und Quellverwaltung. `/repo.git/` bleibt erlaubt, das ist Git über HTTPS.
    '/\\.(env|git|svn|hg|bzr|aws|ssh|docker|kube|npmrc|netrc|pgpass|htpasswd|htaccess|DS_Store|bash_history)([./_-]|$)',
    '/(id_rsa|id_ed25519|id_ecdsa)(\\.|$)',
    '/(wp-config|configuration|settings|database|config)\\.(php|inc|ya?ml|json|py)[._~-]?(bak|old|orig|save|swp|txt|~)$',
    '/(dump|backup|database|db)\\.(sql|sql\\.gz|tar|tar\\.gz|tgz|zip|rar|7z)$',
    // Aus dem Verzeichnis hinaus
    '(^|[/\\\\])\\.\\.([/\\\\]|$)',
    '/(etc/(passwd|shadow)|proc/self/environ|windows/win\\.ini)',
    // Bekannte Einfallstore
    '/(vendor/phpunit|phpunit/(src|Util)|eval-stdin\\.php|_ignition/execute-solution|cgi-bin/(luci|\\.%?2e)|boaform/|HNAP1|GponForm|actuator/(env|heapdump|gateway)|solr/admin/|console/login/LoginForm\\.jsp|owa/auth/x\\.js|autodiscover/autodiscover\\.json@)',
    '/(shell|cmd|c99|r57|wso|b374k|alfa|adminer-[0-9.]+)\\.(php|jsp|jspx|aspx?)$',
  ],
  queries: [
    '\\$\\{(jndi|lower|upper|env|sys|\\$\\{)',
    '(^|[^a-z])union([^a-z]|/\\*.*\\*/)+(all[^a-z]+)?select[^a-z]',
    '(;|\\||`|\\$\\()[[:space:]]*(wget|curl|nc|bash|sh|powershell)[[:space:]]',
    '(\\.\\./){2,}',
    '(/etc/(passwd|shadow)|/proc/self/environ|php://(input|filter)|expect://|data:text/html)',
    '<[[:space:]]*script[^a-z]',
    '(^|[^a-z])(sleep|benchmark|pg_sleep)[[:space:]]*\\([[:space:]]*[0-9]',
    'waitfor[[:space:]]+delay[^a-z]',
    'allow_url_include|auto_prepend_file',
  ],
  agents: [
    '(sqlmap|nikto|nuclei|masscan|zgrab|wpscan|dirbuster|gobuster|feroxbuster|ffuf|acunetix|nessus|openvas|havij|w3af|jndi:)',
  ],
};

export function patternFile(kind: keyof typeof PROBE_PATTERNS): string {
  // Kein Kommentar mit Muster-Zeichen: HAProxy überspringt Zeilen, die mit # beginnen.
  return `# Von Strix geschrieben. Wird beim nächsten Vorgang ersetzt.\n${PROBE_PATTERNS[kind].join('\n')}\n`;
}
