import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';
import type { SyncData } from '@/lib/sync/data';

/**
 * Der Datenteil gegen ein echtes Postgres: einsammeln (`data-collect.ts`) und
 * auf einem Knoten einsetzen, dessen Datenbank anders aussieht
 * (`data-apply.ts`, `lib/db/account-rows.ts`).
 *
 * Beide Rollen spielt dieselbe Datenbank: erst der Stand eines Hauptknotens,
 * dann wird sie zu dem verändert, was ein Folgeknoten vor dem Abgleich hat,
 * und der Stand kommt zurück. Ob die Anmeldung das Ergebnis annimmt, zeigt
 * erst der Anmeldedienst selbst.
 *
 * Die Fälle bauen aufeinander auf und teilen sich die Datenbank.
 */

const SCHEMA = `strix_test_syncdata_${process.pid}`;
const PASSWORD = 'Erstes-Passwort-1';
const NEW_PASSWORD = 'Zweites-Passwort-2';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const CHANNEL_ACCESS = JSON.stringify({ token: `123456789:${'A'.repeat(35)}`, chatId: '-100123' });

const suite = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) announceSkip('tests/sync/data-apply');

type Db = typeof import('@/lib/db');
type Driver = typeof import('@/lib/db/postgres-driver');

let db: Db;
let driver: Driver;
let users: typeof import('@/lib/auth/users');
let config: typeof import('@/lib/auth/config');
let collect: typeof import('@/lib/sync/data-collect');
let apply: typeof import('@/lib/sync/data-apply');
let data: typeof import('@/lib/sync/data');
let crypto: typeof import('@/lib/crypto');
let settings: typeof import('@/lib/settings');
let store: typeof import('@/lib/sync/store');
let types: typeof import('@/lib/types');
let dataDir: string;

/** Der Stand des Hauptknotens, wie er im Paket steht. */
let primary: SyncData;
let ada: string;
let ben: string;

async function signIn(email: string, password: string) {
  const instance = await config.auth();
  return instance.api.signInEmail({ body: { email, password }, returnHeaders: true }).catch(() => null);
}

async function sessionsOf(userId: string): Promise<number> {
  const rows = await driver.sql()`select count(*)::int as count from auth_sessions where user_id = ${userId}`;
  return Number(rows[0].count);
}

async function snapshot(): Promise<SyncData> {
  return await collect.collectData();
}

