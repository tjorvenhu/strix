/**
 * Eigene HAProxy-Zeilen an einem Ziel, für das, was die Oberfläche nicht kennt.
 *
 * Zwei Stellen, je zwischen zwei Marken mit der Kennung des Ziels:
 *
 *  - `backend`: im Backend des Ziels, unter allem, was Strix dort schreibt.
 *  - `frontend`: nur `http-request`, und nur für die Domains dieses Ziels. Strix setzt die Bedingung
 *    dafür selbst vor jede Alternative (`scoped`), in der Oberfläche steht sie nicht. Unter einer Wildcard
 *    nimmt sie die Domains anderer Ziele aus (`syncCustomFrontends` in `config.ts`). Antworten kennt ein
 *    Frontend hier nicht: dort ist der Host nicht mehr zu prüfen.
 *
 * ── Hinter der Sperre ──
 *
 * Beide stehen hinter Zugriffsschutz, Schutzregeln und der Sperre des Ziels. `http-request allow` hebt
 * davon also nichts auf. Umgehen ließe sie sich nur, wenn eine Zeile ändert, wonach HAProxy danach das
 * Ziel wählt (der Host): das ist verboten. Was sonst zu bedenken ist, sagt `customWarnings`.
 *
 * ── Kein Ausbruch ──
 *
 * Eine Zeile ist eine Zeile: kein neuer Abschnitt, keine Marke, keine Vorverarbeitung (`.if`), kein Lua,
 * keine Kennung von Strix. Ändern darf sie nur, wer „Alles“ darf (`api-actions.ts`): mit
 * `http-request return file` lässt sich jede Datei ausliefern, die HAProxy lesen kann.
 *
 * Rein. Ob HAProxy die Zeilen annimmt, sagt `haproxy -c` (`custom-check.ts`).
 */

import { msg, type Message } from '../i18n/translate';
import { clean, SECTION_KEYWORDS } from './blocks';
import type { ClientCert } from './client-cert';
import { headerKey } from './strip-headers';
import type { UserHeaders } from './user-headers';

export interface CustomLines {
  backend: string[];
  frontend: string[];
}

export type CustomArea = keyof CustomLines;

export const CUSTOM_LINES_MAX = 50;
const LINE_MAX = 1000;

export const hasCustomLines = (custom: CustomLines | null | undefined): boolean =>
  !!custom && custom.backend.length + custom.frontend.length > 0;

export const sameCustomLines = (a: CustomLines | null | undefined, b: CustomLines | null | undefined): boolean =>
  (['backend', 'frontend'] as const).every((area) => (a?.[area] ?? []).join('\n') === (b?.[area] ?? []).join('\n'));

const begin = (id: string) => `# BEGIN EIGENE ZEILEN ${id}`;
const end = (id: string) => `# END EIGENE ZEILEN ${id}`;
const BEGIN = /^# BEGIN EIGENE ZEILEN (\S+)$/;

/** Die Kennung hinter einer Anfangsmarke. */
export const customBegin = (line: string): string | null => BEGIN.exec(line)?.[1] ?? null;
export const isCustomEnd = (line: string, id: string): boolean => line === end(id);

/* ── Aus einem Feld, aus einem Rumpf ── */

/** Text oder Liste zu Zeilen: ohne Einrückung, ohne Leerzeilen am Rand und ohne doppelte dazwischen. */
export function toLines(value: unknown): string[] {
  const rows = (Array.isArray(value) ? value.map(String) : String(value ?? '').split('\n')).flatMap((row) => row.split('\n')).map(clean);
  return rows.filter((row, index) => row !== '' || (rows[index - 1] ?? '') !== '').join('\n').trim().split('\n').filter((row, _, all) => all.length > 1 || row !== '');
}

/** `undefined`: der Aufrufer nennt keine. Eines der beiden Felder allein lässt das andere stehen (`patch.ts`). */
export function readCustomInput(raw: Readonly<Record<string, unknown>>): CustomLines | undefined {
  if (raw.customBackend === undefined && raw.customFrontend === undefined) {
    const whole = raw.custom as Partial<CustomLines> | null | undefined;
    if (whole === undefined) return undefined;
    // Weder Objekt noch `null`: wie ein Text in `customBackend`, statt still alle Zeilen wegzunehmen.
    if (whole !== null && (typeof whole !== 'object' || Array.isArray(whole))) return { backend: toLines(whole), frontend: [] };
    return { backend: toLines(whole?.backend ?? []), frontend: toLines(whole?.frontend ?? []) };
  }
  return { backend: toLines(raw.customBackend ?? []), frontend: toLines(raw.customFrontend ?? []) };
}

