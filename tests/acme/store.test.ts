import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dnsAccess, dnsSolver, parseTsigKey } from '@/lib/acme/dns-challenge';
import { createCsr } from '@/lib/acme/csr';
import { tsigKeyFile } from '@/lib/dns/access';
import { cloudflare } from '@/lib/dns/cloudflare';
import { ionos } from '@/lib/dns/ionos';
import { netcup } from '@/lib/dns/netcup';
import type { DnsProvider } from '@/lib/dns/provider';
import { credentialLines, DNS_PROVIDERS, findDnsProvider, zoneAccess } from '@/lib/haproxy/dns-credentials';

/**
 * Was Strix zu Zertifikaten liest und schreibt. Das Format stammt von acme.sh: eine Installation
 * von vor 0.9 bringt es mit, und die Zeilen hier sind die, die acme.sh 3.1.8 geschrieben hat.
 * Ob eine Zertifizierungsstelle die Anträge annimmt, prüft `pnpm acme:verify`.
 */

/** Der ACME-Server: nimmt jedes Konto an, eine neue Adresse nur, solange `refuses` aus ist. */
const acme = vi.hoisted(() => ({ refuses: false, posts: [] as { url: string; payload: Record<string, unknown> }[] }));
vi.mock('@/lib/ssh', () => ({ localExec: async () => ({ code: 0, stdout: '', stderr: '' }) }));
vi.mock('@/lib/acme/http', () => ({
  httpsTransport: async (url: string, init: { body?: string }) => {
    const reply = (status: number, body: object = {}, headers = {}) => ({ status, headers: { 'replay-nonce': 'n', ...headers }, body: JSON.stringify(body) });
    if (url.endsWith('/dir')) return reply(200, { newNonce: `${url}/nonce`, newAccount: `${url}/new`, newOrder: `${url}/order` });
    if (!init.body) return reply(200);
    acme.posts.push({ url, payload: JSON.parse(Buffer.from(JSON.parse(init.body).payload, 'base64url').toString()) });
    if (url.endsWith('/new')) return reply(201, {}, { location: url.replace(/new$/, 'acct/1') });
    return acme.refuses ? reply(500, { type: 'urn:ietf:params:acme:error:serverInternal' }) : reply(200);
  },
}));

/** Der Nameserver der Zone: er zeigt den TXT-Eintrag erst ab `at`. */
const nameserver = vi.hoisted(() => ({ shows: { at: 0, value: '' } }));
vi.mock('node:dns/promises', () => ({
  resolveNs: async () => ['ns1.example.net'],
  resolve4: async () => ['192.0.2.53'],
  Resolver: class {
    setServers() {}
    resolveTxt = async () => (Date.now() >= nameserver.shows.at ? [[nameserver.shows.value]] : []);
  },
}));

type Store = typeof import('@/lib/acme/store');
let store: Store;
let home: string;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-acme-'));
  process.env.STRIX_ACME_HOME = home;
  store = await import('@/lib/acme/store');
});
afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
  delete process.env.STRIX_ACME_HOME;
});

