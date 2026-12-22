/**
 * Schutzregeln, die HAProxy allein durchsetzt: Angriffsmuster, Sperren auf Zeit
 * und die Bot-Prüfung. Kein weiterer Container, kein Lua, keine Verbindung nach
 * außen. CrowdSec (`lib/crowdsec/`) geht darüber hinaus und läuft daneben.
 *
 * Alles steht als EIN Block unter `# Schutzregeln` im HTTPS-Frontend, hinter dem
 * Zugriffsschutz, dazu das Backend `hapm_bans`, dessen `stick-table` die Treffer je
 * Adresse zählt. Gelesen wird wie überall aus der Datei: der Block zählt nur, wenn
 * er neu geschrieben Zeile für Zeile so dasteht (`parseShield`).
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

export const SHIELD_MARKER = '# Schutzregeln';
const BANS_MARKER = '# Schutzregeln: gesperrte Adressen';
export const BANS_BACKEND = 'hapm_bans';
export const SHIELD_DIR = '/etc/haproxy/hapm-shield';
export const SHIELD_FILES = {
  paths: `${SHIELD_DIR}/paths.lst`,
  queries: `${SHIELD_DIR}/queries.lst`,
  agents: `${SHIELD_DIR}/agents.lst`,
  challenge: `${SHIELD_DIR}/challenge.html`,
} as const;
export const BOT_COOKIE = 'hapm_bot';

/** Länge eines Zeitfensters. Gelöst gilt eine Aufgabe in ihrem und im nächsten Fenster. */
export const BOT_SLOT_SECONDS = 4 * 60 * 60;

export const PROBE_MODES = ['off', 'log', 'block'] as const;
export type ProbeMode = (typeof PROBE_MODES)[number];

/** `targets`: nur Ziele mit eigenem Schalter. `surge`: dazu alle, solange viel los ist. `always`: alle. */
export const BOT_MODES = ['targets', 'surge', 'always'] as const;
export type BotMode = (typeof BOT_MODES)[number];

/** Führende Nullen (hexadezimal): im Mittel 4096, 65 536 und 1 048 576 Versuche. */
export const BOT_DIFFICULTY = { easy: '000', normal: '0000', hard: '00000' } as const;
export type BotDifficulty = keyof typeof BOT_DIFFICULTY;

export const BAN_DURATIONS = ['10m', '1h', '24h'] as const;
export type BanDuration = (typeof BAN_DURATIONS)[number];

export interface ShieldSettings {
  probes: ProbeMode;
  /** Nach so vielen Treffern ist die Adresse gesperrt. Nur mit `probes: 'block'`. */
  ban: { hits: number; duration: BanDuration } | null;
  bot: BotMode;
  /** Anfragen je Sekunde über alle Ziele, ab denen `surge` jeden prüft. */
  surgeRate: number;
  difficulty: BotDifficulty;
  /** Pfade, für die keine dieser Regeln gilt (Webhooks, Schnittstellen). */
  freePaths: string[];
}

/** Was in der Datei steht, dazu, was Tyto selbst beisteuert. */
export interface ShieldState extends ShieldSettings {
  /** Base64. `null`: es wird nirgends geprüft, also steht keiner da. */
  botKey: string | null;
  /** Die Adresse der Oberfläche. Ihre API und der MCP-Server lösen keine Aufgaben. */
  freeHost: string | null;
}

export const DEFAULT_SHIELD: ShieldSettings = {
  probes: 'off',
  ban: null,
  bot: 'targets',
  surgeRate: 200,
  difficulty: 'normal',
  freePaths: [],
};

/** Der Vorschlag beim Einschalten der Sperre. Ein Tippfehler in der Adresse sperrt noch niemanden. */
export const BAN_DEFAULT = { hits: 5, duration: '1h' } as const;
export const BAN_HITS = { min: 2, max: 100 } as const;
export const SURGE_RATE = { min: 10, max: 100_000 } as const;
export const FREE_PATHS_MAX = 30;

const clean = (line: string) => line.replace(/\r$/, '').trim();
const SECTION =
  /^(global|defaults|frontend|backend|listen|resolvers|peers|userlist|mailers|cache|ring|http-errors|program)\b/;

/** Die Zeile im Backend eines Ziels, das jeden Besucher prüft. Das Ergebnis rechnet das Frontend aus. */
export const BOT_LINE =
  `http-request return status 403 content-type "text/html; charset=utf-8" hdr cache-control no-store lf-file ${SHIELD_FILES.challenge} unless { var(txn.hapm_bot_ok) -m bool }`;