/* ── Prüfen ── */

export interface CustomProblem {
  area: CustomArea;
  /** Von 0. */
  line: number;
  message: Message;
}

/** Worte außerhalb von Anführungszeichen, wie HAProxy sie trennt. */
function wordsOf(line: string): string[] {
  return line.match(/(?:\\.|"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'\\])+/g) ?? [];
}

/** Was HAProxy von einem Wort liest: `"||"` und `\\x7c|` sind für es dasselbe wie `||`. */
const bare = (word: string) =>
  word.replace(/\\x([0-9a-f]{2})|\\(.)|["']/gi, (_, hex?: string, escaped?: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : (escaped ?? '')));
const ifAt = (words: readonly string[]) => words.findIndex((word, index) => index > 1 && bare(word) === 'if');

/** Abschnitte, die `SECTION_KEYWORDS` nicht nennt, weil Strix sie nie liest. */
const MORE_SECTIONS = /^(fcgi-app|crt-store|log-forward|log-profile|traces|acme|namespace_list)\b/;
/** Was nur Strix schreibt. `mode`, `bind` und Server hängen an Feldern der Oberfläche. */
const OWNED = /^(mode|bind|server|server-template|default-server|use_backend|default_backend|use-server|http-send-name-header|tcp-request\s+connection)\b/;
const OWN_NAMES = /strix|\b(?:host|lock|pass|allow|portal|route|sni)_[a-z0-9_]/i;
/** Auch die Formen, die mehrere Kopfzeilen auf einmal treffen: `del-header … -m`, `set-headers-bin`. */
const HOST_RULE = /^http-request\s+(?:(?:set|add|del|replace)-header\s+"?host\b|(?:set|replace)-uri\b|\S+-headers-bin\b|del-header\s.*\s-m(?:\s|$))/i;
/** Überschriften, an denen Strix seine eigenen Blöcke findet. Eine zweite hielte es für seinen und ersetzte, was darunter steht. */
const OWN_COMMENTS = /^#\s*(?:AUTO|BEGIN|END|STRIX|=|Globale HTTPS-Settings|Zugriffsschutz|Schutzregeln|Anmeldung|Admin-IPs|TLS durchreichen|Durchgereichte Domains|PROXY-Protokoll)/i;

function lineProblem(area: CustomArea, given: string): Message | null {
  if (given === '') return null;
  // Geprüft wird, was HAProxy liest: Anführungszeichen und Schrägstriche verstecken sonst jedes Wort.
  const line = given.startsWith('#') ? given : wordsOf(given).map(bare).join(' ');
  if (given.length > LINE_MAX) return msg('Die Zeile ist zu lang. Erlaubt sind {max} Zeichen.', { max: LINE_MAX });
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(given + line)) return msg('Die Zeile enthält ein Steuerzeichen.');
  if (given.startsWith('#')) {
    return OWN_COMMENTS.test(line) ? msg('Dieser Kommentar ist Strix vorbehalten.') : null;
  }
  if (line.startsWith('.')) return msg('Anweisungen mit einem Punkt am Anfang sind hier nicht möglich.');
  if (SECTION_KEYWORDS.test(line) || MORE_SECTIONS.test(line)) {
    return msg('„{word}“ beginnt einen neuen Abschnitt. Hier gehen nur Zeilen für dieses Ziel.', { word: wordsOf(line)[0] ?? line });
  }
  // Ein offenes Anführungszeichen und ein Kommentar mitten in der Zeile schnitten die Bedingung ab, die Strix anhängt.
  const outside = given.replace(/\\.|"(?:\\.|[^"\\])*"|'[^']*'/g, '');
  if (/["'\\]/.test(outside)) return msg('Ein Anführungszeichen ist nicht geschlossen.');
  if (outside.includes('#')) return msg('Ein Kommentar steht in einer eigenen Zeile. Ein # im Wert gehört in Anführungszeichen.');
  if (/\$(?:\{|[a-z_])/i.test(given.replace(/\\./g, ''))) return msg('Umgebungsvariablen sind hier nicht möglich. Ein $ im Wert braucht einen Schrägstrich davor: \\$.');
  if (/\blua(?:\.|-)/i.test(line)) return msg('Lua ist hier nicht möglich.');
  if (OWNED.test(line)) return msg('„{word}“ schreibt Strix selbst. Dafür gibt es ein Feld am Ziel.', { word: wordsOf(line)[0] ?? line });
  if (OWN_NAMES.test(line)) return msg('Die Zeile nennt eine Kennung, die Strix selbst benutzt.');
  if (area === 'backend') return null;

  if (!/^http-request\s+\S/.test(line)) {
    return msg('Hier geht nur http-request. Regeln für Antworten gehören in die Zeilen am Ziel.');
  }
  if (HOST_RULE.test(line)) return msg('Den Host darf hier nichts ändern: danach entscheidet HAProxy, welches Ziel antwortet, und damit, welche Sperre gilt.');
  const words = wordsOf(given);
  if (words.some((word) => bare(word) === 'unless')) return msg('Schreiben Sie statt „unless“ ein „if“ mit einem Ausrufezeichen vor der Bedingung.');
  const at = ifAt(words);
  return at !== -1 && at === words.length - 1 ? msg('Nach „if“ fehlt die Bedingung.') : null;
}

export function customProblems(custom: CustomLines): CustomProblem[] {
  return (['backend', 'frontend'] as const).flatMap((area) =>
    custom[area].length > CUSTOM_LINES_MAX
      ? [{ area, line: CUSTOM_LINES_MAX, message: msg('Mehr als {max} Zeilen gehen hier nicht.', { max: CUSTOM_LINES_MAX }) }]
      : custom[area].flatMap((line, index) => {
          const message = lineProblem(area, line);
          return message ? [{ area, line: index, message }] : [];
        })
  );
}

/** Was man vor dem Speichern wissen muss. Keine Absage: die Zeilen können genau das wollen. */
export interface CustomTarget {
  locked: boolean;
  deniedPaths: readonly string[];
  /** Hinein kommt nur, wer ein Client-Zertifikat hat. */
  clientCert: boolean;
  /** Die Kopfzeilen, die dem Ziel sagen, wer da kommt (`user-headers.ts`, `client-cert.ts`). */
  identity: readonly string[];
}

export function customTarget(input: {
  lockedDomains: readonly string[];
  deniedPaths?: readonly string[];
  clientCert?: ClientCert | null;
  userHeaders?: UserHeaders | null;
}): CustomTarget {
  return {
    locked: input.lockedDomains.length > 0,
    deniedPaths: input.deniedPaths ?? [],
    clientCert: input.clientCert?.required === true,
    identity: [input.clientCert?.header, ...Object.values(input.userHeaders ?? {})].filter((name): name is string => !!name),
  };
}

export function customWarnings(custom: CustomLines, target: CustomTarget): Message[] {
  const text = [...custom.backend, ...custom.frontend].filter((line) => !line.startsWith('#')).join('\n');
  const warnings: Message[] = [];
  if (/^http-request\s+(?:set-path|set-pathq|replace-path|replace-pathq|set-query|normalize-uri)\b/m.test(text) && (target.deniedPaths.length > 0 || target.locked)) {
    warnings.push(msg('Eine Zeile ändert den Pfad. Gesperrte und offene Pfade prüft HAProxy vorher, am ursprünglichen: ein gesperrter kann danach trotzdem ankommen.'));
  }
  if (/^http-request\s+set-src(?:-port)?\b/m.test(text) || /^http-request\s+(?:set|add|del|replace)-header\s+"?(?:x-forwarded-|x-real-ip|forwarded\b)/im.test(text)) {
    warnings.push(msg('Eine Zeile ändert die Adresse des Besuchers. Das Ziel hält dann vielleicht jemand anderen für den Absender.'));
  }
  const own = new Set(target.identity.map(headerKey));
  const named = [...text.matchAll(/^http-request\s+(?:set|add|del|replace)-header\s+(\S+)/gim)].some((match) => own.has(headerKey(bare(match[1]))));
  if (named || /^http-request\s+(?:set|add|del|replace)-header\s+"?(?:remote[-_]|authorization\b|cookie\b)/im.test(text)) {
    warnings.push(msg('Eine Zeile ändert, als wer jemand beim Ziel ankommt. Prüfen Sie, dass sich darüber niemand als ein anderer ausgibt.'));
  }
  // Die Prüfung steht im Backend. Über eine Verbindung zu einer anderen Domain kommt man bis zu diesen Zeilen.
  if (target.clientCert && custom.frontend.some((line) => /^http-request\s+(?:return|redirect)\b/.test(line))) {
    warnings.push(msg('Eine Zeile vor dem Ziel antwortet selbst. Das Client-Zertifikat prüft HAProxy erst danach: diese Antwort bekommt auch, wer keines hat.'));
  }
  if (/\b(?:file|lf-file|errorfile\s+\d+|errorfiles)\s+"?\//.test(text)) {
    warnings.push(msg('Eine Zeile liefert eine Datei vom Server aus. Jeder Besucher bekommt sie zu sehen.'));
  }
  return warnings;
}

/* ── Schreiben und Zurücklesen ── */

/**
 * Die Bedingung in ihre Alternativen zerlegen, genau wie HAProxy (`parse_acl_cond`): `or` in jeder
 * Schreibweise, Ausrufezeichen davor zählen nicht, und `{` endet am ersten `}`, geschachtelt wird nichts.
 * Eine übersehene Alternative gälte für alle Ziele.
 */
function alternatives(words: readonly string[]): string[][] {
  const parts: string[][] = [[]];
  let inside = false;
  for (const word of words) {
    const read = bare(word);
    const plain = read.replace(/^!+/, '');
    if (!inside && (plain === '||' || plain.toLowerCase() === 'or')) {
      parts.push([]);
      continue;
    }
    parts.at(-1)!.push(word);
    inside = inside ? read !== '}' : plain === '{';
  }
  return parts;
}

/** `… if A || B` gilt danach nur noch für die Domains des Ziels: `… if host A || host B`. */
function scoped(line: string, host: string): string {
  if (line === '' || line.startsWith('#')) return line;
  const words = wordsOf(line);
  const at = ifAt(words);
  if (at === -1) return `${line} if ${host}`;
  return [...words.slice(0, at + 1), alternatives(words.slice(at + 1)).map((part) => [host, ...part].join(' ')).join(' || ')].join(' ');
}

/** Das Gegenstück. `null`: eine Alternative gilt nicht nur für dieses Ziel, so hätte Strix sie nie geschrieben. */
function unscoped(line: string, host: string): string | null {
  if (line === '' || line.startsWith('#')) return line;
  const words = wordsOf(line);
  const at = ifAt(words);
  if (at === -1) return null;
  // Ohne eigene Bedingung hängte `scoped` nur etwas an: davor bleibt jedes Leerzeichen, wie es getippt wurde.
  const tail = ` if ${host}`;
  const plain = line.slice(0, -tail.length);
  if (line.endsWith(tail) && ifAt(wordsOf(plain)) === -1) return plain;
  const parts = alternatives(words.slice(at + 1));
  const guard = host.split(' ').length;
  if (!parts.every((part) => part.slice(0, guard).join(' ') === host)) return null;
  const rest = parts.map((part) => part.slice(guard).join(' '));
  return rest.length === 1 && rest[0] === '' ? words.slice(0, at).join(' ') : `${words.slice(0, at + 1).join(' ')} ${rest.join(' || ')}`;
}

const indented = (lines: string[]) => lines.map((line) => (line === '' ? '' : `    ${line}`));

export function customBackendBlock(id: string, custom: CustomLines | null | undefined): string[] {
  return custom?.backend.length ? ['', ...indented([begin(id), ...custom.backend, end(id)])] : [];
}

/** `host` ist die ACL der Domains des Ziels, unter einer Wildcard dahinter `!` und die der ausgenommenen. */
export function customFrontendBlock(id: string, host: string, custom: CustomLines | null | undefined): string[] {
  return custom?.frontend.length ? indented([begin(id), ...custom.frontend.map((line) => scoped(line, host)), end(id)]) : [];
}

/** Die Zeilen zwischen den Marken im Frontend, ohne die Bedingung auf das Ziel. `null`: von Hand geändert. */
export function readFrontendLines(lines: readonly string[], host: string): string[] | null {
  const read = lines.map((line) => unscoped(line, host));
  const plain = read.every((line) => line !== null) ? read : null;
  // Nur, was neu geschrieben dasselbe ergibt.
  return plain && plain.every((line, index) => scoped(line, host) === lines[index]) ? plain : null;
}
