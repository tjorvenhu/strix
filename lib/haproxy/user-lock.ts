/**
 * Die dritte Art, eine Domain zu sperren: nur bestimmte Benutzer von Strix kommen durch.
 *
 * ── Wer was tut ──
 *
 * Strix zeigt die Anmeldung und stellt danach einen Cookie aus. HAProxy prüft ihn bei jeder
 * Anfrage selbst, ohne Strix zu fragen: steht Strix still, bleiben Angemeldete drin.
 *
 *     cookie = strix_user=<konto>.<stand>|<bis>|<siegel>
 *     siegel = HMAC-SHA256(schlüssel, "<konto>.<stand>|<bis>|<ziel>")
 *
 * - `konto` ist die Kennung des Kontos, `stand` hängt am Hash seines Passworts. In der Datei
 *   stehen beide je erlaubtem Konto: ein neues Passwort oder ein entferntes Konto ändert sie,
 *   und jeder alte Cookie gilt nicht mehr (`syncAccess`).
 * - Eine Benutzergruppe steht mit ihren heutigen Mitgliedern da, in eigenen Zeilen, die mit
 *   `|<gruppe>` beginnen. HAProxy prüft jeden einzeln: wer die Gruppe verlässt, ist draußen, und
 *   die übrigen merken davon nichts.
 * - `ziel` steht im Siegel: der Cookie einer Website öffnet keine andere.
 * - Die Anmeldung läuft unter der Domain der Website (`ACCESS_PATHS`), nicht unter der von
 *   Strix: die Oberfläche ist oft nur intern erreichbar, die Besucher kommen von außen.
 *
 * Rein: keine Datenbank, kein `node:crypto`. Ausgestellt wird in `lib/auth/site-access.ts`.
 */

import { RETURN_PATH } from '../auth/oidc/rules';
import { chunks, HTTPS_MARKER } from './blocks';
import { exceptionRules, NO_EXCEPTIONS, readExceptions, type LockExceptions } from './lock-exceptions';
import { portalPageId } from './portal';
import { GROUP_MARK, isUserId, type Subjects } from './subjects';
import { SIGNED_IN, type Person } from './user-headers';

export const ACCESS_COOKIE = 'strix_user';
export const ACCESS_BACKEND = 'strix_login';
export const ACCESS_MARKER = '# Anmeldung: Ziele nur für bestimmte Benutzer';
/** Was auf einer gesperrten Domain Strix gehört. Genaue Pfade, nie ein Anfang: hinter
 *  `/.strix/../` läge sonst die ganze Oberfläche. */
export const ACCESS_PATHS = { login: '/.strix/anmelden', logout: '/.strix/abmelden' } as const;
const RETURN_MARKER = '# Anmeldung: Rückkehr vom Anbieter';
/** Wie lange eine Anmeldung mit Passwort gilt, in Sekunden: eine Woche, wie in Strix selbst. */
export const ACCESS_SECONDS = 7 * 24 * 60 * 60;

export interface UserLock extends Subjects {
  /** Base64. Einer für die ganze Datei. */
  key: string;
}

/** Wie `INHERIT_LOCK` bei der Passwortsperre: ein Aufrufer, der das Feld nicht kennt, ändert nichts. */
export const INHERIT_USERS = 'inherit';

const SUBJECT = /^([A-Za-z0-9_-]{1,64})(?:\.([0-9a-f]{10}))?$/;
const KEY = /^[A-Za-z0-9+/]{20,}={0,2}$/;
/** Steht allein da, wenn von den erlaubten Konten keines mehr übrig ist, und als `GROUP_MARK` vor der
 *  Kennung einer Benutzergruppe. Das Zeichen trennt die Felder des Cookies, das erste kann beidem nie gleichen. */
const NOBODY = GROUP_MARK;

export function isValidUserLock(lock: UserLock): boolean {
  return KEY.test(lock.key) && [...lock.users, ...lock.groups].every(isUserId);
}

/** Was im Siegel steht. Dieselbe Reihenfolge rechnet HAProxy (`userLockRules`). */
export function sealedText(subject: string, until: number | string, serviceId: string): string {
  return `${subject}|${until}|${serviceId}`;
}

/** Gesetzt heißt: durchgelassen, sei es mit Cookie, über eine Ausnahme oder auf dem Weg zur Anmeldung. */
const PASSED = 'txn.strix_user_ok';

/** Mehr passen neben dem Rest der Zeile nicht in die 64 Wörter, die HAProxy liest. */
const SUBJECTS_PER_LINE = 41;

/** Wer durchkommt: einzelne Konten, und je Benutzergruppe ihre Mitglieder. Alle mit ihrem Stand. */
interface Allowed {
  users: readonly string[];
  groups: readonly { id: string; members: readonly string[] }[];
}