/** Ob irgendein Ziel seine Besucher selbst prüft. */
export function usesBotLine(text: string): boolean {
  return text.split('\n').some((line) => clean(line) === BOT_LINE);
}

function needsBot(state: ShieldState, targets: boolean): boolean {
  return state.bot !== 'targets' || targets;
}

/** Die Zeilen des Blocks ohne Marker und Einrückung. Leer heißt: kein Block. */
export function shieldLines(state: ShieldState, admin: string | null, targets: boolean): string[] {
  const bot = needsBot(state, targets);
  if (state.probes === 'off' && !bot) return [];
  const unlessAdmin = admin ? ` !${admin}` : '';
  const out: string[] = [];

  // Die ACL steht immer da: eine Bedingung auf eine unbekannte lehnt HAProxy ab.
  // Der erste Pfad gehört der Prüfung von Let's Encrypt und ähnlichen Diensten.
  out.push(`acl hapm_shield_free path_beg ${['/.well-known/', ...state.freePaths].join(' ')}`);

  if (state.probes !== 'off') {
    out.push(
      `acl hapm_probe path,url_dec -m reg -i -f ${SHIELD_FILES.paths}`,
      `acl hapm_probe query,url_dec -m reg -i -f ${SHIELD_FILES.queries}`,
      `acl hapm_probe req.fhdr(user-agent) -m reg -i -f ${SHIELD_FILES.agents}`
    );
    const hit = `if hapm_probe !hapm_shield_free${unlessAdmin}`;
    const ban = state.probes === 'block' ? state.ban : null;
    // Den Grund nennt das Log in geschweiften Klammern, auch wo nur gemeldet wird. Ein
    // Feld für beide Gründe: jede eigene `capture`-Regel hinge der Zeile ein weiteres an.
    out.push(`http-request set-var(txn.hapm_why) str(muster) ${hit}`);
    if (ban) {
      out.push(
        `acl hapm_banned src,table_gpc0(${BANS_BACKEND}) ge ${ban.hits}`,
        `http-request set-var(txn.hapm_why) str(sperre) if hapm_banned${unlessAdmin}`
      );
    }
    out.push('http-request capture var(txn.hapm_why) len 6');
    if (ban) {
      out.push(
        `http-request deny deny_status 403 if hapm_banned${unlessAdmin}`,
        `http-request track-sc0 src table ${BANS_BACKEND} ${hit}`,
        `http-request sc-inc-gpc0(0) ${hit}`
      );
    }
    if (state.probes === 'block') out.push(`http-request deny deny_status 403 ${hit}`);
  }

  if (bot) {
    const key = state.botKey ?? '';
    const task = (slot: string) => `var(txn.hapm_bot_net),concat(|,txn.${slot}),hmac(sha256,${key}),hex,lower`;
    out.push(
      'http-request set-var(txn.hapm_bot_ok) bool(true) if hapm_shield_free',
      ...(admin ? [`http-request set-var(txn.hapm_bot_ok) bool(true) if ${admin}`] : []),
      ...(state.freeHost
        ? [`http-request set-var(txn.hapm_bot_ok) bool(true) if { req.hdr(host),host_only -i ${state.freeHost} }`]
        : []),
      // Der Abgleich zwischen Knoten, auf jedem Host: ein Folgeknoten hat seine eigene
      // Adresse, und dieselbe Datei gilt auf beiden.
      'http-request set-var(txn.hapm_bot_ok) bool(true) if { path_beg /api/sync/ }',
      // IPv6 nach dem Netz: Geräte wechseln ihre Adresse darin von selbst.
      'http-request set-var(txn.hapm_bot_net) src,ipmask(32,64)',
      `http-request set-var(txn.hapm_bot_slot) date,div(${BOT_SLOT_SECONDS})`,
      `http-request set-var(txn.hapm_bot_key) ${task('hapm_bot_slot')}`,
      `http-request set-var(txn.hapm_bot_seen) req.cook(${BOT_COOKIE}),field(1,.)`,
      `http-request set-var(txn.hapm_bot_nonce) req.cook(${BOT_COOKIE}),field(2,.)`,
      'http-request set-var(txn.hapm_bot_age) var(txn.hapm_bot_slot),sub(txn.hapm_bot_seen)',
      `http-request set-var(txn.hapm_bot_proof) ${task('hapm_bot_seen')},concat(.,txn.hapm_bot_nonce),sha2(256),hex,lower`,
      `http-request set-var(txn.hapm_bot_ok) bool(true) if { var(txn.hapm_bot_age) -m int 0 1 } { var(txn.hapm_bot_proof) -m beg ${BOT_DIFFICULTY[state.difficulty]} }`
    );
    if (state.bot !== 'targets') {
      const surge = state.bot === 'surge' ? ` { fe_req_rate gt ${state.surgeRate} }` : '';
      out.push(BOT_LINE.replace(' unless { var(txn.hapm_bot_ok) -m bool }', ` if${surge} !{ var(txn.hapm_bot_ok) -m bool }`));
    }
  }
  return out;
}

