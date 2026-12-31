import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';

/**
 * Konten und Anmeldung gegen ein echtes Postgres: `lib/auth/users.ts` schreibt
 * über die Ebene unter den Endpunkten des Anmeldedienstes, und ob die Anmeldung
 * das Ergebnis annimmt, zeigt erst der Dienst selbst.
 *
 * Die Fälle bauen aufeinander auf und teilen sich die Datenbank.
 */

// Die Route der Anmeldung liest Kopfzeilen und Cookies, die es ohne Next nicht gibt.
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));

type UsersModule = typeof import('@/lib/auth/users');
type ConfigModule = typeof import('@/lib/auth/config');

const SCHEMA = `strix_test_users_${process.pid}`;
const PASSWORD = 'Erstes-Passwort-1';
const NEW_PASSWORD = 'Zweites-Passwort-2';

let users: UsersModule;
let config: ConfigModule;
let dataDir: string;
let firstId: string;

const suite = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) announceSkip('tests/auth/users');

async function signIn(email: string, password: string) {
  const instance = await config.auth();
  return instance.api
    .signInEmail({ body: { email, password }, returnHeaders: true })
    .catch(() => null);
}

/** Aus den `Set-Cookie`-Zeilen einer Antwort die Kopfzeile, die ein Browser zurückschickt. */
function cookieHeader(from: Headers): Headers {
  const pairs = from.getSetCookie().map((line) => line.split(';')[0]);
  return new Headers({ cookie: pairs.join('; ') });
}