/** `--`: eine Kennung mit einem Strich am Anfang läse HAProxy sonst als Option. */
function allowedLines(target: string, { users, groups }: Allowed, flag: string): string[] {
  const line = (subjects: readonly string[]) =>
    `http-request set-var(${flag}) bool(true) if ${target} ` +
    `{ var(txn.strix_user) -m str -- ${subjects.join(' ')} } ` +
    `{ var(txn.strix_user_until),sub(txn.strix_user_now) -m int gt 0 } ` +
    `{ req.cook(${ACCESS_COOKIE}),field(3,|),strcmp(txn.strix_user_seal) eq 0 }`;
  return [
    ...chunks(users, SUBJECTS_PER_LINE).map(line),
    ...groups.flatMap(({ id, members }) => {
      const parts = chunks(members, SUBJECTS_PER_LINE - 1);
      return (parts.length > 0 ? parts : [[]]).map((part) => line([NOBODY + id, ...part]));
    }),
    ...(users.length + groups.length === 0 ? [line([NOBODY])] : []),
  ];
}

/**
 * Die Regeln im Frontend. `target` ist die ACL der gesperrten Domains. `forward`: das Ziel bekommt den
 * Benutzer als Kopfzeilen (`user-headers.ts`). Dann merkt sich eine eigene Variable, wer angemeldet ist:
 * `PASSED` gilt auch für alle, die eine Ausnahme durchlässt.
 */
export function userLockRules(
  id: string,
  target: string,
  allowed: Allowed,
  key: string,
  exceptions: LockExceptions = NO_EXCEPTIONS,
  forward = false
): string[] {
  const open = `if ${target} !{ var(${PASSED}) -m bool }`;
  const cookie = (field: number) => `req.cook(${ACCESS_COOKIE}),field(${field},|)`;
  return [
    // Vor dem Cookie: ein gesperrter Pfad gilt auch für Angemeldete.
    ...exceptionRules(id, target, PASSED, exceptions),
    `http-request set-var(txn.strix_user) ${cookie(1)} if ${target}`,
    `http-request set-var(txn.strix_user_until) ${cookie(2)} if ${target}`,
    `http-request set-var(txn.strix_user_now) date if ${target}`,
    `http-request set-var(txn.strix_user_seal) var(txn.strix_user),concat(|,txn.strix_user_until,|${id}),hmac(sha256,${key}),hex,lower if ${target}`,
    ...allowedLines(target, allowed, forward ? SIGNED_IN : PASSED),
    ...(forward ? [`http-request set-var(${PASSED}) bool(true) if ${target} { var(${SIGNED_IN}) -m bool }`] : []),
    `http-request set-var(${PASSED}) bool(true) if ${target} { path ${ACCESS_PATHS.login} ${ACCESS_PATHS.logout} }`,
    // Wer eine Seite aufruft, wird zur Anmeldung geschickt. Alles andere bekommt 401: ein
    // Formular oder ein Programm könnte mit einer Umleitung nichts anfangen.
    `http-request return status 302 hdr Location "${ACCESS_PATHS.login}?weiter=%[pathq,url_enc]" hdr Cache-Control no-store ${open} METH_GET`,
    `http-request return status 401 content-type "text/plain; charset=utf-8" string "Anmeldung erforderlich" hdr Cache-Control no-store ${open}`,
  ];
}

/** Die Weiche zur Anmeldung, vor denen des Ziels. */
export function userLockUse(target: string): string {
  return `use_backend ${ACCESS_BACKEND} if ${target} { path ${ACCESS_PATHS.login} ${ACCESS_PATHS.logout} }`;
}

const ALLOWED = /^(\s*)http-request set-var\((\S+)\) bool\(true\) if (\S+) \{ var\(txn\.strix_user\) -m str -- ([^{}]+) \}/;
const SEAL_KEY = /^http-request set-var\(txn\.strix_user_seal\) .*hmac\(sha256,([^()]+)\)/;

/** Was in solchen Zeilen steht. Die Zeilen einer Gruppe gehören zusammen, auch wenn sie sich auf mehrere verteilt. */
function allowedIn(lines: readonly string[]): Allowed {
  const users: string[] = [];
  const groups = new Map<string, string[]>();
  for (const line of lines) {
    const [first, ...rest] = ALLOWED.exec(line)?.[4].split(/\s+/).filter(Boolean) ?? [];
    if (!first || first === NOBODY) continue;
    if (first.startsWith(NOBODY)) groups.set(first.slice(1), [...(groups.get(first.slice(1)) ?? []), ...rest]);
    else users.push(first, ...rest);
  }
  return { users, groups: [...groups].map(([id, members]) => ({ id, members })) };
}

