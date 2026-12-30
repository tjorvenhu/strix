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
 * - `ziel` steht im Siegel: der Cookie einer Website öffnet keine andere.
 * - Die Anmeldung läuft unter der Domain der Website (`ACCESS_PATHS`), nicht unter der von
 *   Strix: die Oberfläche ist oft nur intern erreichbar, die Besucher kommen von außen.
 *
 * Rein: keine Datenbank, kein `node:crypto`. Ausgestellt wird in `lib/auth/site-access.ts`.
 */

import { exceptionRules, NO_EXCEPTIONS, readExceptions, type LockExceptions } from './lock-exceptions';

export const ACCESS_COOKIE = 'strix_user';
export const ACCESS_BACKEND = 'strix_login';
export const ACCESS_MARKER = '# Anmeldung: Ziele nur für bestimmte Benutzer';
/** Was auf einer gesperrten Domain Strix gehört. Genaue Pfade, nie ein Anfang: hinter
 *  `/.strix/../` läge sonst die ganze Oberfläche. */
export const ACCESS_PATHS = { login: '/.strix/anmelden', logout: '/.strix/abmelden' } as const;
/** Wie lange eine Anmeldung gilt, in Sekunden: eine Woche, wie in Strix selbst. */
export const ACCESS_SECONDS = 7 * 24 * 60 * 60;

export interface UserLock {
  /** Kennungen der erlaubten Konten. */
  users: string[];
  /** Base64. Einer für die ganze Datei. */
  key: string;
}

/** Wie `INHERIT_LOCK` bei der Passwortsperre: ein Aufrufer, der das Feld nicht kennt, ändert nichts. */
export const INHERIT_USERS = 'inherit';

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SUBJECT = /^([A-Za-z0-9_-]{1,64})(?:\.([0-9a-f]{10}))?$/;
const KEY = /^[A-Za-z0-9+/]{20,}={0,2}$/;
/** Steht da, wenn von den erlaubten Konten keines mehr übrig ist. Das Zeichen trennt die Felder
 *  des Cookies, das erste kann ihm also nie gleichen. */
const NOBODY = '|';

export function isUserId(value: unknown): value is string {
  return typeof value === 'string' && USER_ID.test(value);
}

export function isValidUserLock(lock: UserLock): boolean {
  return KEY.test(lock.key) && lock.users.every(isUserId);
}

/** Was im Siegel steht. Dieselbe Reihenfolge rechnet HAProxy (`userLockRules`). */
export function sealedText(subject: string, until: number | string, serviceId: string): string {
  return `${subject}|${until}|${serviceId}`;
}

/** Gesetzt heißt: durchgelassen, sei es mit Cookie, über eine Ausnahme oder auf dem Weg zur Anmeldung. */
const PASSED = 'txn.strix_user_ok';

/** `--`: eine Kennung mit einem Strich am Anfang läse HAProxy sonst als Option. */
function allowedTest(subjects: readonly string[]): string {
  return `{ var(txn.strix_user) -m str -- ${subjects.length > 0 ? subjects.join(' ') : NOBODY} }`;
}

/**
 * Die Regeln im Frontend. `target` ist die ACL der gesperrten Domains, `subjects` sind die
 * erlaubten Konten, wie sie in der Datei stehen.
 */