/** Marker und die Zeilen darunter bis zur nächsten Leerzeile, dem nächsten Kommentar oder Abschnitt. */
export function shieldBlockRange(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((line) => clean(line) === SHIELD_MARKER);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length) {
    const line = clean(lines[end]);
    if (line === '' || line.startsWith('#') || SECTION.test(line)) break;
    end++;
  }
  return { start, end };
}

/**
 * Den Block lesen. `null` heißt: er steht da, aber nicht so, wie Tyto ihn schreibt.
 * Dann wirkt er weiter und wird nicht angefasst. Dasselbe Vorgehen wie beim
 * Zugriffsschutz (`parseProtection` in `config.ts`): aus den Zeilen entsteht ein
 * Kandidat, und der zählt erst, wenn er neu geschrieben genau diese Zeilen ergibt.
 */
export function parseShield(text: string, admin: string): ShieldState | null {
  const lines = text.split('\n');
  const range = shieldBlockRange(lines);
  if (!range) return { ...DEFAULT_SHIELD, botKey: null, freeHost: null };
  const body = lines.slice(range.start + 1, range.end).map(clean);
  const state = guessShield(text);

  const same = (expected: string[]) => expected.length === body.length && expected.every((line, i) => line === body[i]);
  // Mit Schlüssel gerechnet wird, wenn einer dasteht, egal warum.
  const targets = state.botKey !== null;
  return same(shieldLines(state, admin, targets)) || same(shieldLines(state, null, targets)) ? state : null;
}

/**
 * Was der Block bedeutet, soweit es sich erkennen lässt, auch wenn er nicht so
 * dasteht, wie Tyto ihn schreibt. Damit fängt das Formular an, wenn jemand ihn
 * ausdrücklich durch den von Tyto ersetzen will. Allein taugt es nicht als Stand:
 * eine eigene Zeile darin ginge beim Schreiben verloren.
 */
export function guessShield(text: string): ShieldState {
  const lines = text.split('\n');
  const range = shieldBlockRange(lines);
  const body = range ? lines.slice(range.start + 1, range.end).map(clean) : [];

  const state: ShieldState = { ...DEFAULT_SHIELD, freePaths: [], botKey: null, freeHost: null };
  const has = (needle: string) => body.some((line) => line.includes(needle));
  const find = (pattern: RegExp) => body.map((line) => pattern.exec(line)).find(Boolean) ?? null;

  const free = find(/^acl hapm_shield_free path_beg (.+)$/);
  state.freePaths = free ? free[1].split(/\s+/).slice(1) : [];
  if (has('acl hapm_probe ')) {
    state.probes = find(/^http-request deny deny_status 403 if hapm_probe /) ? 'block' : 'log';
    const hits = find(/^acl hapm_banned .* ge (\d+)$/);
    if (hits) state.ban = { hits: Number(hits[1]), duration: banDuration(lines) };
  }
  const key = find(/hmac\(sha256,([A-Za-z0-9+/=]+)\)/);
  if (key) {
    state.botKey = key[1];
    const zeros = find(/hapm_bot_proof\) -m beg (0+) \}$/)?.[1];
    const level = (Object.keys(BOT_DIFFICULTY) as BotDifficulty[]).find((name) => BOT_DIFFICULTY[name] === zeros);
    if (level) state.difficulty = level;
    state.freeHost = find(/host_only -i (\S+) \}$/)?.[1] ?? null;
    const surge = find(/ if \{ fe_req_rate gt (\d+) \} !\{/);
    if (surge) {
      state.bot = 'surge';
      state.surgeRate = Number(surge[1]);
    } else if (find(/^http-request return .* if !\{ var\(txn\.hapm_bot_ok\)/)) {
      state.bot = 'always';
    }
  }
  return state;
}