suite('Konten', () => {
  beforeAll(async () => {
    // `secrets()` legt seine Datei im Datenverzeichnis an.
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-users-'));
    process.env.STRIX_DATA_DIR = dataDir;
    await createTestSchema(SCHEMA);

    const { ensureAuthTables } = await import('@/lib/db/auth-tables');
    await ensureAuthTables();
    users = await import('@/lib/auth/users');
    config = await import('@/lib/auth/config');
  });

  afterAll(async () => {
    config.resetAuth();
    const { closeDatabase } = await import('@/lib/db/postgres-driver');
    await closeDatabase();
    await dropTestSchema(SCHEMA);
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.STRIX_DATA_DIR;
  });

  it('legt ein Konto an', async () => {
    expect(await users.countUsers()).toBe(0);

    const user = await users.createUser({ email: '  Anna@Example.com ', name: ' Anna ', password: PASSWORD });
    firstId = user.$id;

    expect(user.email).toBe('anna@example.com');
    expect(user.name).toBe('Anna');
    expect(user.totpEnabled).toBe(false);
    expect(user.passkeyCount).toBe(0);
    expect(user.lastLoginAt).toBeNull();
    expect(new Date(user.$createdAt).toISOString()).toBe(user.$createdAt);
    expect(JSON.stringify(user)).not.toContain(PASSWORD);
    expect(Object.keys(user).sort()).toEqual(
      ['$createdAt', '$id', 'blocked', 'effectiveRole', 'email', 'groups', 'hasPassword', 'lastLoginAt', 'name', 'passkeyCount', 'providers', 'role', 'totpEnabled'].sort()
    );
    expect(await users.countUsers()).toBe(1);
  });

  it('lehnt ungültige Angaben ab', async () => {
    await expect(users.createUser({ email: 'keine-adresse', name: 'X', password: PASSWORD })).rejects.toThrow(
      /E-Mail-Adresse/
    );
    await expect(users.createUser({ email: 'b@example.com', name: '  ', password: PASSWORD })).rejects.toThrow(
      /Name/
    );
    await expect(users.createUser({ email: 'b@example.com', name: 'B', password: 'zukurz' })).rejects.toThrow(
      /Passwort/
    );
    expect(await users.countUsers()).toBe(1);
  });

  it('lehnt eine doppelte Adresse ab, auch in anderer Schreibweise', async () => {
    await expect(
      users.createUser({ email: 'ANNA@example.com', name: 'Zweite Anna', password: PASSWORD })
    ).rejects.toMatchObject({ status: 409 });
    expect(await users.countUsers()).toBe(1);
  });

  it('lehnt eine schon vergebene Kennung ab, wie bei zwei gleichzeitigen Ersteinrichtungen', async () => {
    await expect(
      users.createUser({ id: firstId, email: 'zweite@example.com', name: 'Zweite', password: PASSWORD })
    ).rejects.toMatchObject({ status: 409 });
    expect(await users.findUserByEmail('zweite@example.com')).toBeNull();
    expect(await users.countUsers()).toBe(1);
  });

  it('meldet über den Anmeldedienst an, mit einem Hash, den er selbst geschrieben hat', async () => {
    expect(await signIn('anna@example.com', 'Falsches-Passwort-1')).toBeNull();
    expect(await signIn('niemand@example.com', PASSWORD)).toBeNull();

    const result = await signIn('Anna@Example.com', PASSWORD);
    expect(result?.response.user.id).toBe(firstId);
    expect(result?.response.token).toBeTruthy();

    // Ohne HTTPS trägt der Cookie weder `Secure` noch die Vorsilbe dazu: sonst
    // nähme ihn der Browser über http://<adresse>:7080 nicht an.
    const cookies = result!.headers.getSetCookie();
    expect(cookies.some((line) => line.startsWith('better-auth.session_token='))).toBe(true);
    expect(cookies.some((line) => /;\s*secure/i.test(line))).toBe(false);

    const session = await (await config.auth()).api.getSession({ headers: cookieHeader(result!.headers) });
    expect(session?.user.email).toBe('anna@example.com');
    expect(session?.session.token).toBe(result!.response.token);
  });

  it('prüft das Passwort eines Kontos', async () => {
    expect(await users.verifyPassword(firstId, PASSWORD)).toBe(true);
    expect(await users.verifyPassword(firstId, 'Falsches-Passwort-1')).toBe(false);
    expect(await users.verifyPassword('gibt-es-nicht', PASSWORD)).toBe(false);
  });

  it('ändert das Passwort nur mit dem aktuellen', async () => {
    await expect(users.changePassword(firstId, 'Falsches-Passwort-1', NEW_PASSWORD)).rejects.toThrow(
      /aktuelle Passwort/
    );
    await expect(users.changePassword(firstId, PASSWORD, 'zukurz')).rejects.toThrow(/Passwort/);
    expect(await signIn('anna@example.com', PASSWORD)).not.toBeNull();

    await users.changePassword(firstId, PASSWORD, NEW_PASSWORD);

    expect(await signIn('anna@example.com', PASSWORD)).toBeNull();
    expect(await signIn('anna@example.com', NEW_PASSWORD)).not.toBeNull();
  });

  it('vermerkt die letzte Anmeldung und den zweiten Faktor in der Liste', async () => {
    await users.recordLogin(firstId);
    await users.recordLogin(firstId);

    const twoFactor = await import('@/lib/two-factor');
    await twoFactor.store2FASecret(firstId, 'JBSWY3DPEHPK3PXP');
    expect((await users.getUser(firstId))?.totpEnabled).toBe(false);
    await twoFactor.enable2FA((await twoFactor.get2FAConfig(firstId))!);
    const { decryptTOTPSecret } = await import('@/lib/totp');
    expect(decryptTOTPSecret((await twoFactor.get2FAConfig(firstId))!.secret)).toBe('JBSWY3DPEHPK3PXP');

    const [listed] = await users.listUsers();
    expect(listed.$id).toBe(firstId);
    expect(listed.totpEnabled).toBe(true);
    expect(listed.lastLoginAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(await twoFactor.remove2FA(firstId)).toBe(true);
    expect(await twoFactor.has2FAEnabled(firstId)).toBe(false);
  });

  it('löscht weder das letzte noch das eigene Konto', async () => {
    await expect(users.deleteUser(firstId, 'jemand-anderes')).rejects.toMatchObject({ status: 403 });

    const second = await users.createUser({ email: 'bert@example.com', name: 'Bert', password: PASSWORD });
    await expect(users.deleteUser(firstId, firstId)).rejects.toThrow(/eigene Konto/);
    expect(await users.countUsers()).toBe(2);

    // Wer gelöscht wird, ist sofort draußen: seine Sitzung gilt nicht mehr.
    const session = await signIn('bert@example.com', PASSWORD);
    const twoFactor = await import('@/lib/two-factor');
    await twoFactor.store2FASecret(second.$id, 'JBSWY3DPEHPK3PXP');
    await users.recordLogin(second.$id);

    await users.deleteUser(second.$id, firstId);

    expect((await users.listUsers()).map((user) => user.email)).toEqual(['anna@example.com']);
    expect(await (await config.auth()).api.getSession({ headers: cookieHeader(session!.headers) })).toBeNull();
    expect(await twoFactor.get2FAConfig(second.$id)).toBeNull();
    expect(await signIn('bert@example.com', PASSWORD)).toBeNull();
    await expect(users.deleteUser(firstId, 'jemand-anderes')).rejects.toMatchObject({ status: 403 });
  });

  it('strix-admin setzt ein Passwort, das die Anmeldung annimmt, und räumt das Konto ab', async () => {
    const admin = (...args: string[]) =>
      execFileSync(process.execPath, ['bin/strix-admin.mjs', ...args], {
        env: process.env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });

    const twoFactor = await import('@/lib/two-factor');
    await twoFactor.store2FASecret(firstId, 'JBSWY3DPEHPK3PXP');
    await twoFactor.enable2FA((await twoFactor.get2FAConfig(firstId))!);
    const before = await signIn('anna@example.com', NEW_PASSWORD);
    expect(before).not.toBeNull();

    expect(admin('users')).toContain('anna@example.com  Anna  zweiter Faktor: ja  Passkeys: 0');

    const output = admin('reset-password', ' Anna@Example.com ');
    const password = /^ {2}(\S+)$/m.exec(output)?.[1];
    expect(password).toBeTruthy();

    expect(await signIn('anna@example.com', NEW_PASSWORD)).toBeNull();
    expect(await signIn('anna@example.com', password!)).not.toBeNull();
    expect(await twoFactor.has2FAEnabled(firstId)).toBe(false);
    // Die Sitzung von vorher ist beendet.
    expect(await (await config.auth()).api.getSession({ headers: cookieHeader(before!.headers) })).toBeNull();

    expect(() => admin('reset-password', 'niemand@example.com')).toThrow(/Kein Konto/);
  });

  it('zählt nach einem neuen Passwort die Fehlversuche davor nicht mehr, auf keinem Weg', async () => {
    const guard = await import('@/lib/auth/login-guard');
    const limits = await import('@/lib/rate-limit');
    const { POST } = await import('@/app/api/auth/login/route');
    const { submitSiteLogin } = await import('@/lib/auth/site-login');
    const email = 'carla@example.com';
    const carla = await users.createUser({ email, name: 'Carla', password: PASSWORD });
    const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
    const guess = async (account = email) => {
      await pause();
      for (let i = 0; i < guard.FAILURES_PER_DAY; i++) limits.recordFailure(guard.failureKeyFor(account));
      await pause();
      expect(await guard.loginLocked(account)).toBe(true);
    };
    const login = async (password: string) =>
      (
        await POST(
          new Request('http://strix.test/api/auth/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email, password }),
          })
        )
      ).status;

    // Eine richtige Anmeldung am Dienst fasst den Zugang nicht an: sonst höbe sie die Sperre auf.
    await guess();
    const changedAt = await users.passwordChangedAt(email);
    expect(await signIn(email, PASSWORD)).not.toBeNull();
    expect(await users.passwordChangedAt(email)).toBe(changedAt);
    expect(await login(PASSWORD)).toBe(429);

    // Ein anderes Konto setzt es neu. Danach zählen Fehlversuche wieder.
    await users.setPassword(carla.$id, firstId, NEW_PASSWORD);
    expect(await login('Falsches-Passwort-1')).toBe(401);
    expect(await login(NEW_PASSWORD)).toBe(200);
    await guess();
    expect(await login(NEW_PASSWORD)).toBe(429);

    // Der Notweg am Server, und danach die Anmeldung vor einer Website.
    const output = execFileSync(process.execPath, ['bin/strix-admin.mjs', 'reset-password', email], { env: process.env, encoding: 'utf8' });
    const service = {
      id: 'fotos',
      userLock: { users: [carla.$id], groups: [], key: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64') },
    } as never;
    const site = async (password: string) =>
      (await submitSiteLogin(
        new Request('http://fotos.example.com/.strix/anmelden', { method: 'POST', body: new URLSearchParams({ email, password }) }),
        service,
        'fotos.example.com'
      )).status;
    expect(await site(/^ {2}(\S+)$/m.exec(output)![1])).toBe(303);
    await guess();
    expect(await site(PASSWORD)).toBe(429);

    // Ohne Konto bleibt die Sperre, was sie war.
    await guess('niemand@example.com');
    expect(await users.passwordChangedAt('niemand@example.com')).toBeNull();
    await users.deleteUser(carla.$id, firstId);
  });

  it('kennt Konten, die nur auf Websites dürfen', async () => {
    const roles = await import('@/lib/auth/roles');
    const guest = await users.createUser({ email: 'gast@example.com', name: 'Gast', password: PASSWORD, role: 'website' });
    expect(guest.role).toBe('website');
    expect(await roles.roleOf(guest.$id)).toBe('website');
    expect(await roles.roleOf(firstId)).toBe('all');
    expect((await users.checkCredentials(' Gast@example.com', PASSWORD))?.$id).toBe(guest.$id);
    expect(await users.checkCredentials('gast@example.com', 'falsch')).toBeNull();
    expect(await users.checkCredentials('niemand@example.com', PASSWORD)).toBeNull();

    await expect(users.setRole(firstId, firstId, { role: 'website' })).rejects.toThrow(/eigenen Kontos/);
    await expect(users.setPassword(firstId, firstId, NEW_PASSWORD)).rejects.toThrow(/eigene Passwort/);
    await users.setPassword(guest.$id, firstId, NEW_PASSWORD);
    expect(await users.checkCredentials('gast@example.com', PASSWORD)).toBeNull();
    await users.setRole(guest.$id, firstId, { role: 'all' });
    expect(await roles.roleOf(guest.$id)).toBe('all');
    await users.setRole(guest.$id, firstId, { role: 'website' });
    await users.deleteUser(guest.$id, firstId);
    expect([...(await roles.limitedRoles())]).toEqual([]);
  });

  it('lässt immer jemanden übrig, der alles darf, auch wenn zwei gleichzeitig zugreifen', async () => {
    const roles = await import('@/lib/auth/roles');
    const second = await users.createUser({ email: 'zwei@example.com', name: 'Zwei', password: PASSWORD });
    const both = await Promise.allSettled([users.setRole(second.$id, firstId, { role: 'read' }), users.setRole(firstId, second.$id, { role: 'read' })]);
    expect(both.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const loser = (await roles.roleOf(firstId)) === 'all' ? second.$id : firstId;
    const winner = loser === firstId ? second.$id : firstId;
    await expect(users.deleteUser(winner, loser)).rejects.toMatchObject({ status: 403 });
    await expect(users.setRole(winner, loser, { role: 'read' })).rejects.toMatchObject({ status: 403 });
    await users.setRole(loser, winner, { role: 'all' });

    // Ein eben entferntes Konto hat keine Rolle mehr und darf trotzdem nichts.
    const removed = await Promise.allSettled([users.deleteUser(second.$id, firstId), users.deleteUser(firstId, second.$id)]);
    expect(removed.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await users.countUsers()).toBe(1);
    // Wer von beiden zuerst dran war, ist Zufall. Die übrigen Fälle rechnen mit dem, der blieb.
    if (!(await users.getUser(firstId))) firstId = second.$id;
  });

  it('gibt einer Rolle, die sie nicht kennt, so wenig wie möglich', async () => {
    const roles = await import('@/lib/auth/roles');
    await roles.writeRole('aus-der-zukunft', { role: 'superkraft' as never, blocked: false });
    expect(await roles.roleOf('aus-der-zukunft')).toBe('website');
    await roles.clearRole('aus-der-zukunft');
    expect((await roles.limitedRoles()).size).toBe(0);
  });

  it('lässt von einem Konto nichts übrig, dessen Einschränkung sich nicht schreiben ließ', async () => {
    // Ohne Rollenzeile verwaltete es Strix, und „Passwort vergessen“ gäbe ihm ein Passwort.
    const { sql } = await import('@/lib/db/postgres-driver');
    await users.listUsers();
    await sql()`alter table user_roles rename to user_roles_weg`;
    try {
      await expect(
        users.createUser({ email: 'halb@example.com', name: 'Halb', password: PASSWORD, role: 'website' })
      ).rejects.toThrow();
    } finally {
      await sql()`alter table user_roles_weg rename to user_roles`;
    }
    expect(await users.findUserByEmail('halb@example.com')).toBeNull();
  });

  it('liest ein einzelnes Konto so, wie es in der Liste steht', async () => {
    for (const listed of await users.listUsers()) expect(await users.getUser(listed.$id)).toEqual(listed);
    expect(await users.getUser('gibt-es-nicht')).toBeNull();
  });

  it('stellt den Cookie für eine Website nur Erlaubten aus und hängt ihn ans Passwort', async () => {
    const access = await import('@/lib/auth/site-access');
    const key = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
    const guest = await users.createUser({ email: 'gast@example.com', name: 'Gast', password: PASSWORD, role: 'website' });
    const service = { id: 'fotos', userLock: { users: [guest.$id], groups: [], key } } as never;

    const { cookie } = (await access.issueAccess(service, guest.$id))!;
    expect(cookie).toMatch(/^strix_user=\S+\.[0-9a-f]{10}\|\d+\|[0-9a-f]{64}; .*HttpOnly; Secure; SameSite=Lax$/);
    expect(await access.issueAccess(service, firstId)).toBeNull();
    const before = (await access.accessContext()).generations.get(guest.$id);
    await users.setPassword(guest.$id, firstId, NEW_PASSWORD);
    expect((await access.accessContext()).generations.get(guest.$id)).not.toBe(before);

    const ticket = access.issueTicket(guest.$id, 'fotos');
    expect(access.readTicket(ticket, 'fotos')).toBe(guest.$id);
    expect(access.readTicket(ticket, 'wiki')).toBeNull();
    expect(access.readTicket(ticket, 'fotos', Date.now() + 6 * 60_000)).toBeNull();
    expect(access.readTicket(`${ticket}x`, 'fotos')).toBeNull();
    expect(access.readTicket('', 'fotos')).toBeNull();
    await users.deleteUser(guest.$id, firstId);
  });

  it('schickt nach der Anmeldung nur auf dieselbe Website zurück', async () => {
    const { safeReturn } = await import('@/lib/auth/site-access');
    expect(safeReturn('/alben?a=1')).toBe('/alben?a=1');
    for (const bad of ['//boese.example', '/\\boese.example', 'https://boese.example', '', null, '/a\nb', '/.strix/abmelden']) {
      expect(safeReturn(bad), String(bad)).toBe('/');
    }
  });

  it('räumt abgelaufene Sitzungen ab und lässt gültige stehen', async () => {
    const { sql } = await import('@/lib/db/postgres-driver');
    const { pruneAuthTables } = await import('@/lib/db/auth-tables');
    await signIn('zwei@example.com', PASSWORD);
    await signIn('anna@example.com', NEW_PASSWORD);
    const before = await sql()<{ count: number }[]>`select count(*)::int as count from auth_sessions`;
    expect(before[0].count).toBeGreaterThan(0);

    expect(await pruneAuthTables()).toBe(0);
    await sql()`update auth_sessions set expires_at = now() - interval '1 minute'`;
    expect(await pruneAuthTables()).toBe(before[0].count);
  });
});