const idOf = (subject: string) => SUBJECT.exec(subject)?.[1];

/**
 * Die Sperre aus den Zeilen eines Eintrags lesen. Sie zählt nur vollständig, wie die
 * Passwortsperre: neu geschrieben müssen genau diese Zeilen herauskommen.
 */
export function readUserLock(
  id: string,
  target: string,
  ruleTexts: readonly string[],
  uses: readonly string[],
  portal: Subjects | null = null
): { lock: UserLock; exceptions: LockExceptions; rules: string[]; forward: boolean } | null {
  const key = ruleTexts.map((text) => SEAL_KEY.exec(text)?.[1]).find(Boolean);
  const listed = ruleTexts.filter((text) => ALLOWED.test(text));
  if (!key || listed.length === 0 || !uses.includes(userLockUse(target))) return null;
  const allowed = allowedIn(listed);
  const users = allowed.users.map(idOf);
  const groups = allowed.groups.map((group) => group.id);
  if (!users.every(isUserId) || !groups.every(isUserId) || !KEY.test(key)) return null;
  const exceptions = readExceptions(id, target, PASSED, ruleTexts, portal);
  const forward = ALLOWED.exec(listed[0])?.[2] === SIGNED_IN;
  const rules = userLockRules(id, target, allowed, key, exceptions, forward);
  if (!rules.every((rule) => ruleTexts.includes(rule)) || !listed.every((text) => rules.includes(text))) return null;
  return { lock: { users, groups, key }, exceptions, rules, forward };
}

/** Der Schlüssel, mit dem in dieser Datei gesiegelt wird. `null`: es gibt keine solche Sperre. */
export function accessKeyOf(text: string): string | null {
  for (const line of text.split('\n')) {
    const key = SEAL_KEY.exec(line.trim())?.[1];
    if (key && KEY.test(key)) return key;
  }
  return null;
}

export function usesUserLock(text: string): boolean {
  return accessKeyOf(text) !== null;
}

/** Ob sich vor einer Website oder am Captive Portal jemand anmeldet. */
export const hasLogins = (text: string) => usesUserLock(text) || portalPageId(text) !== null;

/** Ob in der Datei etwas steht, das an den Konten hängt. */
export const usesAccess = (text: string) => hasLogins(text) || text.includes(ACCESS_MARKER);

/** Welche Konten und Benutzergruppen in der Datei stehen, je einmal. */
export function usersInConfig(text: string): string[] {
  const { users, groups } = allowedIn(text.split('\n'));
  return [...new Set([...users.map(idOf).filter(isUserId), ...groups.map((group) => group.id)])];
}

/** Ob HAProxy den Cookie dieses Kontos an diesem Ziel schon kennt. */
export function isListed(text: string, serviceId: string, subject: string): boolean {
  const lines = text.split('\n');
  // Das Ziel steht im Siegel, und die Zeilen danach gehören bis zur nächsten Sperre dazu.
  const start = lines.findIndex((line) => SEAL_KEY.test(line.trim()) && line.includes(`,|${serviceId}),`));
  if (start === -1) return false;
  const next = lines.findIndex((line, index) => index > start && SEAL_KEY.test(line.trim()));
  const { users, groups } = allowedIn(lines.slice(start, next === -1 ? undefined : next));
  return users.includes(subject) || groups.some((group) => group.members.includes(subject));
}

/**
 * Wessen Angaben in die Liste der weitergegebenen Benutzer gehören: wer an ein Ziel darf, das sie bekommt.
 * Gerechnet aus der Datei, wie sie geschrieben wird, also nach `syncAccess`.
 */
export function forwardedPeople(text: string, people: ReadonlyMap<string, Person>): Map<string, Person> {
  const { users, groups } = allowedIn(text.split('\n').filter((line) => ALLOWED.exec(line)?.[2] === SIGNED_IN));
  const ids = [...users, ...groups.flatMap((group) => group.members)].map(idOf);
  return new Map(ids.flatMap((id) => (id && people.has(id) ? [[id, people.get(id)!] as const] : [])));
}

export interface AccessContext {
  /** Wo Strix lauscht. */
  port: number;
  /** Der Stand je Konto (`lib/auth/site-access.ts`). Was fehlt, gibt es nicht mehr. */
  generations: ReadonlyMap<string, string>;
  /** Die Konten je Benutzergruppe. */
  groups: ReadonlyMap<string, readonly string[]>;
  /**
   * Die Domain der Rückkehradresse, solange sich jemand über einen Anbieter anmelden kann. `needed`: auch
   * ohne Benutzersperre und Captive Portal, weil sie nicht die von Strix ist.
   */
  returnTo: { host: string; needed: boolean } | null;
}