function banDuration(lines: string[]): BanDuration {
  const range = bansRange(lines);
  const table = range ? lines.slice(range.start, range.end).map(clean).find((line) => line.startsWith('stick-table')) : null;
  const value = /\sexpire (\S+)/.exec(table ?? '')?.[1];
  return (BAN_DURATIONS as readonly string[]).includes(value ?? '') ? (value as BanDuration) : BAN_DEFAULT.duration;
}

/* ── Das Backend mit der Tabelle ── */

function bansRange(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((line) => clean(line) === BANS_MARKER);
  if (start === -1) return null;
  let end = start + 2;
  while (end < lines.length && clean(lines[end]) !== '' && !SECTION.test(clean(lines[end]))) end++;
  return { start, end };
}

function bansLines(duration: BanDuration): string[] {
  return [
    BANS_MARKER,
    `backend ${BANS_BACKEND}`,
    // Eine Adresse fällt heraus, wenn so lange kein Treffer mehr dazukam. Die Abfrage
    // selbst verlängert nichts.
    `    stick-table type ipv6 size 100k expire ${duration} store gpc0`,
  ];
}

/** Block und Backend auf den gewünschten Stand bringen. `anchor`: hinter diese Zeile kommt ein neuer Block. */
export function applyShieldBlock(
  given: string[],
  state: ShieldState,
  options: { admin: string | null; targets: boolean; anchor: number | null }
): string[] | null {
  let lines = [...given];
  const body = shieldLines(state, options.admin, options.targets);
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

  const wanted = state.probes === 'block' && state.ban ? bansLines(state.ban.duration) : null;
  const bans = bansRange(lines);
  if (bans) {
    const blank = !wanted && bans.start > 0 && clean(lines[bans.start - 1]) === '' ? 1 : 0;
    lines = [...lines.slice(0, bans.start - blank), ...(wanted ?? []), ...lines.slice(bans.end)];
  } else if (wanted) {
    if (clean(lines[lines.length - 1] ?? '') !== '') lines.push('');
    lines.splice(lines.length - 1, 0, '', ...wanted);
  }
  return lines;
}

/** Ob die Konfiguration Dateien aus `SHIELD_DIR` lädt. */
export function usesShieldFiles(text: string): boolean {
  return text.includes(`${SHIELD_DIR}/`);
}

/* ── Eingabe ── */

const PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@/-]*$/;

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
  const { surgeRate } = settings;
  if (!Number.isInteger(surgeRate) || surgeRate < SURGE_RATE.min || surgeRate > SURGE_RATE.max) {
    return msg('Der Schwellwert braucht eine ganze Zahl von {min} bis {max} Anfragen pro Sekunde.', { ...SURGE_RATE });
  }
  if (settings.freePaths.length > FREE_PATHS_MAX) {
    return msg('Es gehen höchstens {max} Pfade ohne Prüfung.', { max: FREE_PATHS_MAX });
  }
  const seen = new Set<string>();
  for (const path of settings.freePaths) {
    if (!PATH.test(path)) {
      return msg('Kein gültiger Pfad: {path}. Erwartet wird der Anfang einer Adresse wie /api/webhook.', { path });
    }
    if (path === '/') return msg('Der Pfad / nimmt jede Anfrage von den Schutzregeln aus.');
    if (seen.has(path)) return msg('Der Pfad {path} steht doppelt in der Liste.', { path });
    seen.add(path);
  }
  return null;
}

/** Aus einem Request-Rumpf, normalisiert und nicht geprüft. Was fehlt, bleibt, wie es ist. */
export function readShieldInput(value: unknown, current: ShieldSettings = DEFAULT_SHIELD): ShieldSettings | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const ban = 'ban' in raw ? raw.ban : current.ban;
  const rawBan = ban && typeof ban === 'object' ? (ban as Record<string, unknown>) : null;
  return {
    probes: String(raw.probes ?? current.probes) as ProbeMode,
    ban: rawBan ? { hits: Number(rawBan.hits), duration: String(rawBan.duration) as BanDuration } : null,
    bot: String(raw.bot ?? current.bot) as BotMode,
    surgeRate: Number(raw.surgeRate ?? current.surgeRate),
    difficulty: String(raw.difficulty ?? current.difficulty) as BotDifficulty,
    freePaths: Array.isArray(raw.freePaths)
      ? raw.freePaths.map((path) => String(path).trim()).filter(Boolean)
      : current.freePaths,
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
  return `# Von Tyto geschrieben. Wird beim nächsten Vorgang ersetzt.\n${PROBE_PATTERNS[kind].join('\n')}\n`;
}
