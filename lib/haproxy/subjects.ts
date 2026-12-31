/**
 * Konten und Benutzergruppen, wie sie in `haproxy.cfg` stehen: bei der Sperre auf Benutzer
 * (`user-lock.ts`) und bei den angemeldeten Adressen (`portal.ts`).
 *
 * Rein. In der Datei steht immer die Kennung, nie ein Name oder eine E-Mail-Adresse.
 */

import { asList } from './blocks';

export interface Subjects {
  /** Kennungen der Konten. */
  users: string[];
  /** Kennungen der Benutzergruppen. */
  groups: string[];
}

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Steht vor der Kennung einer Benutzergruppe. Eine Kennung enthält das Zeichen nie. */
export const GROUP_MARK = '|';

export function isUserId(value: unknown): value is string {
  return typeof value === 'string' && USER_ID.test(value);
}

export const hasSubjects = (subjects: Subjects | null | undefined): boolean =>
  !!subjects && subjects.users.length + subjects.groups.length > 0;

/**
 * Die Auswahl aus einem Request-Rumpf: zwei Felder, oder unter `whole` ein zurückgeschickter
 * Eintrag. `undefined`: der Aufrufer sagt nichts dazu.
 */
export function readSubjects(
  raw: Readonly<Record<string, unknown>>,
  fields: { users: string; groups: string; whole: string }
): Subjects | undefined {
  const whole = raw[fields.whole] as Partial<Subjects> | null | undefined;
  const read = (name: 'users' | 'groups') => {
    const sent = raw[fields[name]];
    const ids = sent === undefined ? whole?.[name] : sent;
    if (ids === undefined) return undefined;
    return [...new Set(asList(ids))];
  };
  const users = read('users');
  const groups = read('groups');
  return users === undefined && groups === undefined ? undefined : { users: users ?? [], groups: groups ?? [] };
}
