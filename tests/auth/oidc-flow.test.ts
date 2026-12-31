import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutboundInit } from '@/lib/outbound';
import type { Finished } from '@/lib/auth/oidc/flow';
import { FakeIdp } from '../helpers/fake-idp';
import { announceSkip, createTestSchema, dropTestSchema, TEST_DATABASE_URL } from '../helpers/test-database';

/**
 * Die Anmeldung über einen Anbieter, vom Knopf bis zum Konto, gegen eine echte Datenbank und einen
 * nachgestellten Anbieter. Gegen einen echten prüft `pnpm oidc:verify`.
 */

const idps = vi.hoisted(() => new Map<string, { answer: (url: string, init: OutboundInit) => Promise<unknown> }>());
vi.mock('@/lib/outbound', () => ({ outbound: (url: string, init: OutboundInit) => idps.get(new URL(url).host)!.answer(url, init) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));

const SCHEMA = `strix_test_oidc_${process.pid}`;
const PASSWORD = 'Erstes-Passwort-1';
const RETURN = 'https://strix.example.org/.strix/rueckkehr';
const SHOP = 'shop.example.org';

const suite = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) announceSkip('tests/auth/oidc-flow');

suite('Anmeldung über einen Anbieter', () => {
  const idp = new FakeIdp('sso.example.org');
  const other = new FakeIdp('fremd.example.net');
  let dataDir: string;
  let adminId: string;
  let provider: string;
  let flow: typeof import('@/lib/auth/oidc/flow');
  let users: typeof import('@/lib/auth/users');
  let providers: typeof import('@/lib/auth/oidc/providers');
  let groups: typeof import('@/lib/auth/group-actions');
  let access: typeof import('@/lib/auth/site-access');
  let roles: typeof import('@/lib/auth/roles');
  const actor = () => ({ userId: adminId, userEmail: 'admin@example.org' });
  const session = () => ({ userId: adminId });

  beforeAll(async () => {
    idps.set('sso.example.org', idp);
    idps.set('fremd.example.net', other);
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-oidc-'));
    process.env.STRIX_DATA_DIR = dataDir;
    await createTestSchema(SCHEMA);
    await (await import('@/lib/db/auth-tables')).ensureAuthTables();
    users = await import('@/lib/auth/users');
    flow = await import('@/lib/auth/oidc/flow');
    providers = await import('@/lib/auth/oidc/providers');
    groups = await import('@/lib/auth/group-actions');
    access = await import('@/lib/auth/site-access');
    roles = await import('@/lib/auth/roles');
    adminId = (await users.createUser({ email: 'admin@example.org', name: 'Admin', password: PASSWORD })).$id;
    provider = await providers.createProvider(
      { name: 'Firma', kind: 'keycloak', issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.secret, autoCreate: true },
      actor()
    );
  });

  afterAll(async () => {
    (await import('@/lib/auth/config')).resetAuth();
    await (await import('@/lib/db/postgres-driver')).closeDatabase();
    await dropTestSchema(SCHEMA);
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.STRIX_DATA_DIR;
  });

  beforeEach(() => {
    Object.assign(idp, { claims: { sub: 's-ada', email: 'ada@example.org', email_verified: true, name: 'Ada', groups: ['tech'] }, forge: {}, userinfo: {}, signWith: null, algorithm: 'RS256', down: false });
  });

  const begin = (attempt: Partial<Parameters<typeof flow.beginLogin>[0]> = {}) => flow.beginLogin({ provider, purpose: 'site', host: SHOP, target: '/warenkorb', ...attempt }, RETURN);
  /** Zurück auf der Website, mit den Cookies dieses Browsers. */
  const arrive = (back: string, cookie: string, host = SHOP) =>
    flow.finishLogin(new Request(back.replace(RETURN, `https://${host}/.strix/anmelden`), { headers: { cookie: cookie.split(';')[0] } }), host, RETURN);
  const login = async (attempt = {}): Promise<Finished> => {
    const { location, cookie } = await begin(attempt);
    return arrive(idp.approve(location), cookie, (attempt as { host?: string }).host);
  };
  const problem = async (promise: Promise<unknown>) => promise.then(() => 'durch', (err: { problem?: string }) => err.problem ?? String(err));

  it('fragt mit PKCE, Nonce und Zettel und erkennt die Person', async () => {
    const { location, cookie } = await begin();
    const params = new URL(location).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ response_type: 'code', client_id: 'strix', redirect_uri: RETURN, code_challenge_method: 'S256', scope: 'openid profile email' });
    expect(params.get('nonce')).toBeTruthy();
    expect(cookie).toMatch(/^strix_oidc_\S+=\S+; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);
    // Der Zettel trägt den PKCE-Schlüssel und steht nur verschlüsselt im Browser.
    expect(decodeURIComponent(cookie)).not.toMatch(/verifier|nonce/);
    const finished = await arrive(idp.approve(location), cookie);
    expect(finished.identity).toEqual({ subject: 's-ada', email: 'ada@example.org', emailVerified: true, name: 'Ada', groups: ['tech'] });
    expect(finished.attempt.target).toBe('/warenkorb');
  });

  it('nimmt eine Antwort nur im Browser, der gefragt hat, auf der Domain, auf der er gefragt hat', async () => {
    const mine = await begin();
    const theirs = await begin();
    expect(await problem(arrive(idp.approve(theirs.location), mine.cookie))).toBe('abgelaufen');
    expect(await problem(arrive(idp.approve(theirs.location), ''))).toBe('abgelaufen');
    expect(await problem(arrive(idp.approve(mine.location), mine.cookie, 'wiki.example.org'))).toBe('abgelaufen');
    const back = idp.approve(mine.location);
    expect(await problem(arrive(back.replace(/state=./, 'state=x'), mine.cookie))).toBe('abgelaufen');
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] });
    expect(await problem(arrive(back, mine.cookie))).toBe('abgelaufen');
    vi.useRealTimers();
  });

  it('löst einen Code einmal ein', async () => {
    const { location, cookie } = await begin();
    const back = idp.approve(location);
    await arrive(back, cookie);
    expect(await problem(arrive(back, cookie))).toBe('anbieter');
  });

  it('erkennt gefälschte und fremde Token', async () => {
    const forged: [string, () => void][] = [
      ['Aussteller', () => (idp.forge = { iss: other.issuer })],
      ['Empfänger', () => (idp.forge = { aud: 'andere-app' })],
      ['zweiter Empfänger', () => (idp.forge = { aud: ['strix', 'andere-app'], azp: 'andere-app' })],
      ['abgelaufen', () => (idp.forge = { exp: Math.floor(Date.now() / 1000) - 120 })],
      ['Nonce', () => (idp.forge = { nonce: 'andere' })],
      ['ohne Kennung', () => (idp.forge = { sub: undefined })],
      ['Unterschrift', () => (idp.signWith = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey)],
      ['ohne Unterschrift', () => (idp.algorithm = 'none')],
      ['HS256', () => (idp.algorithm = 'HS256')],
    ];
    for (const [what, prepare] of forged) {
      Object.assign(idp, { forge: {}, signWith: null, algorithm: 'RS256' });
      prepare();
      expect(await problem(login()), what).toBe('anbieter');
    }
  });

  it('lässt sich keinen Code eines anderen Anbieters unterschieben', async () => {
    const { location, cookie } = await begin();
    const back = new URL(idp.approve(location));
    back.searchParams.set('iss', other.issuer);
    expect(await problem(arrive(back.toString(), cookie))).toBe('anbieter');
  });

  it('merkt einen neuen Schlüssel des Anbieters', async () => {
    await login();
    idp.rotate();
    // Nachgefragt wird höchstens einmal je Minute.
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    expect((await login()).identity.subject).toBe('s-ada');
    vi.useRealTimers();
  });

  it('fragt nach, was nicht im Token steht, und nur beim selben Konto', async () => {
    idp.claims = { sub: 's-ada' };
    idp.userinfo = { sub: 's-ada', email: 'ada@example.org', email_verified: true, groups: ['tech'] };
    expect((await login()).identity).toMatchObject({ email: 'ada@example.org', groups: ['tech'] });
    idp.userinfo = { ...idp.userinfo, sub: 's-ben' };
    expect((await login()).identity.email).toBe('');
  });

  it('schickt von der Rückkehradresse nur an Websites mit Anmeldung und an Strix', async () => {
    const settings = { publicUrl: 'https://strix.example.org' };
    const back = async (attempt: object) => new URL(idp.approve((await begin(attempt)).location));
    const locked = async (host: string) => host === SHOP;
    expect(await flow.returnLocation(await back({}), settings, locked)).toMatch(/^https:\/\/shop\.example\.org\/\.strix\/anmelden\?code=/);
    expect(await flow.returnLocation(await back({ host: 'offen.example.org' }), settings, locked)).toBeNull();
    expect(await flow.returnLocation(await back({ purpose: 'surface', host: 'strix.example.org' }), settings, locked)).toMatch(/^https:\/\/strix\.example\.org\/api\/auth\/oidc\/callback\?/);
    expect(await flow.returnLocation(await back({ purpose: 'surface', host: 'boese.example' }), settings, locked)).toBeNull();
    const tampered = await back({});
    const [body, seal] = tampered.searchParams.get('state')!.split('.');
    const evil = Buffer.from(Buffer.from(body, 'base64url').toString().replace(SHOP, 'boese.example')).toString('base64url');
    tampered.searchParams.set('state', `${evil}.${seal}`);
    expect(await flow.returnLocation(tampered, settings, async () => true)).toBeNull();
    // Was nicht dazugehört, geht nicht mit.
    const extra = await back({});
    extra.searchParams.set('weiter', 'https://boese.example');
    expect(await flow.returnLocation(extra, settings, locked)).not.toContain('boese');
  });

  it('legt ein Konto an, das nur auf Websites darf, und findet es wieder, auch mit neuer Adresse', async () => {
    const first = await flow.signedIn(await login());
    expect(first.outcome).toBe('created');
    const ada = (await users.getUser(first.user.$id))!;
    expect(ada).toMatchObject({ role: 'website', effectiveRole: 'website', hasPassword: false, providers: ['Firma'], blocked: false });
    idp.claims = { ...idp.claims, email: 'ada.neu@example.org' };
    expect(await flow.signedIn(await login())).toMatchObject({ outcome: 'known', user: { $id: ada.$id } });
    expect(await users.findUserByEmail('ada.neu@example.org')).toBeNull();
  });

  it('legt bei zwei Anmeldungen zugleich ein Konto an', async () => {
    idp.claims = { sub: 's-doppelt', email: 'doppelt@example.org', email_verified: true };
    const both = await Promise.all([login(), login()]);
    const made = await Promise.all(both.map((finished) => flow.signedIn(finished)));
    expect(made.map((entry) => entry.outcome).sort()).toEqual(['created', 'known']);
    expect(new Set(made.map((entry) => entry.user.$id)).size).toBe(1);
  });

  it('übernimmt ein bestehendes Konto nur mit bestätigter Adresse, und nie eines, das alles darf', async () => {
    const ben = await users.createUser({ email: 'ben@example.org', name: 'Ben', password: PASSWORD, role: 'read' });
    idp.claims = { sub: 's-ben', email: 'ben@example.org' };
    expect(await problem(login().then(flow.signedIn))).toBe('konto_vorhanden');
    idp.claims = { ...idp.claims, email_verified: true };
    expect(await flow.signedIn(await login())).toMatchObject({ outcome: 'linked', user: { $id: ben.$id } });

    idp.claims = { sub: 's-boese', email: 'admin@example.org', email_verified: true };
    expect(await problem(login().then(flow.signedIn))).toBe('konto_vorhanden');
    // Aus einer angemeldeten Sitzung geht es, aber nicht mit dem Konto eines anderen.
    const link = { purpose: 'link' as const, host: 'strix.example.org', userId: adminId };
    expect((await flow.signedIn(await login(link))).outcome).toBe('linked');
    idp.claims = { sub: 's-ben', email: 'ben@example.org', email_verified: true };
    expect(await problem(login(link).then(flow.signedIn))).toBe('schon_verbunden');
  });

  it('legt ohne bestätigte Adresse kein Konto an und lässt eine neu vergebene nicht ins alte', async () => {
    idp.claims = { sub: 's-chef', email: 'chef@example.org' };
    expect(await problem(login().then(flow.signedIn))).toBe('unbestaetigt');
    expect(await users.findUserByEmail('chef@example.org')).toBeNull();
    // Dieselbe Adresse, beim Anbieter inzwischen jemand anderes.
    idp.claims = { sub: 's-ben-neu', email: 'ben@example.org', email_verified: true };
    expect(await problem(login().then(flow.signedIn))).toBe('konto_vorhanden');
  });

  it('verbindet auch ein gesperrtes Konto mit „Alles“ nicht über die Adresse', async () => {
    const { $id } = await users.createUser({ email: 'zu@example.org', name: 'Zu', password: PASSWORD, role: 'all' });
    await users.setRole($id, adminId, { blocked: true });
    idp.claims = { sub: 's-zu', email: 'zu@example.org', email_verified: true };
    expect(await problem(login().then(flow.signedIn))).toBe('konto_vorhanden');
  });

  it('gibt mit einer Benutzergruppe mehr, sofort und nur so lange der Anbieter sie nennt', async () => {
    const ada = (await users.findUserByEmail('ada@example.org'))!.$id;
    await expect(groups.createGroup({ name: 'Chefs', role: 'all', claims: [{ provider, value: 'tech' }] }, session(), actor())).rejects.toThrow(/Passwort/);
    const id = await groups.createGroup({ name: 'Technik', role: 'proxy', claims: [{ provider, value: 'tech' }] }, session(), actor());
    expect(await roles.roleOf(ada)).toBe('proxy');
    expect((await groups.groupViews())[0]).toMatchObject({ name: 'Technik', allMembers: [ada] });
    // Keine Auskunft heißt nicht „keine Gruppe“.
    idp.claims = { ...idp.claims, groups: undefined, _claim_names: { groups: 'x' } };
    await flow.signedIn(await login());
    expect(await roles.roleOf(ada)).toBe('proxy');
    idp.claims = { sub: 's-ada', email: 'ada@example.org', email_verified: true, groups: ['anders'] };
    await flow.signedIn(await login());
    expect(await roles.roleOf(ada)).toBe('website');
    idp.claims = { ...idp.claims, groups: ['tech'] };
    await flow.signedIn(await login());
    await providers.changeProvider(provider, { enabled: false }, session(), actor());
    expect(await roles.roleOf(ada)).toBe('website');
    expect(await problem(begin())).toBe('anbieter');
    await providers.changeProvider(provider, { enabled: true }, session(), actor());
    expect(await roles.roleOf(ada)).toBe('proxy');
    await groups.changeGroup(id, { role: null }, session(), actor());
    expect(await roles.roleOf(ada)).toBe('website');
  });

  it('öffnet Websites für eine Benutzergruppe und schließt sie mit ihr', async () => {
    const ada = (await users.findUserByEmail('ada@example.org'))!.$id;
    const [group] = await groups.groupViews();
    const key = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
    const service = { id: 'shop', userLock: { users: [], groups: [group.id], key } } as never;
    const given = (await access.issueAccess(service, ada, { external: true }))!;
    expect(given.cookie).toContain('Max-Age=86400;');
    expect(await access.issueAccess(service, adminId)).toBeNull();
    const before = await access.accessContext();
    expect(before.groups.get(group.id)).toEqual([ada]);
    expect(given.cookie).toContain(`=${ada}.${before.generations.get(ada)}|`);

    await users.setRole(ada, adminId, { blocked: true });
    expect(await roles.roleOf(ada)).toBe('blocked');
    expect(await access.issueAccess(service, ada)).toBeNull();
    expect((await access.accessContext()).generations.has(ada)).toBe(false);
    await users.setRole(ada, adminId, { blocked: false });

    await providers.changeProvider(provider, { enabled: false }, session(), actor());
    // Ohne Passwort und ohne Anbieter kommt niemand mehr durch, auch nicht mit altem Cookie.
    expect((await access.accessContext()).generations.has(ada)).toBe(false);
    await providers.changeProvider(provider, { enabled: true }, session(), actor());
  });

  it('lässt immer ein Konto mit Passwort übrig, das alles darf', async () => {
    const ada = (await users.findUserByEmail('ada@example.org'))!.$id;
    await users.setRole(ada, adminId, { role: 'all' });
    // Ada darf alles, hat aber nur den Anbieter: fiele der aus, käme niemand mehr hinein.
    await expect(users.deleteUser(adminId, ada)).rejects.toMatchObject({ status: 409 });
    await expect(users.setRole(adminId, ada, { blocked: true })).rejects.toMatchObject({ status: 409 });
    await users.setRole(ada, adminId, { role: 'website' });
  });

  it('meldet verständlich, woran es liegt', async () => {
    idp.down = true;
    expect(await providers.checkProvider({ issuer: idp.issuer }, adminId)).toMatchObject({ reachable: false, client: null, problem: { params: { host: 'sso.example.org' } } });
    idp.down = false;
    const check = (clientSecret: string) => providers.checkProvider({ issuer: idp.issuer, clientId: 'strix', clientSecret }, adminId);
    expect(await check(idp.secret)).toEqual({ reachable: true, client: 'ok', problem: null });
    expect(await check('falsch')).toMatchObject({ reachable: true, client: 'wrong' });
    expect(await providers.checkProvider({ id: provider, issuer: idp.issuer, clientId: 'strix' }, adminId)).toMatchObject({ client: 'ok' });
    // Das gespeicherte Secret geht nicht an eine andere Adresse.
    other.requests = [];
    expect(await providers.checkProvider({ id: provider, issuer: other.issuer, clientId: 'strix' }, adminId)).toMatchObject({ client: null });
    expect(other.requests).not.toContain('POST /token');
  });

  it('sperrt nur, was gerade gemeint ist, auch wenn zwei zugleich ändern', async () => {
    const { $id } = await users.createUser({ email: 'zwei@example.org', name: 'Zwei', password: PASSWORD, role: 'read' });
    await Promise.all([users.setRole($id, adminId, { blocked: true }), users.setRole($id, adminId, { role: 'proxy' })]);
    expect(await roles.ownRole($id)).toEqual({ role: 'proxy', blocked: true });
  });

  it('beendet mit dem Anbieter auch die Sitzungen, die er für ein Konto mit Passwort eröffnet hat', async () => {
    const auth = await (await import('@/lib/auth/config')).auth();
    const { sql } = await import('@/lib/db/postgres-driver');
    const { unlinkIdentity } = await import('@/lib/auth/oidc/own');
    const open = async () => {
      await sql()`delete from auth_sessions where user_id = ${adminId}`;
      for (const from of [provider, 'ein-anderer']) await auth.api.signInExternal({ body: { userId: adminId, fresh: true, provider: from }, headers: new Headers() });
      await auth.api.signInEmail({ body: { email: 'admin@example.org', password: PASSWORD } });
    };
    const left = async () => (await sql()`select token from auth_sessions where user_id = ${adminId}`).map((row) => String(row.token).startsWith('ext-')).sort();
    // Verbunden ist das Konto seit dem Fall oben. Mit Passwort und über einen anderen Anbieter geht es weiter.
    await open();
    expect(await left()).toEqual([false, true, true]);
    await providers.changeProvider(provider, { enabled: false }, session(), actor());
    expect(await left()).toEqual([false, true]);

    await providers.changeProvider(provider, { enabled: true }, session(), actor());
    await open();
    execFileSync(process.execPath, ['bin/strix-admin.mjs', 'disable-oidc'], { env: process.env });
    expect(await left()).toEqual([false]);

    await providers.changeProvider(provider, { enabled: true }, session(), actor());
    await open();
    const [{ id }] = await sql()`select id from user_identities where data->>'userId' = ${adminId}`;
    await unlinkIdentity(String(id), actor());
    expect(await left()).toEqual([false, true]);
  });

  it('lässt nach einer Sperre keinen alten Cookie wieder gelten', async () => {
    const { $id } = await users.createUser({ email: 'weg@example.org', name: 'Weg', password: PASSWORD, role: 'all' });
    const generation = async () => (await access.standingOf($id))?.generation;
    const first = await generation();
    await users.setRole($id, adminId, { blocked: true });
    expect(await generation()).toBeUndefined();
    await users.setRole($id, adminId, { blocked: false });
    const second = await generation();
    expect(second).toMatch(/^[0-9a-f]{10}$/);
    expect(second).not.toBe(first);
    expect((await access.accessContext()).generations.get($id)).toBe(second);
    // Eine andere Rolle ändert daran nichts, und das Konto zählt nicht als eingeschränkt.
    await users.setRole($id, adminId, { role: 'read' });
    await users.setRole($id, adminId, { role: 'all' });
    expect(await generation()).toBe(second);
    expect((await roles.limitedRoles()).has($id)).toBe(false);
    await users.setRole($id, adminId, { blocked: true });
    await users.setRole($id, adminId, { blocked: false });
    expect(new Set([first, second, await generation()]).size).toBe(3);
    await users.deleteUser($id, adminId);
    expect((await roles.storedRoles()).has($id)).toBe(false);
  });

  it('lässt sich am Server abschalten, ohne die Oberfläche', async () => {
    const ada = (await users.findUserByEmail('ada@example.org'))!.$id;
    await (await import('@/lib/auth/config')).auth().then((auth) => auth.api.signInExternal({ body: { userId: ada, fresh: false, provider }, headers: new Headers() }));
    const { sql } = await import('@/lib/db/postgres-driver');
    const sessions = async () => (await sql()`select 1 from auth_sessions where user_id = ${ada}`).length;
    expect(await sessions()).toBe(1);
    const output = execFileSync(process.execPath, ['bin/strix-admin.mjs', 'disable-oidc'], { env: process.env, encoding: 'utf8' });
    expect(output).toContain('Ausgeschaltet: Firma.');
    expect(await sessions()).toBe(0);
    expect(await (await import('@/lib/auth/groups')).loginProviders()).toEqual([]);
    expect(await problem(begin())).toBe('anbieter');
    expect(execFileSync(process.execPath, ['bin/strix-admin.mjs', 'disable-oidc'], { env: process.env, encoding: 'utf8' })).toContain('kein Anbieter');
    await providers.changeProvider(provider, { enabled: true }, session(), actor());
    expect(await (await import('@/lib/auth/groups')).loginProviders()).toMatchObject([{ name: 'Firma' }]);
  });

  it('gibt das Secret nie heraus und vergisst beim Entfernen alles', async () => {
    expect(JSON.stringify(await providers.providerViews())).not.toContain(idp.secret);
    await providers.removeProvider(provider, actor());
    expect((await groups.groupViews())[0].claims).toEqual([]);
    expect((await users.findUserByEmail('ada@example.org'))).not.toBeNull();
    expect((await users.listUsers()).every((user) => user.providers.length === 0)).toBe(true);
  });
});
