import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addScope, addService, type CreateServiceInput } from '@/lib/haproxy/config';
import { parsePortalMap } from '@/lib/haproxy/portal';
import { addStream, replaceStream } from '@/lib/haproxy/streams';
import type { PortalGrant } from '@/lib/types';
import { announceSkip, createTestSchema, dropTestSchema, TEST_DATABASE_URL } from '../helpers/test-database';

/**
 * Das Captive Portal von der Anmeldung bis zur Liste neben `haproxy.cfg`, gegen eine echte Datenbank.
 * HAProxy selbst ist hier ein Zettel, auf dem steht, was es gesagt bekam. Was es daraus macht, prüft
 * `pnpm haproxy:verify-portal`.
 */

const world = vi.hoisted(() => ({ dir: '', asked: [] as string[], silent: false, sessions: '' }));
/** `/etc/haproxy` liegt im Test in einem eigenen Ordner. */
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const at = (file: unknown) => (typeof file === 'string' && file.startsWith('/etc/haproxy') ? world.dir + file.slice('/etc/haproxy'.length) : file) as string;
  const moved = {
    ...real,
    readFile: (file: string, ...rest: [never]) => real.readFile(at(file), ...rest),
    writeFile: (file: string, ...rest: [never]) => real.writeFile(at(file), ...rest),
    mkdir: (file: string, ...rest: [never]) => real.mkdir(at(file), ...rest),
    rename: (from: string, to: string) => real.rename(at(from), at(to)),
  };
  return { ...moved, default: moved };
});
vi.mock('@/lib/haproxy/stats-ask', () => ({
  askHaproxy: async (command: string) => {
    if (world.silent) return null;
    world.asked.push(command);
    if (command.startsWith('prepare map')) return 'New version created: 7\n';
    return command === 'show sess' ? world.sessions : '\n';
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));

const SCHEMA = `strix_test_portal_${process.pid}`;
const PASSWORD = 'Erstes-Passwort-1';
const HOST = 'vpn.example.org';
const HOME = '198.51.100.7';

const service = (id: string, patch: Partial<CreateServiceInput>): CreateServiceInput => ({
  scope: 'TEST', id, domains: [`${id}.example.org`], servers: [{ name: '', target: '10.0.0.5:80', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false,
  backendTls: 'off', ...patch,
});

const suite = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) announceSkip('tests/portal/portal-flow');

suite('Captive Portal', () => {
  let users: typeof import('@/lib/auth/users');
  let groups: typeof import('@/lib/auth/group-actions');
  let login: typeof import('@/lib/auth/site-login');
  let access: typeof import('@/lib/auth/site-access');
  let page: typeof import('@/lib/portal/page');
  let grants: typeof import('@/lib/portal/grants');
  let sync: typeof import('@/lib/portal/sync');
  let db: typeof import('@/lib/db');
  let ada: string;
  let ben: string;
  let team: string;
  const actor = () => ({ userId: ada, userEmail: 'ada@example.org' });

  const write = (portal: Partial<CreateServiceInput> = {}) => {
    let text = addScope('frontend https_in\n    bind :443\n\n    # Globale HTTPS-Settings\n    option forwardfor\n\n', 'TEST');
    text = addService(text, service('vpn', { domains: [HOST, 'vpn-v4.example.org', 'vpn-v6.example.org'], portalPage: true, servers: [{ name: '', target: '127.0.0.1:7080', weight: null }], ...portal }));
    text = addService(text, service('wiki', { lockedDomains: ['wiki.example.org'], allowedIps: [], portal: { users: [], groups: [team] } }));
    text = addStream(text, { scope: 'TEST', id: 'tcp_2222', name: 'SSH', port: 2222, servers: [{ name: '', target: '10.0.0.5:22', weight: null }], balance: null, check: false, allowedSources: ['192.0.2.1'], portal: { users: [ada], groups: [] } });
    fs.writeFileSync(path.join(world.dir, 'haproxy.cfg'), text);
  };
  const map = (id: string) => parsePortalMap(fs.existsSync(path.join(world.dir, 'strix-portal', `${id}.map`)) ? fs.readFileSync(path.join(world.dir, 'strix-portal', `${id}.map`), 'utf8') : '');
  const all = () => db.listAll<PortalGrant>(db.COLLECTIONS.PORTAL_GRANTS);

  const request = (url: string, { ip = HOME, cookie = '', headers = {}, ...init }: { ip?: string; cookie?: string; headers?: Record<string, string>; method?: string; body?: BodyInit } = {}) =>
    new Request(url, { ...init, headers: { 'x-strix-remote-addr': '127.0.0.1', 'x-forwarded-for': `203.0.113.99, ${ip}`, 'sec-fetch-site': 'same-origin', ...(cookie ? { cookie } : {}), ...headers } });
  const site = async () => (await access.loginSite(HOST))!;
  const signIn = async (email = 'ada@example.org', options: Parameters<typeof request>[1] = {}) =>
    login.submitSiteLogin(
      request(`https://${HOST}/.strix/anmelden`, { method: 'POST', body: new URLSearchParams({ email, password: PASSWORD }).toString(), ...options, headers: { 'content-type': 'application/x-www-form-urlencoded', ...options.headers } }),
      await site(),
      HOST
    );
  const cookieOf = (response: Response) => response.headers.getSetCookie().find((line) => line.startsWith('strix_portal='))!.split(';')[0];
  const renew = (cookie: string, ip = HOME) =>
    page.portalState(request(`https://${HOST}/.strix/portal`, { method: 'POST', body: 'renew', cookie, ip, headers: { 'content-length': '5' } }), HOST).then((res) => res.json());

  beforeAll(async () => {
    world.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-portal-'));
    process.env.STRIX_DATA_DIR = world.dir;
    await createTestSchema(SCHEMA);
    await (await import('@/lib/db/auth-tables')).ensureAuthTables();
    [users, groups, login, access, page, grants, sync, db] = await Promise.all([
      import('@/lib/auth/users'), import('@/lib/auth/group-actions'), import('@/lib/auth/site-login'), import('@/lib/auth/site-access'),
      import('@/lib/portal/page'), import('@/lib/portal/grants'), import('@/lib/portal/sync'), import('@/lib/db'),
    ]);
    ada = (await users.createUser({ email: 'ada@example.org', name: 'Ada', password: PASSWORD })).$id;
    ben = (await users.createUser({ email: 'ben@example.org', name: 'Ben', password: PASSWORD, role: 'website' })).$id;
    team = await groups.createGroup({ name: 'Technik', role: null, members: [ada], claims: [] }, { userId: ada }, actor());
  });

  afterAll(async () => {
    (await import('@/lib/auth/config')).resetAuth();
    await (await import('@/lib/db/postgres-driver')).closeDatabase();
    await dropTestSchema(SCHEMA);
    fs.rmSync(world.dir, { recursive: true, force: true });
    delete process.env.STRIX_DATA_DIR;
  });

  beforeEach(async () => {
    await Promise.all((await all()).map((grant) => grants.endGrant(grant.$id)));
    write();
    world.silent = false;
    world.sessions = '';
    await sync.syncPortal();
    world.asked = [];
  });

  it('schaltet nach der Anmeldung die Adresse frei, überall, wo das Konto zählt, und ohne Neuladen', async () => {
    const response = await signIn();
    expect([response.status, response.headers.get('location')]).toEqual([303, '/']);
    const until = map('tcp_2222').get(HOME)!;
    expect(until - Date.now() / 1000).toBeGreaterThan(59 * 60);
    expect(until - Date.now() / 1000).toBeLessThan(61 * 60);
    expect([...map('wiki').keys()]).toEqual([HOME]);
    expect(world.asked).toContain('commit map @7 /etc/haproxy/strix-portal/tcp_2222.map');
    const html = await (await page.showPortal(request(`https://${HOST}/`, { cookie: cookieOf(response) }), await site(), HOST)).text();
    for (const part of ['Sie sind freigeschaltet', HOME, 'https://wiki.example.org', 'SSH', `${HOST}:2222`]) expect(html).toContain(part);
  });

  it('nimmt IPv6 als /64 und die Adresse nur aus der Verbindung', async () => {
    await signIn('ada@example.org', { ip: '2001:db8:1:2:aaaa::7' });
    expect([...map('tcp_2222').keys()]).toEqual(['2001:db8:1:2::/64']);
    expect(grants.portalAddress('::ffff:198.51.100.7')).toBe(HOME);
    for (const ip of ['127.0.0.1', '::1', 'unknown']) expect(grants.portalAddress(ip)).toBeNull();
  });

  it('schaltet nichts frei, wenn ein fremder Proxy davor steht', async () => {
    const response = await signIn('ada@example.org', { headers: { 'cf-ray': 'x' } });
    expect(response.status).toBe(403);
    expect(await all()).toEqual([]);
  });

  it('lässt ein Konto nicht hinein, für das nichts freigegeben ist', async () => {
    const response = await signIn('ben@example.org');
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('nichts freigegeben');
    expect(await all()).toEqual([]);
  });

  it('nennt durchgereichtes TLS bei seinem eigenen Namen und einen Port unter der Adresse der Portalseite', async () => {
    const file = path.join(world.dir, 'haproxy.cfg');
    fs.writeFileSync(file, addStream(fs.readFileSync(file, 'utf8'), { scope: 'TEST', id: 'tls_mail_example_org', name: '', port: 443, domains: ['mail.example.org'], servers: [{ name: '', target: '10.0.0.6:443', weight: null }], balance: null, check: false, allowedSources: [], portal: { users: [ada], groups: [] } }));
    const { reachableBy } = await import('@/lib/portal/visitor');
    const streams = (await reachableBy(ada, HOST)).filter(({ href }) => href === null);
    expect(streams).toEqual([{ name: 'SSH', note: `${HOST}:2222`, href: null, icon: 'port' }, { name: 'mail.example.org', href: null, icon: 'port' }]);
  });

  it('verlängert erst nach einem Zehntel der Zeit und nimmt eine zweite Adresse dazu', async () => {
    const cookie = cookieOf(await signIn());
    world.asked = [];
    expect((await renew(cookie)).addresses).toHaveLength(1);
    expect(world.asked).toEqual([]);

    const [grant] = await all();
    const soon = new Date(Date.now() + 20 * 60_000).toISOString();
    await db.updateDocument(db.COLLECTIONS.PORTAL_GRANTS, grant.$id, { addresses: [{ ...grant.addresses[0], until: soon }] });
    await sync.syncPortal();
    world.asked = [];
    const answer = await renew(cookie);
    expect(answer.addresses[0].until - Date.now()).toBeGreaterThan(59 * 60_000);
    expect(world.asked.length).toBeGreaterThan(0);

    const v6 = (proof: string, ip: string, host = 'vpn-v6.example.org', origin = `https://${HOST}`) =>
      site().then((service) =>
        page.portalAddressSeen(request(`https://${host}/.strix/adresse`, { method: 'POST', body: proof, ip, headers: { origin, 'sec-fetch-site': 'same-site', 'content-length': '100' } }), service, host)
      );
    const { proof } = answer;
    expect((await (await v6(proof, '2001:db8:1:2::9')).json()).addresses).toHaveLength(2);
    expect([...map('tcp_2222').keys()].sort()).toEqual([HOME, '2001:db8:1:2::/64']);
    // Ein fremder Aufrufer, die falsche Adressfamilie, ein geänderter und ein abgelaufener Nachweis.
    expect((await v6(proof, '2001:db8:9:9::9', 'vpn-v6.example.org', 'https://fremd.example')).status).toBe(404);
    expect((await v6(proof, '203.0.113.5')).status).toBe(400);
    expect((await v6(`${proof}x`, '2001:db8:9:9::9')).status).toBe(400);
    expect((await v6(grants.issueProof(grant.$id, Date.now() - 61_000), '2001:db8:9:9::9')).status).toBe(400);
    expect(map('tcp_2222').size).toBe(2);
  });

  it('endet auf Wunsch sofort und trennt nur, was allein darüber erlaubt war', async () => {
    const cookie = cookieOf(await signIn());
    world.sessions = `0xa1: proto=tcpv4 src=${HOME}:5001 fe=tcp_2222 be=tcp_2222 srv=server1 age=4s\n0xa2: proto=tcpv4 src=192.0.2.1:5002 fe=tcp_2222 be=tcp_2222 srv=server1 age=4s\n`;
    const response = await page.portalState(request(`https://${HOST}/.strix/portal`, { method: 'POST', cookie }), HOST);
    expect(await response.text()).toContain('nicht mehr freigeschaltet');
    expect([map('tcp_2222').size, map('wiki').size]).toEqual([0, 0]);
    expect(world.asked.filter((command) => command.startsWith('shutdown'))).toEqual(['shutdown session 0xa1']);
    expect(await renew(cookie)).toEqual({ ended: true });
  });

  it('kürzt offene Freischaltungen, wenn die Dauer kürzer wird', async () => {
    const { updateSettings } = await import('@/lib/settings');
    await updateSettings({ portalMinutes: 1440 });
    await signIn();
    expect(map('tcp_2222').get(HOME)! - Date.now() / 1000).toBeGreaterThan(23 * 3600);
    await updateSettings({ portalMinutes: 15 });
    await sync.syncPortal();
    expect(map('tcp_2222').get(HOME)! - Date.now() / 1000).toBeLessThanOrEqual(15 * 60);
    expect(map('tcp_2222').get(HOME)! - Date.now() / 1000).toBeGreaterThan(14 * 60);
    // Länger wird dadurch keine.
    await updateSettings({ portalMinutes: 60 });
    await sync.syncPortal();
    expect(map('tcp_2222').get(HOME)! - Date.now() / 1000).toBeLessThanOrEqual(15 * 60);
  });

  it('behält alles, solange die Konfiguration nicht ganz zu lesen ist', async () => {
    const file = path.join(world.dir, 'haproxy.cfg');
    const whole = fs.readFileSync(file, 'utf8');
    await signIn();
    world.asked = [];
    // Eben geleert, halb geschrieben, weg.
    for (const text of ['', whole.slice(0, whole.indexOf('backend vpn') + 5), null]) {
      if (text === null) fs.rmSync(file);
      else fs.writeFileSync(file, text);
      await sync.syncPortal();
      expect(await all()).toHaveLength(1);
      expect(map('tcp_2222').size).toBe(1);
    }
    expect(world.asked).toEqual([]);
    fs.writeFileSync(file, whole);
    await sync.syncPortal();
    expect(await all()).toHaveLength(1);
  });

  it('nimmt von einer fremden Seite keine Anweisung an', async () => {
    const cookie = cookieOf(await signIn());
    const response = await page.portalState(request(`https://${HOST}/.strix/portal`, { method: 'POST', cookie, headers: { 'sec-fetch-site': 'same-site' } }), HOST);
    expect(response.status).toBe(403);
    expect(await all()).toHaveLength(1);
    expect(await renew('strix_portal=x.y')).toEqual({ ended: true });
  });

  it('endet mit einem neuen Passwort, mit der Sperre des Kontos und mit der Mitgliedschaft in der Gruppe', async () => {
    await signIn();
    await groups.changeGroup(team, { name: 'Technik', role: null, members: [ben], claims: [] }, { userId: ada }, actor());
    await sync.syncPortal();
    expect([map('wiki').size, map('tcp_2222').size]).toEqual([0, 1]);

    await users.setPassword(ada, ben, 'Zweites-Passwort-2');
    await sync.syncPortal();
    expect(map('tcp_2222').size).toBe(0);
    expect(await all()).toEqual([]);
    await users.setPassword(ada, ben, PASSWORD);
  });

  it('ist mit ausgeschaltetem Portal für alle zu', async () => {
    await signIn();
    write({ paused: true });
    await sync.syncPortal();
    expect(map('tcp_2222').size).toBe(0);
    expect(await access.loginSite(HOST)).toBeNull();
  });

  it('trennt auch, wenn erst der Vorgang selbst die Listen schreibt', async () => {
    const config = () => fs.readFileSync(path.join(world.dir, 'haproxy.cfg'), 'utf8');
    world.sessions = `0xb1: proto=tcpv4 src=${HOME}:5001 fe=tcp_2222 be=tcp_2222 srv=server1 age=4s\n`;
    const cut = () => world.asked.filter((command) => command.startsWith('shutdown'));
    await signIn();
    write({ paused: true });
    await sync.ensurePortalFiles(config());
    // HAProxy kann die Fassung noch ablehnen: bis dahin geht keine Freischaltung verloren.
    expect(await all()).toHaveLength(1);
    await sync.syncPortal();
    expect(cut()).toEqual(['shutdown session 0xb1']);
    expect(await all()).toEqual([]);

    // Am Eintrag ist niemand mehr ausgewählt, er lässt nur noch die feste Adresse hinein.
    write();
    await signIn();
    world.asked = [];
    fs.writeFileSync(path.join(world.dir, 'haproxy.cfg'), replaceStream(config(), 'tcp_2222', { scope: 'TEST', id: 'tcp_2222', name: 'SSH', port: 2222, servers: [{ name: '', target: '10.0.0.5:22', weight: null }], balance: null, check: false, allowedSources: ['192.0.2.1'], portal: null }));
    await sync.ensurePortalFiles(config());
    await sync.syncPortal();
    expect(cut()).toEqual(['shutdown session 0xb1']);
  });

  it('sieht mit eigener Gestaltung eigen aus, vor einer Website bleibt alles beim Alten', async () => {
    const { loadPortalDesign, savePortalDesign } = await import('@/lib/portal/design-store');
    const { defaultPageDesign } = await import('@/lib/haproxy/page-design');
    const show = async (service: Awaited<ReturnType<typeof site>>, host: string) => (await login.showSiteLogin(request(`https://${host}/.strix/anmelden`), service, host)).text();
    const before = await show(await site(), HOST);
    expect(before).toContain('<link rel="icon" href="data:image/svg+xml,');
    // Größer, als HAProxy eine Seite ausliefern könnte: diese schickt Strix.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><desc>${'x'.repeat(40_000)}</desc></svg>`;
    await savePortalDesign({
      ...defaultPageDesign(), mode: 'designed', colors: { accent: '#aa3300', background: null, text: null }, footer: 'Fragen an die IT',
      logo: { kind: 'custom', mime: 'image/svg+xml', data: Buffer.from(svg).toString('base64') }, lock: { title: 'Fernzugang', subtitle: null, submit: 'Los' },
    });
    expect((await loadPortalDesign()).logo.kind).toBe('custom');
    const own = await show(await site(), HOST);
    for (const part of ['<h1>Fernzugang</h1>', 'Los</button>', '#aa3300', 'Fragen an die IT']) expect(own).toContain(part);
    expect(own.length).toBeGreaterThan(40_000);
    const wiki = service('wiki', { lockedDomains: ['wiki.example.org'] }) as never;
    expect(await show(wiki, 'wiki.example.org')).not.toContain('Fernzugang');
    await savePortalDesign(defaultPageDesign());
    expect(await show(await site(), HOST)).toBe(before);
  });

  it('bietet zur Auswahl an, was es noch nicht ist, und prüft alles vor dem Schreiben', async () => {
    const { portalCandidates, readAccessPlan } = await import('@/lib/portal/access');
    const { parseHaproxyConfig } = await import('@/lib/haproxy/config');
    const { parseStreams } = await import('@/lib/haproxy/streams');
    let text = fs.readFileSync(path.join(world.dir, 'haproxy.cfg'), 'utf8');
    text = addService(text, service('offen', {}));
    text = addService(text, service('gesperrt', { lockedDomains: ['gesperrt.example.org'], allowedIps: ['192.0.2.1'] }));
    text = addStream(text, { scope: 'TEST', id: 'tcp_5432', name: 'Datenbank', port: 5432, servers: [{ name: '', target: '10.0.0.5:5432', weight: null }], balance: null, check: false, allowedSources: [] });
    const candidates = portalCandidates({ services: parseHaproxyConfig(text), streams: parseStreams(text) }, null);
    expect(candidates.map(({ id, open }) => [id, open])).toEqual([['tcp_5432', true], ['gesperrt', false]]);
    expect(await readAccessPlan({ entries: [] }, candidates)).toBeNull();
    expect(await readAccessPlan({ entries: 'tcp_5432', users: ['ada@example.org'], groups: ['technik'] }, candidates)).toMatchObject({ portalUsers: [ada], portalGroups: [team] });
    await expect(readAccessPlan({ entries: ['tcp_5432'] }, candidates)).rejects.toThrow(/wer über das Captive Portal/);
    await expect(readAccessPlan({ entries: ['offen'], users: [ada] }, candidates)).rejects.toMatchObject({ status: 409 });
  });

  it('beginnt den Weg zum Anbieter nicht von einer fremden Seite aus', async () => {
    const open = async (from: string) =>
      (await login.showSiteLogin(request(`https://${HOST}/.strix/anmelden?anbieter=fremd`, { headers: { 'sec-fetch-site': from } }), await site(), HOST)).status;
    expect(await open('cross-site')).toBe(200);
    expect(await open('same-origin')).toBe(403);
  });

  it('nimmt nur einen Hostnamen als Website', async () => {
    const shop = service('shop', { domains: ['*.kunde.example'], lockedDomains: ['*.kunde.example'], userLock: { users: [ada], groups: [], key: Buffer.alloc(32).toString('base64') } });
    fs.writeFileSync(path.join(world.dir, 'haproxy.cfg'), addService(fs.readFileSync(path.join(world.dir, 'haproxy.cfg'), 'utf8'), shop));
    expect((await access.loginSite('a.kunde.example'))?.id).toBe('shop');
    for (const host of ['evil.example/.kunde.example', 'evil.example\\.kunde.example', 'evil.example#.kunde.example', 'a@b.kunde.example']) expect(await access.loginSite(host)).toBeNull();
  });

  it('schreibt die Liste auch, wenn HAProxy nicht antwortet, und holt es nach', async () => {
    world.silent = true;
    await signIn();
    expect(map('tcp_2222').size).toBe(1);
    world.silent = false;
    await sync.syncPortal();
    expect(world.asked).toContain('commit map @7 /etc/haproxy/strix-portal/tcp_2222.map');
    world.asked = [];
    await sync.syncPortal();
    expect(world.asked).toEqual([]);
  });

  it('legt die Listen einer Fassung an, bevor HAProxy sie prüft', async () => {
    fs.rmSync(path.join(world.dir, 'strix-portal'), { recursive: true });
    await sync.ensurePortalFiles(fs.readFileSync(path.join(world.dir, 'haproxy.cfg'), 'utf8'));
    expect(fs.readdirSync(path.join(world.dir, 'strix-portal')).sort()).toEqual(['tcp_2222.map', 'wiki.map']);
  });
});
