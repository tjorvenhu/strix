/**
 * Ausnahmen von den drei Sperren: auf Benutzer (`user-lock.ts`), mit Passwort und auf Adressen (`config.ts`).
 *
 * Reihenfolge: `bypassIps` → `deniedPaths` → `openPaths` → `portal` → die Sperre selbst.
 *
 * - `bypassIps`: von dort kommt jeder durch, ohne Anmeldung und auch auf gesperrte Pfade.
 * - `deniedPaths`: immer 403, auch nach der Anmeldung und von einer erlaubten Adresse.
 * - `openPaths`: für jeden offen, mit jeder Methode und als WebSocket.
 * - `portal`: von einer Adresse, die gerade am Captive Portal angemeldet ist (`portal.ts`). Gesperrte
 *   Pfade bleiben auch dort gesperrt.
 *
 * ── Zwei Richtungen, zweimal im Zweifel zu ──
 *
 * HAProxy vergleicht den Pfad, wie er ankommt. Die Anwendung dahinter löst `..`, `%2e` und `//` oft
 * selbst auf und sieht einen anderen.
 *
 * - Ein offener Anfang gilt deshalb nur für einen Pfad, an dem es nichts aufzulösen gibt (`UNCLEAR`).
 *   Verglichen wird roh und mit Groß- und Kleinschreibung.
 * - Ein gesperrter Pfad gilt für alles, woraus eine Anwendung ihn machen könnte: aufgelöst, doppelt
 *   aufgelöst, mit `//`, mit `;parameter`, groß und klein geschrieben. Was sich nicht sicher zuordnen
 *   lässt (`..`, Rückstrich, kaputte Kodierung), bekommt auf der ganzen Website 403.
 *
 * Rein. Dieselben Muster gelten in JavaScript (`isOpenPath`, `deniedPathTest`), gegen HAProxy prüft
 * `scripts/verify-access.ts`.
 */

import { msg, type Message } from '../i18n/translate';
import { asList, chunks } from './blocks';
import { portalPassRules, readPortalInput } from './portal';
import type { Subjects } from './subjects';

export interface LockExceptions {
  openPaths: string[];
  bypassIps: string[];
  deniedPaths: string[];
  /** Wessen angemeldete Adressen durchkommen. */
  portal: Subjects | null;
}

export const NO_EXCEPTIONS: LockExceptions = { openPaths: [], bypassIps: [], deniedPaths: [], portal: null };
export const LOCK_PATHS_MAX = 50;

/** Ob eine Ausnahme jemanden durchlässt. Ein gesperrter Pfad tut das nicht. */
export function letsSomeonePass({ openPaths, bypassIps, portal }: LockExceptions): boolean {
  return openPaths.length + bypassIps.length > 0 || portal !== null;
}

export function hasExceptions(input: Partial<LockExceptions>): boolean {
  return Boolean(input.deniedPaths?.length) || letsSomeonePass({ ...NO_EXCEPTIONS, ...input });
}

/* ── Die Schreibweise ── */

/** Buchstaben, die weder in HAProxy noch in einem Muster etwas bedeuten, Punkt und Plus ausgenommen (`escaped`). */
const LOCK_PATH = /^\/(?:[A-Za-z0-9._~@:+=,-]+\/)*(?:\*|[A-Za-z0-9._~@:+=,-]*)$/;

/** Ein genauer Pfad (`/health`) oder ein Anfang bis zu einem Schrägstrich (`/api/*`). */
function isValidLockPath(path: string): boolean {
  return LOCK_PATH.test(path) && !path.split('/').some((part) => part === '.' || part === '..');
}

const isPrefix = (path: string) => path.endsWith('/*');

/** Genaue zuerst: in dieser Reihenfolge stehen sie in der Datei und werden sie gelesen. */
function exactFirst(paths: readonly string[]): string[] {
  return [...paths.filter((path) => !isPrefix(path)), ...paths.filter(isPrefix)];
}

/** Mit `asList`: ein einzelner Text, still als leer gelesen, öffnete jeden gesperrten Pfad. */
function readList(value: unknown): string[] | undefined {
  return value === undefined ? undefined : [...new Set(asList(value))];
}

