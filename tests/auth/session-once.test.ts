import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';
import { oncePerRequest, sessionsChanged } from '@/lib/auth/session-cache';

/**
 * Die Sitzung wird je Anfrage einmal gelesen. Gefährlich wäre daran nur eines: dass nach einer
 * Änderung noch die alte gilt.
 */

const request = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
// Wie Next: innerhalb einer Anfrage immer dasselbe Objekt.
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => ({
    get: (name: string) => (request.cookies.has(name) ? { value: request.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void request.cookies.set(name, value),
    delete: (name: string) => void request.cookies.delete(name),
  }),
}));

describe('oncePerRequest', () => {
  it('liest je Anfrage einmal, auch gleichzeitig, und je Anfrage neu', async () => {
    const load = vi.fn(async () => 'x');
    const first = {};
    await Promise.all([oncePerRequest(first, load), oncePerRequest(first, load)]);
    await oncePerRequest(first, load);
    expect(load).toHaveBeenCalledTimes(1);
    await oncePerRequest({}, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('merkt sich weder einen Fehler noch etwas von vor einer Änderung', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('weg')).mockResolvedValue('da');
    const key = {};
    await expect(oncePerRequest(key, load)).rejects.toThrow('weg');
    expect(await oncePerRequest(key, load)).toBe('da');
    sessionsChanged();
    await oncePerRequest(key, load);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('nimmt nicht, was vor einer Änderung begonnen und danach fertig wurde', async () => {
    let finish!: (value: string) => void;
    const key = {};
    const early = oncePerRequest(key, () => new Promise<string>((resolve) => (finish = resolve)));
    sessionsChanged();
    finish('alt');
    await early;
    expect(await oncePerRequest(key, async () => 'neu')).toBe('neu');
  });
});

const SCHEMA = `strix_test_session_${process.pid}`;
const PASSWORD = 'Erstes-Passwort-1';
const suite = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) announceSkip('tests/auth/session-once');

suite('getSession in einer Anfrage', () => {
  let session: typeof import('@/lib/session');
  let users: typeof import('@/lib/auth/users');
  let twoFactor: typeof import('@/lib/two-factor');
  let config: typeof import('@/lib/auth/config');
  let anna: string;

  /** Eine neue Anfrage mit einer frischen Sitzung von Anna. */
  async function newRequest(): Promise<void> {
    const signIn = await (await config.auth()).api.signInEmail({ body: { email: 'anna@example.com', password: PASSWORD }, returnHeaders: true });
    request.cookies.clear();
    request.headers = new Headers({ cookie: signIn.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ') });
  }

  beforeAll(async () => {
    await createTestSchema(SCHEMA);
    const { ensureAuthTables } = await import('@/lib/db/auth-tables');
    await ensureAuthTables();
    session = await import('@/lib/session');
    users = await import('@/lib/auth/users');
    twoFactor = await import('@/lib/two-factor');
    config = await import('@/lib/auth/config');
    anna = (await users.createUser({ email: 'anna@example.com', name: 'Anna', password: PASSWORD })).$id;
  }, 60_000);

  afterAll(async () => {
    config.resetAuth();
    const { closeDatabase } = await import('@/lib/db/postgres-driver');
    await closeDatabase();
    await dropTestSchema(SCHEMA);
  });

  it('fragt den Anmeldedienst einmal für CSRF, Sitzung und Token', async () => {
    await newRequest();
    const spy = vi.spyOn((await config.auth()).api, 'getSession');
    const { csrfToken } = await session.getSession();
    await session.requireCsrf(new Request('http://strix.test/', { headers: { 'x-csrf-token': csrfToken } }));
    expect((await session.requireSession(new Request('http://strix/x'))).userId).toBe(anna);
    expect(session.csrfFor(await session.currentSessionToken())).toBe(csrfToken);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('gilt nach dem Beenden der Sitzungen nicht weiter', async () => {
    await newRequest();
    expect((await session.getSession()).userId).toBe(anna);
    await users.endSessions(anna);
    expect((await session.getSession()).userId).toBe('');
    await expect(session.currentSessionToken()).rejects.toThrow('Unauthorized');
  });

  it('folgt der Rolle des Kontos, auch in einer offenen Sitzung, und einem neuen Passwort', async () => {
    const boss = (await users.createUser({ email: 'chefin@example.com', name: 'Chefin', password: PASSWORD })).$id;
    const ask = (method: string, path: string) => session.requireSession(new Request(`http://strix${path}`, { method }));
    await newRequest();
    expect((await session.getSession()).userId).toBe(anna);
    await users.setRole(anna, boss, { role: 'read' });
    await expect(ask('GET', '/api/settings')).resolves.toMatchObject({ access: 'read' });
    await expect(ask('PATCH', '/api/settings')).rejects.toMatchObject({ status: 403 });
    await users.setRole(anna, boss, { role: 'proxy' });
    await expect(ask('PATCH', '/api/haproxy/services/shop')).resolves.toBeTruthy();
    await expect(ask('GET', '/api/users')).rejects.toMatchObject({ status: 403 });
    await users.setRole(anna, boss, { role: 'website' });
    expect((await session.getSession()).userId).toBe('');
    await users.setRole(anna, boss, { role: 'all' });

    await newRequest();
    expect((await session.getSession()).userId).toBe(anna);
    await users.setPassword(anna, 'jemand-anderes', PASSWORD);
    expect((await session.getSession()).userId).toBe('');
  });

  it('folgt dem zweiten Faktor: eingeschaltet, bestätigt, abgeschaltet', async () => {
    await newRequest();
    await twoFactor.store2FASecret(anna, 'JBSWY3DPEHPK3PXP');
    expect((await session.getSession()).twoFactorVerified).toBe(true);
    await twoFactor.enable2FA((await twoFactor.get2FAConfig(anna))!);
    expect((await session.getSession()).twoFactorVerified).toBe(false);
    await expect(session.requireSession(new Request('http://strix/x'))).rejects.toThrow('2FA');
    await twoFactor.set2FACookie(anna, await session.currentSessionToken());
    expect((await session.requireSession(new Request('http://strix/x'))).userId).toBe(anna);
    await twoFactor.clear2FACookie();
    expect((await session.getSession()).twoFactorVerified).toBe(false);
    await twoFactor.remove2FA(anna);
    expect((await session.getSession()).twoFactorVerified).toBe(true);
  });
});
