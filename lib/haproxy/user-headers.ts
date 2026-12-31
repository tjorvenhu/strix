/**
 * Den angemeldeten Benutzer an das Ziel weitergeben, als Kopfzeilen (`Remote-User` und weitere).
 *
 * ── Wer was tut ──
 *
 * Wer angemeldet ist, prüft die Sperre auf Benutzer (`user-lock.ts`). Trägt ein Ziel diesen Zusatz,
 * merkt sie sich dabei in `SIGNED_IN`, dass der Cookie stimmt. Nur dann setzt das Backend Kopfzeilen.
 * Wer über einen offenen Pfad, eine ausgenommene oder eine am Captive Portal angemeldete Adresse
 * kommt, ist durchgelassen, aber niemand Bestimmtes: für ihn setzt HAProxy keine.
 *
 * Entfernt werden die Kopfzeilen aus jeder Anfrage (`strip-headers.ts`), in jedem Backend des Ziels, auch
 * in denen der Pfad-Regeln, und auch, wenn das Ziel inzwischen anders oder gar nicht mehr gesperrt ist:
 * die Anwendung dahinter glaubt ihnen weiter. Dazu gehören immer auch die üblichen Namen, selbst wenn
 * eigene eingestellt sind.
 *
 * ── Woher Name, E-Mail und Gruppen kommen ──
 *
 * Der Cookie trägt nur die Kennung des Kontos. Den Rest liest HAProxy aus einer Datei:
 *
 *     /etc/haproxy/strix-identity/users.map      <konto> <benutzer>|<e-mail>|<name>|<gruppen>
 *
 * Eine für alle Ziele, mit den Konten, die an eines davon kommen. Die Angaben stehen nicht in
 * `haproxy.cfg`: ein neuer Name wäre sonst eine neue Fassung und ein Neuladen. So tauscht Strix die Liste
 * zur Laufzeit über den Stats-Socket (`user-headers-refresh.ts`). Vor jeder Prüfung der Datei
 * schreibt `prepareConfig` sie neu, denn ohne sie lehnt HAProxy die Konfiguration ab.
 *
 * Jeder Wert steht darin kodiert (`%C3%BC`), und HAProxy löst ihn erst in der Kopfzeile auf. Ein Trennzeichen
 * in einem Namen verschiebt also kein Feld. Steuerzeichen fallen vorher weg: ein Zeilenumbruch begänne
 * eine zweite Kopfzeile.
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-user-headers.ts`).
 */

import { msg, type Message } from '../i18n/translate';
import { headerKey, isStripHeadersRule, stripHeadersRule } from './strip-headers';

export const USER_HEADERS_DIR = '/etc/haproxy/strix-identity';
export const USER_MAP_FILE = `${USER_HEADERS_DIR}/users.map`;

/** Gesetzt heißt: der Cookie der Sperre auf Benutzer stimmt. Setzt nur `userLockRules`. */
export const SIGNED_IN = 'txn.strix_signed_in';
const ACCOUNT = 'txn.strix_account';

/** Was weitergegeben wird, in der Reihenfolge der Felder in der Liste. */
export const USER_HEADER_FIELDS = ['user', 'email', 'name', 'groups'] as const;
export type UserHeaderField = (typeof USER_HEADER_FIELDS)[number];

/** Je Angabe der Name der Kopfzeile. `null`: wird nicht weitergegeben. */
export type UserHeaders = Record<UserHeaderField, string | null>;

export const DEFAULT_USER_HEADERS: Readonly<Record<UserHeaderField, string>> = {
  user: 'Remote-User',
  email: 'Remote-Email',
  name: 'Remote-Name',
  groups: 'Remote-Groups',
};

const NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/** Kopfzeilen, die jede Anfrage braucht oder die HAProxy für alle Ziele setzt. Entfernt und neu belegt wäre die Anfrage kaputt. */
const TAKEN = new Set(
  ('host cookie authorization connection keep-alive upgrade te trailer transfer-encoding expect accept accept-encoding ' +
    'accept-language user-agent referer origin range forwarded via x-real-ip x-forwarded-for x-forwarded-proto x-forwarded-port ' +
    'x-forwarded-host').split(' ')
);

export const isUsableHeader = (name: string): boolean =>
  NAME.test(name) && !TAKEN.has(headerKey(name)) && !/^(content|sec|if|proxy)-/.test(headerKey(name));

/** Die festen Header der Anfrage (`fixed`) stehen hinter diesen und überschrieben sie. */
export function validateUserHeaders(headers: UserHeaders | null | undefined, fixed: readonly { name: string }[]): Message | null {
  if (!headers) return null;
  const names = USER_HEADER_FIELDS.flatMap((field) => headers[field] ?? []);
  if (names.length === 0) return msg('Nennen Sie mindestens eine Kopfzeile, in der der Benutzer an das Ziel geht.');
  const seen = new Set<string>();
  for (const name of names) {
    if (!isUsableHeader(name)) return msg('In der Kopfzeile „{name}“ lässt sich kein Benutzer weitergeben. Nehmen Sie einen Namen wie Remote-User.', { name });
    const key = headerKey(name);
    if (seen.has(key)) return msg('Die Kopfzeile {name} steht zweimal beim Weitergeben des Benutzers.', { name });
    if (fixed.some((rule) => headerKey(rule.name) === key)) {
      return msg('{name} steht auch in den Headern der Anfrage und überschriebe dort den Benutzer.', { name });
    }
    seen.add(key);
  }
  return null;
}