export function userLockRules(
  id: string,
  target: string,
  subjects: readonly string[],
  key: string,
  exceptions: LockExceptions = NO_EXCEPTIONS
): string[] {
  const open = `if ${target} !{ var(${PASSED}) -m bool }`;
  const cookie = (field: number) => `req.cook(${ACCESS_COOKIE}),field(${field},|)`;
  return [
    // Vor dem Cookie: ein gesperrter Pfad gilt auch für Angemeldete.
    ...exceptionRules(target, PASSED, exceptions),
    `http-request set-var(txn.strix_user) ${cookie(1)} if ${target}`,
    `http-request set-var(txn.strix_user_until) ${cookie(2)} if ${target}`,
    `http-request set-var(txn.strix_user_now) date if ${target}`,
    `http-request set-var(txn.strix_user_seal) var(txn.strix_user),concat(|,txn.strix_user_until,|${id}),hmac(sha256,${key}),hex,lower if ${target}`,
    `http-request set-var(${PASSED}) bool(true) if ${target} ` +
      `${allowedTest(subjects)} ` +
      `{ var(txn.strix_user_until),sub(txn.strix_user_now) -m int gt 0 } ` +
      `{ ${cookie(3)},strcmp(txn.strix_user_seal) eq 0 }`,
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

const ALLOWED = /\{ var\(txn\.strix_user\) -m str -- ([^{}]+) \}/;
const SEAL_KEY = /^http-request set-var\(txn\.strix_user_seal\) .*hmac\(sha256,([^()]+)\)/;

function subjectsOf(line: string): string[] {
  const listed = ALLOWED.exec(line)?.[1].split(/\s+/).filter(Boolean) ?? [];
  return listed.length === 1 && listed[0] === NOBODY ? [] : listed;
}

/**
 * Die Sperre aus den Zeilen eines Eintrags lesen. Sie zählt nur vollständig, wie die
 * Passwortsperre: neu geschrieben müssen genau diese Zeilen herauskommen.
 */
export function readUserLock(
  id: string,
  target: string,
  ruleTexts: readonly string[],
  uses: readonly string[]
): { lock: UserLock; exceptions: LockExceptions; rules: string[] } | null {
  const key = ruleTexts.map((text) => SEAL_KEY.exec(text)?.[1]).find(Boolean);
  const allowed = ruleTexts.find((text) => ALLOWED.test(text));
  if (!key || !allowed || !uses.includes(userLockUse(target))) return null;
  const subjects = subjectsOf(allowed);
  const parts = subjects.map((subject) => SUBJECT.exec(subject));
  if (parts.some((part) => part === null) || !KEY.test(key)) return null;
  const exceptions = readExceptions(target, PASSED, ruleTexts);
  const rules = userLockRules(id, target, subjects, key, exceptions);
  if (!rules.every((rule) => ruleTexts.includes(rule))) return null;
  return { lock: { users: parts.map((part) => part![1]), key }, exceptions, rules };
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

/** Welche Konten in der Datei stehen, je einmal. */
export function usersInConfig(text: string): string[] {
  const ids = text.split('\n').flatMap((line) => subjectsOf(line).map((subject) => SUBJECT.exec(subject)?.[1] ?? ''));
  return [...new Set(ids.filter(Boolean))];
}

export interface AccessContext {
  /** Wo Strix lauscht. */
  port: number;
  /** Der Stand je Konto (`lib/auth/site-access.ts`). Was fehlt, gibt es nicht mehr. */
  generations: ReadonlyMap<string, string>;
}

function backendLines(port: number): string[] {
  return [
    ACCESS_MARKER,
    `backend ${ACCESS_BACKEND}`,
    `    http-request set-path /api/access/login if { path ${ACCESS_PATHS.login} }`,
    `    http-request set-path /api/access/logout if { path ${ACCESS_PATHS.logout} }`,
    `    server strix 127.0.0.1:${port}`,
  ];
}

/**
 * Die Datei an die Konten angleichen, vor jeder Prüfung (`stageAndCheck`): jedes erlaubte Konto
 * mit seinem heutigen Stand, entfernte heraus, und das Backend der Anmeldung genau dann, wenn
 * ein Ziel es braucht.
 */
export function syncAccess(text: string, context: AccessContext): string {
  const lines = text.split('\n').map((line) => {
    if (!ALLOWED.test(line)) return line;
    const subjects = subjectsOf(line).flatMap((subject) => {
      const id = SUBJECT.exec(subject)?.[1];
      const generation = id ? context.generations.get(id) : undefined;
      return id && generation ? [`${id}.${generation}`] : [];
    });
    return line.replace(ALLOWED, allowedTest(subjects));
  });

  const start = lines.findIndex((line) => line.trim() === ACCESS_MARKER);
  const wanted = usesUserLock(text) ? backendLines(context.port) : [];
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
