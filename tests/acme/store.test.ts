import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dnsAccess, parseTsigKey, zoneFor } from '@/lib/acme/dns-challenge';
import { createCsr } from '@/lib/acme/csr';
import { tsigKeyFile } from '@/lib/dns/access';
import { credentialLines, DNS_PROVIDERS } from '@/lib/haproxy/dns-credentials';

/**
 * Was Strix zu Zertifikaten liest und schreibt. Das Format stammt von acme.sh: eine Installation
 * von vor 0.9 bringt es mit, und die Zeilen hier sind die, die acme.sh 3.1.8 geschrieben hat.
 * Ob eine Zertifizierungsstelle die Anträge annimmt, prüft `pnpm acme:verify`.
 */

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
  };

  it('liest von jedem Anbieter zurück, was das Formular ablegt', () => {
    for (const { hook } of DNS_PROVIDERS) {
      const lines = credentialLines({ hook, values: values[hook], remove: false });
      const key = tsigKeyFile({ keyName: 'strix', algorithm: 'hmac-sha512', secret: values.dns_nsupdate.TSIG_SECRET });
      const access = dnsAccess(hook, conf(lines), (file) => (file.endsWith('.key') ? key : null));
      expect(access, hook).not.toBeNull();
      expect(dnsAccess(hook, conf([]), () => null), `${hook} ohne Angaben`).toBeNull();
      if (hook === 'dns_infoblox') expect(JSON.parse(access!.token)).toMatchObject({ username: 'strix', password: 'a:b!c', wapiVersion: '2.12', view: 'default' });
      if (hook === 'dns_nsupdate') expect(JSON.parse(access!.token)).toMatchObject({ server: 'ns1.example.org', port: 53, algorithm: 'hmac-sha512' });
    }
    expect(dnsAccess('dns_ovh', conf(["SAVED_OVH='x'"]), () => null)).toBeNull();
  });

  it('versteht eine Schlüsseldatei nur ganz', () => {
    expect(parseTsigKey('key "k" { algorithm hmac-sha256; secret "YWJj"; };')).toEqual({ keyName: 'k', algorithm: 'hmac-sha256', secret: 'YWJj' });
    expect(parseTsigKey('key "k" { secret "YWJj"; };')).toBeNull();
  });

  it('findet die engste Zone', () => {
    const zones = ['example.org', 'sub.example.org', 'ample.org'].map((name) => ({ id: name, name }));
    expect(zoneFor(zones, 'a.sub.example.org')?.name).toBe('sub.example.org');
    expect(zoneFor(zones, 'example.org')?.name).toBe('example.org');
    expect(zoneFor(zones, 'fremd.example')).toBeNull();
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