function put(file: string, content: string): void {
  const full = path.join(home, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

describe('Ein Ordner von acme.sh', () => {
  it('wird gelesen, wie er dasteht', () => {
    put(
      'alt.example.org_ecc/alt.example.org.conf',
      "Le_Domain='alt.example.org'\nLe_Alt='www.example.org'\nLe_Webroot='no'\nLe_PreHook=''\nLe_API='https://acme-v02.api.letsencrypt.org/directory'\nLe_HTTPPort='8888'\nLe_Keylength='ec-384'\n" +
        "Le_CertCreateTime='1797960521'\nLe_CertCreateTimeStr='2026-12-22T17:28:41Z'\nLe_NextRenewTimeStr='2027-02-21T10:57:16Z'\nLe_NextRenewTime='1803207436'\nLe_DeployHook='haproxy,'\n"
    );
    put('*.example.org_ecc/*.example.org.conf'.replaceAll('*', process.platform === 'win32' ? 'stern' : '*'), "Le_Domain='x'\n");
    put('nie.example.org_ecc/nie.example.org.conf', "Le_Domain='nie.example.org'\nLe_Alt='no'\nLe_Webroot='dns_nsupdate'\nLe_DNSSleep='30'\nLe_Keylength='ec-384'\n");
    put('rsa.example.org/rsa.example.org.conf', "Le_Domain='rsa.example.org'\nLe_Alt='no'\nLe_Webroot='dns_cf'\nLe_Keylength='4096'\nLe_CertCreateTimeStr='2026-12-01T00:00:00Z'\n");
    // Daneben liegt, was kein Zertifikat ist.
    put('account.conf', "SAVED_CF_Token='abc'\n");
    put('dnsapi/dns_cf.sh', '');
    put('acme.sh', '');

    const found = new Map(store.listCertificates().map((cert) => [cert.mainDomain, cert]));
    expect(found.get('alt.example.org')).toMatchObject({
      domains: ['alt.example.org', 'www.example.org'], keyLength: 'ec-384', createdAt: '2026-12-22T17:28:41Z',
      renewAt: '2027-02-21T10:57:16Z', server: 'https://acme-v02.api.letsencrypt.org/directory', hook: null, wait: null,
    });
    expect(found.get('nie.example.org')).toMatchObject({ createdAt: null, hook: 'dns_nsupdate', wait: 30 });
    expect(found.get('rsa.example.org')).toMatchObject({ keyLength: '4096', hook: 'dns_cf', server: 'letsencrypt' });
    expect(found.has('acme.sh')).toBe(false);
    expect(store.renewalDue(found.get('nie.example.org')!)).toBe(false);
    expect(store.renewalDue(found.get('alt.example.org')!, Date.parse('2027-02-20T00:00:00Z'))).toBe(false);
    expect(store.renewalDue(found.get('alt.example.org')!, Date.parse('2027-02-22T00:00:00Z'))).toBe(true);
  });

  it('führt zum selben Konto', () => {
    expect(store.accountDir('https://acme-v02.api.letsencrypt.org/directory')).toBe(path.join(home, 'ca', 'acme-v02.api.letsencrypt.org', 'directory'));
    expect(store.accountDir('https://ca.example.org:9000/acme/acme/directory')).toBe(path.join(home, 'ca', 'ca.example.org', 'acme', 'acme', 'directory'));
    const first = store.openAccount('https://ca.example.org/dir');
    first.save({ url: 'https://ca.example.org/acct/1', email: 'ops@example.org' });
    const again = store.openAccount('https://ca.example.org/dir');
    expect(again.url).toBe('https://ca.example.org/acct/1');
    expect(again.key.equals(first.key)).toBe(true);
    expect(store.anyAccountEmail()).toBe('ops@example.org');
  });
});

describe('Zwei Einträge für eine Domain', () => {
  it('RSA ohne vermerkte Länge bleibt RSA, und es gilt der zuletzt ausgestellte', () => {
    const conf = (at: string, length: string) => `Le_Domain='zwei.example.org'\nLe_Alt='no'\nLe_Webroot='no'\nLe_Keylength='${length}'\nLe_CertCreateTimeStr='${at}'\n`;
    put('zwei.example.org/zwei.example.org.conf', conf('2026-12-20T00:00:00Z', ''));
    put('zwei.example.org_ecc/zwei.example.org.conf', conf('2026-12-01T00:00:00Z', 'ec-384'));
    const cert = store.newestCertificates().get('zwei.example.org')!;
    expect(cert.keyLength).toBe('2048');
    expect(store.certificateDir(cert.mainDomain, cert.keyLength)).toBe(cert.dir);
  });
});

describe('Der TXT-Eintrag eines abgebrochenen Versuchs', () => {
  const access = { provider: 'cloudflare' as const, token: 't' };
  const zone = { id: 'z', name: 'example.org', delegated: true };
  const proof = { domain: 'app.example.org', dnsValue: 'wert' } as never;

  it('gilt weiter und wird danach entfernt', async () => {
    const left = { id: 'r1', type: 'TXT', name: '_acme-challenge.app.example.org', content: '"wert"' } as never;
    const remove = vi.spyOn(cloudflare, 'deleteRecord').mockResolvedValue(undefined);
    vi.spyOn(cloudflare, 'listZones').mockResolvedValue([zone]);
    vi.spyOn(cloudflare, 'createRecord').mockRejectedValue(new Error('steht dort bereits'));
    const list = vi.spyOn(cloudflare, 'listRecords').mockResolvedValue([left]);
    const solver = dnsSolver({ access, wait: 0, log: () => undefined });
    await solver.present([proof]);
    await solver.cleanup([proof]);
    expect(remove.mock.calls.map((call) => call[2])).toEqual([left]);

    list.mockResolvedValue([{ ...(left as object), content: '"fremd"' } as never]);
    await expect(dnsSolver({ access, wait: 0, log: () => undefined }).present([proof])).rejects.toThrow('steht dort bereits');
    vi.restoreAllMocks();
  });
});

describe('Warten, bis der TXT-Eintrag zu sehen ist', () => {
  const proof = { domain: 'app.example.org', dnsValue: 'wert' } as never;
  const present = async (provider: DnsProvider) => {
    vi.spyOn(provider, 'listZones').mockResolvedValue([{ id: 'z', name: 'example.org', delegated: null }]);
    vi.spyOn(provider, 'createRecord').mockResolvedValue({ id: 'r1' } as never);
    const done = dnsSolver({ access: { provider: provider.id, token: 't' }, wait: null, log: () => undefined })
      .present([proof])
      .then(() => 'zu sehen', (err: Error) => err.message);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    return done;
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('dauert bei netcup und IONOS bis zu 15 Minuten, sonst fünf', async () => {
    vi.useFakeTimers();
    for (const provider of [netcup, ionos]) {
      nameserver.shows = { at: Date.now() + 14 * 60_000, value: 'wert' };
      expect(await present(provider), provider.id).toBe('zu sehen');
    }
    nameserver.shows = { at: Date.now() + 14 * 60_000, value: 'wert' };
    expect(await present(cloudflare)).toContain('nach 300 Sekunden noch nicht');
  });
});

describe('Die Zeilen', () => {
  it('nimmt Anführungszeichen und verpackte Werte', () => {
    const conf = store.parseConf(`A='x'\nB="y"\nC=z\nD='__ACME_BASE64__START_${Buffer.from("a'b").toString('base64')}__ACME_BASE64__END_'\nE='it'\\''s'\n#F='nein'\n`);
    expect(Object.fromEntries(conf)).toEqual({ A: 'x', B: 'y', C: 'z', D: "a'b", E: "it's" });
  });

  it('ändert nur, was genannt ist', () => {
    const text = store.patchConf("A='1'\nLe_DeployHook='haproxy,'\nB='2'\n", { A: null, B: "it's", C: '3' });
    expect(text).toBe("Le_DeployHook='haproxy,'\nB='it'\\''s'\nC='3'\n");
    expect(() => store.patchConf('', { A: 'x\ny' })).toThrow();
  });
});

describe('Erneuerung', () => {
  it('nach zwei Dritteln der Laufzeit, auch bei kurzen Zertifikaten', () => {
    const at = (days: number) => store.renewalTime({ validFrom: 'Jan  1 00:00:00 2027 GMT', validTo: new Date(Date.UTC(2027, 0, 1 + days)).toUTCString() }).toISOString();
    expect(at(90)).toBe('2027-03-02T00:00:00.000Z');
    expect(at(6)).toBe('2027-01-05T00:00:00.000Z');
  });

  it('nimmt keinen Namen, der aus dem Ordner hinausführt', () => {
    expect(() => store.certificateDir('../boese', 'ec-384')).toThrow();
    expect(() => store.certificateDir('a..b', 'ec-384')).toThrow();
    expect(store.certificateDir('*.example.org', 'ec-384')).toBe(path.join(home, '*.example.org_ecc'));
    expect(store.certificateDir('a.example.org', '2048')).toBe(path.join(home, 'a.example.org'));
  });
});

describe('DNS-Zugänge', () => {
  const conf = (lines: string[]) => store.parseConf(lines.join('\n'));
  const values: Record<string, Record<string, string>> = {
    dns_cf: { CF_Token: 'cf-token' },
    dns_hetznercloud: { HETZNER_TOKEN: 'hetzner-token' },
    dns_nsupdate: { NSUPDATE_SERVER: 'ns1.example.org', NSUPDATE_SERVER_PORT: '', TSIG_NAME: 'strix', TSIG_ALGORITHM: 'hmac-sha512', TSIG_SECRET: 'c2VjcmV0LXNlY3JldC1zZWNyZXQ=' },
    dns_infoblox: { Infoblox_Server: 'grid.example.org', Infoblox_User: 'strix', Infoblox_Password: 'a:b!c', Infoblox_View: '', Infoblox_WAPI: '2.12', Infoblox_CA: '' },
    dns_ionos: { IONOS_PREFIX: 'prefix', IONOS_SECRET: 'geheim' },
    dns_netcup: { NC_CID: '12345', NC_Apikey: 'key', NC_Apipw: 'pa"ss$1' },
    dns_inwx: { INWX_User: 'strix', INWX_Password: 'pa&ss|1', INWX_Shared_Secret: '' },
    dns_desec: { DEDYN_TOKEN: 'desec-token' },
    dns_ovh: { OVH_END_POINT: '', OVH_AK: 'ak', OVH_AS: 'as', OVH_CK: 'ck' },
    dns_aws: { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: 'a/b+c=' },
    dns_azure: { AZUREDNS_SUBSCRIPTIONID: 'sub', AZUREDNS_TENANTID: 'tenant', AZUREDNS_APPID: 'app', AZUREDNS_CLIENTSECRET: 'x~y.z' },
    dns_dgon: { DO_API_KEY: 'do-token' },
  };

  it('liest von jedem Anbieter zurück, was das Formular ablegt', () => {
    for (const { hook } of DNS_PROVIDERS) {
      const lines = credentialLines({ hook, values: values[hook], remove: false });
      const key = tsigKeyFile({ keyName: 'strix', algorithm: 'hmac-sha512', secret: values.dns_nsupdate.TSIG_SECRET });
      const access = dnsAccess(hook, conf(lines), (file) => (file.endsWith('.key') ? key : null));
      expect(access, hook).not.toBeNull();
      // Unter „DNS“ und für Zertifikate ist es derselbe Text: damit öffnet derselbe Anbieter.
      if (hook !== 'dns_nsupdate' && hook !== 'dns_infoblox') {
        expect(access!.token, hook).toBe(zoneAccess(findDnsProvider(hook)!, values[hook]));
      }
      expect(dnsAccess(hook, conf([]), () => null), `${hook} ohne Angaben`).toBeNull();
      if (hook === 'dns_infoblox') expect(JSON.parse(access!.token)).toMatchObject({ username: 'strix', password: 'a:b!c', wapiVersion: '2.12', view: 'default' });
      if (hook === 'dns_nsupdate') expect(JSON.parse(access!.token)).toMatchObject({ server: 'ns1.example.org', port: 53, algorithm: 'hmac-sha512' });
    }
    expect(dnsAccess('dns_gandi', conf(["SAVED_GANDI='x'"]), () => null)).toBeNull();
  });

  it('versteht eine Schlüsseldatei nur ganz', () => {
    expect(parseTsigKey('key "k" { algorithm hmac-sha256; secret "YWJj"; };')).toEqual({ keyName: 'k', algorithm: 'hmac-sha256', secret: 'YWJj' });
    expect(parseTsigKey('key "k" { secret "YWJj"; };')).toBeNull();
  });
});

describe('Der Antrag', () => {
  it.each(['ec', 'rsa'])('ist für openssl gültig und nennt alle Domains (%s)', (kind) => {
    const pair = kind === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-384' }) : generateKeyPairSync('rsa', { modulusLength: 2048 });
    const file = path.join(home, `${kind}.csr`);
    fs.writeFileSync(file, createCsr(['*.example.org', 'example.org'], pair.privateKey, pair.publicKey));
    let text: string;
    try {
      text = execFileSync('openssl', ['req', '-in', file, '-inform', 'DER', '-noout', '-text', '-verify'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return; // Ohne openssl prüft das `pnpm acme:verify`.
      throw err;
    }
    expect(text).toContain('DNS:*.example.org, DNS:example.org');
    expect(text).toMatch(kind === 'ec' ? /ecdsa-with-SHA384/ : /sha256WithRSAEncryption/);
  });
});

describe('Die E-Mail-Adresse am ACME-Konto', () => {
  const SERVER = 'https://konto.example.org/dir';
  const remembered = () => store.openAccount(SERVER).email;

  it('gilt erst als gemeldet, wenn der eingestellte Server sie angenommen hat', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { ensureAcme, registerAcmeAccount } = await import('@/lib/acme');
    expect(await ensureAcme('alt@example.org', SERVER)).toMatchObject({ ok: true });
    expect(remembered()).toBe('alt@example.org');

    acme.refuses = true;
    expect(await ensureAcme('neu@example.org', SERVER)).toMatchObject({ ok: true });
    expect(remembered()).toBe('alt@example.org');
    expect(warn).toHaveBeenCalled();

    acme.refuses = false;
    acme.posts.length = 0;
    await ensureAcme('neu@example.org', SERVER);
    expect(acme.posts).toEqual([{ url: `${SERVER}/acct/1`, payload: { contact: ['mailto:neu@example.org'] } }]);
    expect(remembered()).toBe('neu@example.org');

    acme.posts.length = 0;
    await ensureAcme('neu@example.org', SERVER);
    expect(acme.posts).toEqual([]);

    // Neu angemeldet wird mit demselben Schlüssel: der Server nennt das alte Konto und lässt dessen Adresse stehen.
    await registerAcmeAccount(SERVER, 'dritte@example.org', null);
    expect(acme.posts.at(-1)).toEqual({ url: `${SERVER}/acct/1`, payload: { contact: ['mailto:dritte@example.org'] } });
    expect(remembered()).toBe('dritte@example.org');
    warn.mockRestore();
  });
});