function backendLines(port: number, returning: boolean): string[] {
  return [
    ACCESS_MARKER,
    `backend ${ACCESS_BACKEND}`,
    `    http-request set-path /api/access/login if { path ${ACCESS_PATHS.login} }`,
    `    http-request set-path /api/access/logout if { path ${ACCESS_PATHS.logout} }`,
    ...(returning ? [`    http-request set-path /api/access/return if { path ${RETURN_PATH} }`] : []),
    `    server strix 127.0.0.1:${port}`,
  ];
}

/**
 * Die Rückkehradresse einer Anmeldung über einen Anbieter (`lib/auth/oidc/flow.ts`). Sie steht vor
 * allen Regeln und nimmt genau diesen einen Pfad aus: die Oberfläche ist oft nur für bestimmte
 * Adressen offen, zurückkommen muss jeder Besucher einer Website. `allow` beendet die Regeln des
 * Frontends, die Weiche schickt an Strix, und dort leitet der Pfad nur weiter.
 */
function returnLines(host: string): string[] {
  const at = `if { req.hdr(host),host_only -i ${host} } { path ${RETURN_PATH} }`;
  return [RETURN_MARKER, `http-request allow ${at}`, `use_backend ${ACCESS_BACKEND} ${at}`];
}

/** Den Block an den Anfang des Frontends der Ziele setzen, oder herausnehmen. `portal`: das Ziel mit der Portalseite. */
function placeReturn(lines: string[], host: string | null, portal: string | null): string[] {
  const old = lines.findIndex((line) => line.trim() === RETURN_MARKER);
  // Marke, zwei Zeilen und die Leerzeile davor.
  const rest = old === -1 ? [...lines] : [...lines.slice(0, old - 1), ...lines.slice(old + 3)];
  const inside = rest.findIndex(
    (line) => line.trim() === HTTPS_MARKER || SEAL_KEY.test(line.trim()) || (portal !== null && line.trim() === `use_backend ${portal} if host_${portal}`)
  );
  if (!host || inside === -1) return rest;
  const head = rest.slice(0, inside).findLastIndex((line) => /^frontend\s/.test(line));
  const bind = rest.slice(head, inside).findLastIndex((line) => /^\s+bind\s/.test(line));
  rest.splice(head + bind + 1, 0, '', ...returnLines(host).map((line) => `    ${line}`));
  return rest;
}

/**
 * Die Datei an die Konten angleichen, vor jeder Prüfung (`stageAndCheck`): jedes erlaubte Konto
 * mit seinem heutigen Stand, jede Benutzergruppe mit ihren Mitgliedern, entfernte heraus, und das
 * Backend der Anmeldung genau dann, wenn ein Ziel es braucht.
 */
export function syncAccess(text: string, context: AccessContext): string {
  const current = (ids: readonly (string | undefined)[]) =>
    ids.flatMap((id) => (id && context.generations.has(id) ? [`${id}.${context.generations.get(id)}`] : []));
  const given = text.split('\n');
  const aligned: string[] = [];
  for (let i = 0; i < given.length; i++) {
    const [, indent, flag, target] = ALLOWED.exec(given[i]) ?? [];
    if (target === undefined) {
      aligned.push(given[i]);
      continue;
    }
    const block = [given[i]];
    while (i + 1 < given.length && ALLOWED.exec(given[i + 1])?.[3] === target) block.push(given[++i]);
    const { users, groups } = allowedIn(block);
    aligned.push(
      ...allowedLines(target, {
        users: current(users.map(idOf)),
        groups: groups.flatMap(({ id }) => (context.groups.has(id) ? [{ id, members: current(context.groups.get(id)!) }] : [])),
      }, flag).map((line) => indent + line)
    );
  }
  const locks = usesUserLock(text);
  const returning = context.returnTo !== null && (hasLogins(text) || context.returnTo.needed);
  const lines = placeReturn(aligned, returning ? context.returnTo!.host : null, portalPageId(text));

  const start = lines.findIndex((line) => line.trim() === ACCESS_MARKER);
  const wanted = locks || returning ? backendLines(context.port, returning) : [];
  if (start !== -1) {
    let end = start + 2;
    while (end < lines.length && lines[end].trim() !== '' && /^\s/.test(lines[end])) end++;
    if (wanted.length > 0) lines.splice(start, end - start, ...wanted);
    // Die Leerzeile davor kam mit dem Block und geht mit ihm.
    else lines.splice(start > 0 && lines[start - 1].trim() === '' ? start - 1 : start, end - start + (start > 0 && lines[start - 1].trim() === '' ? 1 : 0));
  } else if (wanted.length > 0) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', ...wanted, '');
  }
  return lines.join('\n');
}