/** Die Felder aus einem Request-Rumpf. Was fehlt, fehlt auch hier: dann bleibt beim Ändern der Stand der Datei. */
export function readExceptionsInput(raw: Readonly<Record<string, unknown>>): Partial<LockExceptions> {
  const openPaths = readList(raw.openPaths);
  const bypassIps = readList(raw.bypassIps);
  // Ein gesperrter Pfad gilt mit und ohne Schrägstrich am Ende, also steht er ohne da.
  const deniedPaths = readList(raw.deniedPaths)?.map((path) => (path.length > 1 ? path.replace(/\/+$/, '') || '/' : path));
  const portal = readPortalInput(raw);
  return {
    ...(openPaths ? { openPaths: exactFirst(openPaths) } : {}),
    ...(bypassIps ? { bypassIps } : {}),
    ...(deniedPaths ? { deniedPaths: [...new Set(deniedPaths)] } : {}),
    ...(portal !== undefined ? { portal } : {}),
  };
}

/** Die Pfade prüfen. Die Adressen prüft `config.ts` wie die erlaubten Adressen eines Ziels. */
export function validateLockPaths(input: Partial<LockExceptions>): Message | null {
  for (const list of [input.openPaths ?? [], input.deniedPaths ?? []]) {
    for (const path of list) {
      if (path === '/*') {
        return msg('/* meint jeden Pfad. Ändern Sie dafür die Art der Sperre.');
      }
      if (!isValidLockPath(path)) {
        return msg('Ungültiger Pfad: {path}. Erlaubt ist ein genauer Pfad wie /health oder ein Anfang wie /api/*.', { path });
      }
      if (path.toLowerCase().startsWith('/.strix/')) {
        return msg('Der Pfad {path} gehört der Anmeldung von Strix.', { path });
      }
    }
    if (list.length > LOCK_PATHS_MAX) return msg('Zu viele Pfade: höchstens {max} je Liste.', { max: LOCK_PATHS_MAX });
  }
  const both = input.openPaths?.find((path) => input.deniedPaths?.includes(path));
  return both ? msg('Der Pfad {path} ist zugleich offen und gesperrt.', { path: both }) : null;
}

/* ── Die Muster ── */

/** Woran ein offener Anfang nicht mehr gilt: Zeichen, `//`, `.`-Teile und Kodierungen, die eine Anwendung auflösen könnte. */
const UNCLEAR =
  '[^A-Za-z0-9/._~!$&()*+,=:@%-]|//|/[.][.]?(/|$)|%(2[ef5]|5c|3b|[01].|7f|c[01]|[^0-9a-f]|.[^0-9a-f]|.?$)';
/** Eine Kodierung, die HAProxy nicht auflöst, die es in UTF-8 nicht gibt, oder ein Nullbyte: dahinter sähen die Muster nichts mehr. */
export const BROKEN = '%([^0-9a-f]|.[^0-9a-f]|.?$|c[01])|%(25)*00';
/** Im aufgelösten Pfad: `.`-Teile, Steuerzeichen, Rückstrich. Vier Rückstriche, weil HAProxy zwei davon schon beim Lesen nimmt. */
export const TRICKS = String.raw`(^|/)[.][.]?(;[^/]*)?(/|$)|[[:cntrl:]]|[\\\\]`;

const SLASHES = '(/(;[^/]*)?)+';
const PARAMS = '(;[^/]*)?';
const BELOW = '(/|$)';
const END = '(/(;[^/]*)?)*$';

const escaped = (part: string) => part.replace(/[.+]/g, '[$&]');

function deniedPattern(path: string): string {
  const parts = (isPrefix(path) ? path.slice(1, -2) : path.slice(1)).split('/');
  return `^${parts.map((part) => `${SLASHES}${escaped(part)}${PARAMS}`).join('')}${isPrefix(path) ? BELOW : END}`;
}

/** Der Pfad hinter einem Muster. Ob es stimmt, zeigt erst das Neuschreiben (`readUserLock`, `readPasswordLock`). */
function pathOfPattern(pattern: string): string {
  const below = pattern.endsWith(BELOW);
  const body = pattern.slice(1, -(below ? BELOW : END).length);
  const parts = body.split(SLASHES).slice(1).map((part) => part.slice(0, -PARAMS.length).replace(/\[([.+])\]/g, '$1'));
  return `/${parts.join('/')}${below ? '/*' : ''}`;
}

/* ── Die Regeln ── */

const passRule = (target: string, flag: string) => `http-request set-var(${flag}) bool(true) if ${target} `;
const denyRule = (target: string, flag: string) =>
  `http-request deny deny_status 403 if ${target} !{ var(${flag}) -m bool } `;
const ONCE = '{ path,url_dec -m reg -i -- ';
const TWICE = '{ path,url_dec,url_dec -m reg -i -- ';