suite('der Datenteil gegen Postgres', () => {
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-syncdata-'));
    process.env.STRIX_DATA_DIR = dataDir;
    await createTestSchema(SCHEMA);

    const { ensureAuthTables } = await import('@/lib/db/auth-tables');
    await ensureAuthTables();
    db = await import('@/lib/db');
    driver = await import('@/lib/db/postgres-driver');
    users = await import('@/lib/auth/users');
    config = await import('@/lib/auth/config');
    collect = await import('@/lib/sync/data-collect');
    apply = await import('@/lib/sync/data-apply');
    data = await import('@/lib/sync/data');
    crypto = await import('@/lib/crypto');
    settings = await import('@/lib/settings');
    store = await import('@/lib/sync/store');
    types = await import('@/lib/types');
  });

  afterAll(async () => {
    config.resetAuth();
    await driver.closeDatabase();
    await dropTestSchema(SCHEMA);
    fs.rmSync(dataDir, { recursive: true, force: true });
    delete process.env.STRIX_DATA_DIR;
  });

  it('sammelt ein, was ein Hauptknoten weitergibt, mit lesbaren Geheimnissen', async () => {
    ada = (await users.createUser({ email: 'ada@example.org', name: 'Ada', password: PASSWORD })).$id;
    ben = (await users.createUser({ email: 'ben@example.org', name: 'Ben', password: PASSWORD, role: 'website' })).$id;
    const twoFactor = await import('@/lib/two-factor');
    await twoFactor.store2FASecret(ada, TOTP_SECRET);
    await twoFactor.enable2FA((await twoFactor.get2FAConfig(ada))!);
    await driver.sql()`
      insert into auth_passkeys (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, aaguid)
      values ('pk-ada', 'Laptop', 'cHVibGlj', ${ada}, 'cred-ada', 3, 'multiDevice', true, 'internal', null)
    `;
    await settings.updateSettings({
      acmeEmail: 'acme@example.org',
      smtpHost: 'mail.example.org',
      smtpPass: 'smtp-geheim',
      mailFrom: 'strix@example.org',
      notifyRecipients: ['ops@example.org'],
      exposure: 'internal',
      autoUpdateTime: '03:30',
    });
    await db.createDocument(types.COLLECTIONS.NOTIFICATION_CHANNELS, {
      name: 'Bereitschaft',
      kind: 'telegram',
      enabled: true,
      events: ['backend_down', 'haproxy_down'],
      access: crypto.encrypt(CHANNEL_ACCESS),
    }, 'chan-1');
    await db.createDocument(
      types.COLLECTIONS.DNS_DELEGATIONS,
      { domain: 'example.com', kind: 'acme-dns', target: 'a1.auth.example.net', server: 'https://auth.example.net', access: crypto.encrypt('acme-dns-zugang') },
      'delegation-1'
    );
    await db.createDocument(types.COLLECTIONS.DNS_ZONES, {
      provider: 'hetzner',
      name: 'example.org',
      zoneId: 'hz-1',
      apiToken: crypto.encrypt('zonen-token'),
      status: 'error',
      lastCheckedAt: '2026-11-25T10:00:00.000Z',
      lastError: 'abgelaufen',
    }, 'zone-1');
    await db.createDocument(types.COLLECTIONS.SERVICE_TOKENS, {
      name: 'deploy',
      tokenHash: 'a'.repeat(64),
      prefix: 'strix_abcdefg',
      description: null,
      createdBy: 'ada@example.org',
      lastUsedAt: '2026-11-25T10:00:00.000Z',
      lastUsedIp: '10.0.0.9',
      revokedAt: null,
      scopes: null,
      areas: null,
      allowedIps: null,
    }, 'tok-1');

    primary = await snapshot();
    expect(primary.accounts.users.map((user) => user.email).sort()).toEqual(['ada@example.org', 'ben@example.org']);
    expect(primary.accounts.users[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(primary.accounts.accounts).toHaveLength(2);
    expect(primary.accounts.accounts.every((account) => account.providerId === 'credential' && account.password)).toBe(true);
    expect(primary.accounts.passkeys).toMatchObject([{ id: 'pk-ada', userId: ada, counter: 3, backedUp: true }]);
    // Im Klartext: der Schlüssel dieses Knotens gilt auf dem anderen nicht.
    expect(primary.accounts.twoFactor).toMatchObject([{ userId: ada, secret: TOTP_SECRET, enabled: true }]);
    expect(primary.accounts.twoFactor[0].recoveryCodes).toHaveLength(10);
    expect(primary.settings).toMatchObject({ acmeEmail: 'acme@example.org', smtpPass: 'smtp-geheim', exposure: 'internal' });
    expect(primary.settings).not.toHaveProperty('autoUpdateTime');
    expect(primary.channels).toEqual([
      { id: 'chan-1', name: 'Bereitschaft', kind: 'telegram', enabled: true, events: ['backend_down', 'haproxy_down'], access: CHANNEL_ACCESS },
    ]);
    expect(primary.dnsZones).toEqual([{ id: 'zone-1', provider: 'hetzner', name: 'example.org', zoneId: 'hz-1', access: 'zonen-token' }]);
    expect(primary.serviceTokens).toMatchObject([{ id: 'tok-1', name: 'deploy', tokenHash: 'a'.repeat(64) }]);
    expect(primary.serviceTokens[0]).not.toHaveProperty('lastUsedAt');
    // Was im Paket steht, nimmt die Prüfung des Folgeknotens an.
    expect(data.parseSyncData(JSON.parse(JSON.stringify(primary)))).toEqual(primary);
  });

  it('liest denselben Fingerabdruck, solange sich nichts geändert hat, auch nach einer Anmeldung', async () => {
    const before = await collect.localDataFingerprint();
    expect(await signIn('ada@example.org', PASSWORD)).not.toBeNull();
    expect(await signIn('ben@example.org', PASSWORD)).not.toBeNull();
    await users.recordLogin(ada);
    // Wie zuletzt etwas an einem Kanal ankam, führt jeder Knoten für sich.
    const state = await import('@/lib/notifications/state');
    await state.recordChannelDelivery('chan-1', { at: new Date().toISOString(), ok: true, kind: 'test', error: null });
    await db.updateDocument(types.COLLECTIONS.SERVICE_TOKENS, 'tok-1', { lastUsedAt: new Date().toISOString() });
    expect(await collect.localDataFingerprint()).toBe(before);
    expect(before).toBe(data.dataFingerprint(primary));
  });

  it('setzt den Stand auf einem Knoten ein, dessen Datenbank anders aussieht', async () => {
    // Was ein Folgeknoten vor dem Abgleich hat: ein eigenes Konto, andere Einstellungen, nichts vom Rest.
    const local = (await users.createUser({ email: 'lokal@example.org', name: 'Lokal', password: PASSWORD })).$id;
    expect(await signIn('lokal@example.org', PASSWORD)).not.toBeNull();
    await users.recordLogin(local);
    const twoFactor = await import('@/lib/two-factor');
    await twoFactor.remove2FA(ada);
    await twoFactor.store2FASecret(local, 'KRSXG5CTMVRXEZLU');
    await driver.sql()`update auth_passkeys set counter = 7 where id = 'pk-ada'`;
    await settings.updateSettings({ exposure: 'public', smtpPass: null, notifyRecipients: [] });
    await db.updateDocument(types.COLLECTIONS.NOTIFICATION_CHANNELS, 'chan-1', { enabled: false, access: crypto.encrypt('{"token":"alt"}') });
    await db.createDocument(types.COLLECTIONS.NOTIFICATION_CHANNELS, { name: 'Lokal', kind: 'slack', enabled: true, events: ['haproxy_down'], access: crypto.encrypt('{"url":"https://hooks.example.org/lokal"}') }, 'chan-lokal');
    await db.deleteDocument(types.COLLECTIONS.DNS_DELEGATIONS, 'delegation-1');
    await db.deleteDocument(types.COLLECTIONS.DNS_ZONES, 'zone-1');
    await db.createDocument(types.COLLECTIONS.DNS_ZONES, { provider: 'cloudflare', name: 'example.org', zoneId: 'cf-9', apiToken: crypto.encrypt('alt'), status: 'ok', lastCheckedAt: null, lastError: null }, 'zone-lokal');
    await db.createDocument(types.COLLECTIONS.SERVICE_TOKENS, { name: 'lokal', tokenHash: 'b'.repeat(64), prefix: 'strix_lokal', description: null, createdBy: null, lastUsedAt: null, lastUsedIp: null, revokedAt: null, scopes: null, areas: null, allowedIps: null }, 'tok-lokal');
    expect(await collect.localDataFingerprint()).not.toBe(data.dataFingerprint(primary));

    // Auf dem Hauptknoten hat Ben inzwischen sein Passwort geändert.
    const hash = await (await config.auth()).$context.then((ctx) => ctx.password.hash(NEW_PASSWORD));
    primary.accounts.accounts.find((account) => account.userId === ben)!.password = hash;

    const result = await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))));
    expect(result.steps.filter((step) => !step.ok)).toEqual([]);
    expect(result).toMatchObject({ ok: true });
    expect(result.steps.map((step) => step.label)).toEqual(['Einstellungen übernommen', 'Kanäle übernommen', 'Konten übernommen', 'DNS-Zonen übernommen', 'CNAME-Wege übernommen', 'API-Keys übernommen', 'Aussehen übernommen']);
    expect(result.steps[1].detail).toBe('1 Kanal, 2 geändert');
    expect(result.steps[2].detail).toBe('2 Konten, 1 entfernt, 1 Passwort geändert, 2 zweite Faktoren geändert');

    // Danach trägt die Datenbank genau den Stand des Pakets.
    expect(result.localFingerprint).toBe(data.dataFingerprint(primary));
    expect(await collect.localDataFingerprint()).toBe(data.dataFingerprint(primary));

    // Das Konto, das der Hauptknoten nicht kennt, ist weg, mit allem, was daran hing.
    expect((await users.listUsers()).map((user) => user.email)).toEqual(['ada@example.org', 'ben@example.org']);
    expect(await sessionsOf(local)).toBe(0);
    expect(await signIn('lokal@example.org', PASSWORD)).toBeNull();
    expect(await db.listAll(types.COLLECTIONS.USER_STATE)).toHaveLength(1);
    // Wer blieb, bleibt angemeldet. Wessen Passwort sich geändert hat, nicht.
    expect(await sessionsOf(ada)).toBe(1);
    expect(await sessionsOf(ben)).toBe(0);
    expect(await signIn('ben@example.org', PASSWORD)).toBeNull();
    expect(await signIn('ben@example.org', NEW_PASSWORD)).not.toBeNull();

    // Die Geheimnisse sind mit dem Schlüssel dieses Knotens lesbar.
    const twoFactorRows = await db.listAll<import('@/lib/types').TwoFactorConfig>(types.COLLECTIONS.TWO_FACTOR);
    expect(twoFactorRows).toHaveLength(1);
    expect(crypto.decrypt((await twoFactor.get2FAConfig(ada))!.secret)).toBe(TOTP_SECRET);
    expect(await twoFactor.has2FAEnabled(ada)).toBe(true);
    const saved = await settings.getSettings();
    expect(saved).toMatchObject({ exposure: 'internal', notifyRecipients: ['ops@example.org'], autoUpdateTime: '03:30' });
    expect(crypto.decrypt(saved.smtpPass!)).toBe('smtp-geheim');
    const channels = await db.listAll<import('@/lib/types').NotificationChannel>(types.COLLECTIONS.NOTIFICATION_CHANNELS);
    expect(channels).toMatchObject([{ $id: 'chan-1', name: 'Bereitschaft', kind: 'telegram', enabled: true }]);
    expect(crypto.decrypt(channels[0].access)).toBe(CHANNEL_ACCESS);
    // Mit einem neuen Zugang sagt der alte Zustand nichts mehr.
    const state = await import('@/lib/notifications/state');
    expect(await state.readChannelDelivery('chan-1')).toBeNull();
    const zones = await db.listAll<import('@/lib/types').DnsZone>(types.COLLECTIONS.DNS_ZONES);
    expect(zones).toMatchObject([{ $id: 'zone-1', provider: 'hetzner', zoneId: 'hz-1', status: 'ok', lastError: null }]);
    expect(crypto.decrypt(zones[0].apiToken)).toBe('zonen-token');
    const delegations = await db.listAll<import('@/lib/types').DnsDelegation>(types.COLLECTIONS.DNS_DELEGATIONS);
    expect(delegations).toMatchObject([{ $id: 'delegation-1', domain: 'example.com', target: 'a1.auth.example.net' }]);
    expect(crypto.decrypt(delegations[0].access!)).toBe('acme-dns-zugang');
    const tokens = await db.listAll<import('@/lib/types').ServiceToken>(types.COLLECTIONS.SERVICE_TOKENS);
    // Wann der Key hier zuletzt benutzt wurde, bleibt stehen: das führt jeder Knoten selbst.
    expect(tokens).toMatchObject([{ $id: 'tok-1', name: 'deploy', lastUsedAt: expect.any(String), lastUsedIp: '10.0.0.9' }]);
    // Der Zähler eines Passkeys geht nicht zurück.
    expect((await collect.collectData()).accounts.passkeys[0].counter).toBe(7);
    // Ben ist hier wie dort nur für Websites da.
    expect((await users.listUsers()).map((user) => [user.$id, user.role]).sort()).toEqual([[ada, 'all'], [ben, 'website']].sort());
  });

  it('fasst beim zweiten Mal nichts an', async () => {
    const stamp = async () => ({
      users: (await driver.sql()`select id, updated_at::text from auth_users order by id`).map((row) => row.updated_at),
      accounts: (await driver.sql()`select id, updated_at::text from auth_accounts order by id`).map((row) => row.updated_at),
      channels: (await db.listAll(types.COLLECTIONS.NOTIFICATION_CHANNELS)).map((row) => row.$updatedAt),
      zones: (await db.listAll(types.COLLECTIONS.DNS_ZONES)).map((row) => row.$updatedAt),
      delegations: (await db.listAll(types.COLLECTIONS.DNS_DELEGATIONS)).map((row) => row.$updatedAt),
      tokens: (await db.listAll(types.COLLECTIONS.SERVICE_TOKENS)).map((row) => row.$updatedAt),
      twoFactor: (await db.listAll(types.COLLECTIONS.TWO_FACTOR)).map((row) => row.$updatedAt),
      settings: (await settings.getSettings()).$updatedAt,
    });
    const before = await stamp();
    const sessions = await sessionsOf(ben);
    const result = await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))));
    expect(result.ok).toBe(true);
    expect(result.steps.map((step) => step.detail)).toEqual(['unverändert', '1 Kanal, unverändert', '2 Konten', '1 Zone, unverändert', '1 CNAME-Weg, unverändert', '1 API-Key, unverändert', 'unverändert']);
    expect(await stamp()).toEqual(before);
    expect(await sessionsOf(ben)).toBe(sessions);
  });

  it('übernimmt Anbieter, Verbindungen und Benutzergruppen und nimmt sie wieder weg', async () => {
    const wanted = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    wanted.accounts.providers = [
      {
        id: 'idp-1',
        settings: { name: 'Firma', kind: 'keycloak', issuer: 'https://sso.example.org/realms/firma', clientId: 'strix', enabled: true, autoCreate: false, allowedDomains: [], allowedGroups: [], groupsClaim: 'groups' },
        clientSecret: 'geheim-beim-anbieter',
      },
    ];
    wanted.accounts.identities = [{ id: 'v-1', provider: 'idp-1', userId: ben, subject: 's-1', email: 'ben@example.org', groups: ['technik'] }];
    wanted.accounts.groups = [{ id: 'g-1', group: { name: 'Technik', role: 'read', members: [], claims: [{ provider: 'idp-1', value: 'technik' }] } }];
    const packed = data.parseSyncData(JSON.parse(JSON.stringify(wanted)));
    const first = await apply.applyData(packed);
    expect(first.steps[2]).toMatchObject({ ok: true, detail: '2 Konten, 1 Anbieter geändert, 1 Benutzergruppe geändert, 1 Verbindung zu Anbietern geändert' });
    expect(first.localFingerprint).toBe(data.dataFingerprint(wanted));
    const [provider] = await db.listAll<import('@/lib/types').IdentityProvider>(types.COLLECTIONS.IDENTITY_PROVIDERS);
    expect(provider.clientSecret).not.toContain('geheim');
    expect(crypto.decrypt(provider.clientSecret)).toBe('geheim-beim-anbieter');
    // Die Benutzergruppe wirkt hier wie auf dem Hauptknoten.
    const { roleOf } = await import('@/lib/auth/roles');
    expect(await roleOf(ben)).toBe('read');
    expect((await apply.applyData(packed)).steps[2].detail).toBe('2 Konten');

    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
    expect(await db.listAll(types.COLLECTIONS.USER_IDENTITIES)).toEqual([]);
    expect(await roleOf(ben)).toBe('website');
  });

  it('nimmt das Zeichen einer Sperre mit: ein Cookie von davor gilt auch hier nicht wieder', async () => {
    const { standingOf } = await import('@/lib/auth/site-access');
    const { limitedRoles } = await import('@/lib/auth/roles');
    const before = (await standingOf(ada))!.generation;
    const marked = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    marked.accounts.users.find((user) => user.id === ada)!.blockMark = 'a1b2c3';
    expect((await apply.applyData(marked)).localFingerprint).toBe(data.dataFingerprint(marked));
    expect((await standingOf(ada))!.generation).not.toBe(before);
    expect((await limitedRoles()).has(ada)).toBe(false);
    // Auch ein gesperrtes Konto trägt genau das Zeichen des Hauptknotens oder keines, nie ein eigenes.
    const locked = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    locked.accounts.users.find((user) => user.id === ben)!.blocked = true;
    expect((await apply.applyData(locked)).localFingerprint).toBe(data.dataFingerprint(locked));
    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).localFingerprint).toBe(data.dataFingerprint(primary));
    expect((await standingOf(ada))!.generation).toBe(before);
  });

  it('lässt ein Geheimnis, das der Hauptknoten nicht lesen konnte, auch hier unlesbar', async () => {
    const broken = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    broken.dnsZones[0].access = null;
    broken.channels[0].access = null;
    broken.accounts.twoFactor[0].secret = null;
    expect((await apply.applyData(broken)).ok).toBe(true);
    const twoFactor = await import('@/lib/two-factor');
    // Eingeschaltet und nicht lesbar heißt ausgesperrt, nicht „kein zweiter Faktor".
    expect(await twoFactor.has2FAEnabled(ada)).toBe(true);
    expect((await twoFactor.get2FAConfig(ada))!.secret).toBe('');
    const { tokenOf } = await import('@/lib/dns/store');
    const [zone] = await db.listAll<import('@/lib/types').DnsZone>(types.COLLECTIONS.DNS_ZONES);
    expect(() => tokenOf(zone)).toThrow(/entschlüsseln/);
    expect(await collect.localDataFingerprint()).toBe(data.dataFingerprint(broken));
    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
  });

  it('übernimmt die übrigen Teile, wenn einer scheitert', async () => {
    const half = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    // Die Prüfung der Einstellungen lehnt das ab, wie bei einer Eingabe in der Oberfläche.
    half.settings.smtpHost = 'kein gültiger name';
    half.channels[0].access = '{"token":"kein Token","chatId":"1"}';
    half.serviceTokens[0].description = 'vom Hauptknoten';
    const result = await apply.applyData(half);
    expect(result).toMatchObject({ ok: false });
    expect(result.steps.map((step) => [step.label, step.ok])).toEqual([
      ['Einstellungen übernehmen', false],
      ['Kanäle übernehmen', false],
      ['Konten übernommen', true],
      ['DNS-Zonen übernommen', true],
      ['CNAME-Wege übernommen', true],
      ['API-Keys übernommen', true],
      ['Aussehen übernommen', true],
    ]);
    expect((await settings.getSettings()).smtpHost).toBe('mail.example.org');
    expect((await db.listAll<import('@/lib/types').ServiceToken>(types.COLLECTIONS.SERVICE_TOKENS))[0].description).toBe('vom Hauptknoten');
    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
  });

  it('legt kein Konto mit Passwort an, wenn sein zweiter Faktor nicht anzulegen ist', async () => {
    const more = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    const cleo = { ...more.accounts.users.find((user) => user.id === ada)!, id: 'cleo', email: 'cleo@example.org' };
    more.accounts.users.push(cleo);
    more.accounts.accounts.push({ ...more.accounts.accounts.find((account) => account.userId === ada)!, id: 'acc-cleo', accountId: 'cleo', userId: 'cleo' });
    // Ein Nullbyte nimmt Postgres in einem Dokument nicht an.
    more.accounts.twoFactor.push({ ...more.accounts.twoFactor[0], userId: 'cleo', recoveryCodes: ['\u0000'] });
    expect((await apply.applyData(more)).ok).toBe(false);
    // Sonst käme man mit dem Passwort allein in ein Konto, das auf dem Hauptknoten zwei Schritte verlangt.
    expect((await users.listUsers()).map((user) => user.email)).not.toContain('cleo@example.org');
    expect(await signIn('cleo@example.org', PASSWORD)).toBeNull();
    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
  });

  it('übernimmt das Aussehen samt Bildern, und es gilt gleich im Prozess', async () => {
    const { lookFingerprint } = data;
    const { localLookFingerprint } = await import('@/lib/sync/look-store');
    const branding = await import('@/lib/branding/store');
    const { loadPortalDesign } = await import('@/lib/portal/design-store');
    const { activeDesign } = await import('@/lib/haproxy/page-design');
    const { activeBrand } = await import('@/lib/haproxy/page-brand');
    const { knownMailBranding } = await import('@/lib/mail/installation');
    const logo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 20"></svg>').toString('base64');
    const wanted = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    wanted.look = {
      pages: { ...wanted.look!.pages, mode: 'designed', brand: 'Beispiel' },
      portal: { ...wanted.look!.portal, mode: 'designed', footer: 'Nur für Mitarbeiter' },
      branding: { name: 'Beispiel GmbH', pill: { enabled: false, text: '' }, accent: '#336699' },
      images: { logo: { mime: 'image/svg+xml', data: logo } },
    };
    // Ein Bild, das es nur auf diesem Knoten gab.
    await branding.writeBranding({ name: 'Lokal', pill: { enabled: false, text: '' }, accent: null }, { icon: { mime: 'image/svg+xml', data: logo } });

    const result = await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(wanted))));
    expect(result.steps.at(-1)).toMatchObject({ label: 'Aussehen übernommen', detail: '3 von 3 Teilen geändert' });
    expect(result.localLookFingerprint).toBe(lookFingerprint(wanted.look));
    expect(await localLookFingerprint()).toBe(lookFingerprint(wanted.look));
    expect(await branding.loadBrandingImage('icon')).toBeNull();
    expect(await branding.loadBrandingImage('logo')).toMatchObject({ data: logo });
    expect(await loadPortalDesign()).toMatchObject({ footer: 'Nur für Mitarbeiter' });
    expect(activeDesign()).toMatchObject({ brand: 'Beispiel' });
    expect(activeBrand()).toMatchObject({ name: 'Beispiel GmbH', logo: { data: logo } });
    expect(knownMailBranding()).toMatchObject({ name: 'Beispiel GmbH' });

    // Ein Hauptknoten einer älteren Fassung schickt es nicht: dann bleibt, was hier ist.
    const without = data.parseSyncData(JSON.parse(JSON.stringify(primary)));
    delete without.look;
    const older = await apply.applyData(without);
    expect(older.steps).toHaveLength(6);
    expect(older.localLookFingerprint).toBeNull();
    expect((await branding.loadBranding()).name).toBe('Beispiel GmbH');

    // Und eines, das dieser Knoten nicht annimmt, hält Konten und Einstellungen nicht auf.
    const broken = data.parseSyncData({ ...JSON.parse(JSON.stringify(primary)), look: { pages: { mode: 'neu' } } });
    expect(broken.look).toBeUndefined();
    const half = await apply.applyData(broken);
    expect(half.steps.filter((step) => !step.ok)).toEqual([{ label: 'Aussehen übernehmen', ok: false, detail: expect.stringContaining('Fehlerseiten') }]);

    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
  });

  it('ein API-Key mit langem Namen und langer Beschreibung hält den Abgleich nicht auf', async () => {
    // Beides nimmt die Oberfläche beim Anlegen an.
    await db.updateDocument(types.COLLECTIONS.SERVICE_TOKENS, 'tok-1', { name: 'n'.repeat(255), description: `${'b'.repeat(1999)}😀 und weiter` });
    const collected = await snapshot();
    expect(data.parseSyncData(JSON.parse(JSON.stringify(collected)))).toEqual(collected);
    expect(collected.serviceTokens[0].description).toBe('b'.repeat(1999));
    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
  });

  it('ändert auf einem Folgeknoten nichts, was der Abgleich überträgt', async () => {
    await store.updateSyncSettings({ role: 'replica' });
    const refused = { status: 409, message: expect.stringContaining('Folgeknoten') };
    await expect(users.createUser({ email: 'neu@example.org', name: 'Neu', password: PASSWORD })).rejects.toMatchObject(refused);
    await expect(users.changePassword(ada, PASSWORD, NEW_PASSWORD)).rejects.toMatchObject(refused);
    await expect(users.deleteUser(ben, ada)).rejects.toMatchObject(refused);
    const twoFactor = await import('@/lib/two-factor');
    await expect(twoFactor.remove2FA(ada)).rejects.toMatchObject(refused);
    await expect(twoFactor.replaceRecoveryCodes(ada)).rejects.toMatchObject(refused);
    await expect(settings.updateSettings({ exposure: 'public' })).rejects.toMatchObject(refused);
    await expect(settings.updateSettings({ smtpPass: 'anders' })).rejects.toMatchObject(refused);
    const channels = await import('@/lib/notifications/channels');
    const actor = { userId: ada, userEmail: 'ada@example.org' };
    await expect(channels.createChannel({ kind: 'slack', name: 'x', events: ['haproxy_down'], access: { url: 'https://hooks.example.org/x' } }, actor)).rejects.toMatchObject(refused);
    await expect(channels.changeChannel('chan-1', { enabled: false }, actor)).rejects.toMatchObject(refused);
    await expect(channels.removeChannel('chan-1', actor)).rejects.toMatchObject(refused);
    const { savePortalDesign } = await import('@/lib/portal/design-store');
    const { savePageDesign } = await import('@/lib/haproxy/page-design-store');
    const { saveBranding } = await import('@/lib/branding/store');
    const { look } = primary;
    await expect(savePortalDesign(look!.portal)).rejects.toMatchObject(refused);
    await expect(savePageDesign(look!.pages)).rejects.toMatchObject(refused);
    await expect(saveBranding(look!.branding, {})).rejects.toMatchObject(refused);
    const { connectZone } = await import('@/lib/dns/connect');
    await expect(connectZone({ provider: 'cloudflare', domain: 'example.net', token: 'x' })).rejects.toMatchObject(refused);

    // Was jeder Knoten für sich einstellt, geht weiter, auch wenn ein Formular den Rest unverändert mitschickt.
    const saved = await settings.updateSettings({ autoUpdateTime: '02:15', exposure: 'internal', notifyRecipients: ['ops@example.org'] });
    expect(saved.autoUpdateTime).toBe('02:15');
    await users.setUserLocale(ada, 'en');
    expect(await collect.localDataFingerprint()).toBe(data.dataFingerprint(primary));

    // Der Abgleich selbst schreibt weiter.
    primary.settings.dnsWait = 90;
    expect((await apply.applyData(data.parseSyncData(JSON.parse(JSON.stringify(primary))))).ok).toBe(true);
    expect((await settings.getSettings()).dnsWait).toBe(90);
    await store.updateSyncSettings({ role: 'single' });
  });
});