/** Aus einem Request-Rumpf. `true` nimmt die üblichen Namen, eine leere Angabe lässt eine weg. `undefined`: nicht genannt. */
export function readUserHeadersInput(value: unknown): UserHeaders | null | undefined {
  if (value === undefined) return undefined;
  if (value === true) return { ...DEFAULT_USER_HEADERS };
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<Record<UserHeaderField, unknown>>;
  return Object.fromEntries(
    USER_HEADER_FIELDS.map((field) => [field, raw[field] === undefined ? DEFAULT_USER_HEADERS[field] : String(raw[field] ?? '').trim() || null])
  ) as UserHeaders;
}

/* ── Die Zeilen im Backend ── */

const LOOK_UP = `http-request set-var(${ACCOUNT}) var(txn.strix_user),field(1,.),map_str(${USER_MAP_FILE}) if { var(${SIGNED_IN}) -m bool }`;

function setLine(name: string, field: UserHeaderField): string {
  const value = `var(${ACCOUNT}),field(${USER_HEADER_FIELDS.indexOf(field) + 1},|)`;
  return `http-request set-header ${name} "%[${value},url_dec]" if { ${value} -m len gt 0 }`;
}

export function userHeaderLines(headers: UserHeaders | null | undefined): string[] {
  if (!headers) return [];
  const own = USER_HEADER_FIELDS.flatMap((field) => (headers[field] ? [{ field, name: headers[field] }] : []));
  return [
    stripHeadersRule([...Object.values(DEFAULT_USER_HEADERS), ...own.map(({ name }) => name)]),
    LOOK_UP,
    ...own.map(({ name, field }) => setLine(name, field)),
  ];
}

const SET = /^http-request set-header (\S+) "%\[var\(txn\.strix_account\),field\((\d),\|\),url_dec\]"/;

/** Ob eine Zeile hierher gehört. Ob sie gilt, sagt erst `readUserHeaders`. */
export const isUserHeaderLine = (line: string): boolean =>
  line === LOOK_UP || SET.test(line) || (isStripHeadersRule(line) && line.includes('remote[^a-z0-9]groups'));

/** Nur vollständig: neu geschrieben müssen genau diese Zeilen herauskommen. */
export function readUserHeaders(lines: readonly string[]): UserHeaders | null {
  const headers: UserHeaders = { user: null, email: null, name: null, groups: null };
  for (const line of lines) {
    const match = SET.exec(line);
    const field = match && USER_HEADER_FIELDS[Number(match[2]) - 1];
    if (field) headers[field] = match[1];
  }
  return validateUserHeaders(headers, []) === null && userHeaderLines(headers).join('\n') === lines.join('\n') ? headers : null;
}

export const usesUserHeaders = (text: string): boolean => text.includes(LOOK_UP);

/* ── Die Liste ── */

export interface Person {
  name: string;
  email: string;
  /** Die Namen der Benutzergruppen. */
  groups: readonly string[];
}

/** Ohne Steuerzeichen, Zeilentrenner und halbe Zeichen. */
const plain = (value: string): string => value.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
const encoded = (value: string): string => encodeURIComponent(plain(value)).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);

/** So viel trägt eine Zeile an Gruppen: HAProxy liest höchstens 16 KB auf einmal, und eine Anfrage fasst nicht mehr. */
const GROUPS_MAX = 4000;

/** Durch Kommas getrennt, wie es Anwendungen erwarten. Ein Komma im Namen machte aus einer Gruppe zwei. */
function groupList(names: readonly string[]): string {
  const list: string[] = [];
  let size = 0;
  for (const name of [...names].sort().map((entry) => encoded(entry.replaceAll(',', ' '))).filter(Boolean)) {
    size += name.length + 3;
    if (size > GROUPS_MAX) break;
    list.push(name);
  }
  return list.join('%2C');
}

/** Der Inhalt der Datei. Sortiert, damit derselbe Stand immer dieselbe Datei ergibt. */
export function renderUserMap(people: ReadonlyMap<string, Person>): string {
  return [...people]
    .map(([id, { name, email, groups }]) => `${id} ${[encoded(email), encoded(email), encoded(name), groupList(groups)].join('|')}\n`)
    .sort()
    .join('');
}

/** Die Kommandos, die eine Liste im laufenden HAProxy austauschen: angelegt neben der gültigen, dann in einem Schritt getauscht. */
export function userMapUpdate(version: number, content: string, size = 12_000): string[] {
  const parts: string[] = [];
  for (const line of content.split('\n').filter(Boolean)) {
    if (parts.length === 0 || parts[parts.length - 1].length + line.length > size) parts.push('');
    parts[parts.length - 1] += `${line}\n`;
  }
  return [...parts.map((part) => `add map @${version} ${USER_MAP_FILE} <<\n${part}`), `commit map @${version} ${USER_MAP_FILE}`];
}