/**
 * Die Regeln vor denen der Sperre. `target` ist die ACL der gesperrten Domains, `flag` die Variable,
 * die „durchgelassen" heißt. Ohne Ausnahme keine Zeile: so liest sich auch jede Datei von vorher.
 */
export function exceptionRules(id: string, target: string, flag: string, exceptions: LockExceptions): string[] {
  const { bypassIps, deniedPaths, portal } = exceptions;
  const openPaths = exactFirst(exceptions.openPaths);
  const pass = passRule(target, flag);
  const deny = denyRule(target, flag);
  const denied = deniedPaths.length > 0 ? chunks([TRICKS, ...deniedPaths.map(deniedPattern)]) : [];
  return [
    ...chunks(bypassIps).map((part) => `${pass}{ src ${part.join(' ')} }`),
    // Zuerst die kaputte Kodierung: an ihr scheitert `url_dec`, und die Regeln darunter träfen nie.
    ...(denied.length > 0 ? [`${deny}{ path -m reg -i -- ${BROKEN} }`] : []),
    ...denied.flatMap((part) => [`${deny}${ONCE}${part.join(' ')} }`, `${deny}${TWICE}${part.join(' ')} }`]),
    ...chunks(openPaths.filter((path) => !isPrefix(path))).map((part) => `${pass}{ path -m str -- ${part.join(' ')} }`),
    ...chunks(openPaths.filter(isPrefix).map((path) => path.slice(0, -1))).map(
      (part) => `${pass}{ path -m beg -- ${part.join(' ')} } !{ path -m reg -i -- ${UNCLEAR} }`
    ),
    ...(portal ? portalPassRules(id, target, flag) : []),
  ];
}

/**
 * Die Ausnahmen aus den Zeilen eines Eintrags. Ein Vorschlag: der Aufrufer schreibt die Regeln damit
 * neu und nimmt ihn nur, wenn genau diese Zeilen dastehen. `portal`: wer laut ACL des Eintrags zählt.
 */
export function readExceptions(
  id: string,
  target: string,
  flag: string,
  ruleTexts: readonly string[],
  portal: Subjects | null
): LockExceptions {
  const pass = passRule(target, flag);
  const deny = denyRule(target, flag) + ONCE;
  const wordsAfter = (start: string) =>
    ruleTexts
      .filter((text) => text.startsWith(start))
      .flatMap((text) => text.slice(start.length).split(' }')[0].split(/\s+/).filter(Boolean));
  return {
    bypassIps: wordsAfter(`${pass}{ src `),
    deniedPaths: wordsAfter(deny).filter((pattern) => pattern !== TRICKS).map(pathOfPattern),
    openPaths: [
      ...wordsAfter(`${pass}{ path -m str -- `),
      ...wordsAfter(`${pass}{ path -m beg -- `).map((start) => `${start}*`),
    ],
    portal: portal && portalPassRules(id, target, flag).every((rule) => ruleTexts.includes(rule)) ? portal : null,
  };
}

/* ── Dieselbe Entscheidung in JavaScript ── */

const compiled = (pattern: string) =>
  new RegExp(pattern.replaceAll('[[:cntrl:]]', '[\\x00-\\x1f\\x7f]').replaceAll('\\\\\\\\', '\\\\'), 'i');
const UNCLEAR_PATH = compiled(UNCLEAR);
const BROKEN_PATH = compiled(BROKEN);
const TRICKY_PATH = compiled(TRICKS);

/** Wie `url_dec`: Byte für Byte, und `null` an einer kaputten Stelle. */
function decodeOnce(path: string): string | null {
  if (/%(?![0-9a-f]{2})/i.test(path)) return null;
  return path.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** `path` ohne Parameter, wie er in der Anfrage steht. */
export function isOpenPath(path: string, openPaths: readonly string[]): boolean {
  return openPaths.some((open) =>
    isPrefix(open) ? path.startsWith(open.slice(0, -1)) && !UNCLEAR_PATH.test(path) : path === open
  );
}

/** Eine Funktion statt einer Antwort: das Log fragt für Tausende Zeilen nach denselben Pfaden. */
export function deniedPathTest(deniedPaths: readonly string[]): (path: string) => boolean {
  if (deniedPaths.length === 0) return () => false;
  const patterns = [TRICKY_PATH, ...deniedPaths.map((denied) => compiled(deniedPattern(denied)))];
  return (path) => {
    if (BROKEN_PATH.test(path)) return true;
    const once = decodeOnce(path);
    const twice = once === null ? null : decodeOnce(once);
    return [once, twice].some((form) => form !== null && patterns.some((pattern) => pattern.test(form)));
  };
}
