import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Die tägliche Erneuerung: was fällig ist, mit denselben Angaben, und ein Fehler hält die übrigen nicht auf. */

const issue = vi.hoisted(() => vi.fn());
const deploy = vi.hoisted(() => vi.fn());
vi.mock('@/lib/acme/index', () => ({ issueCertificate: issue }));
vi.mock('@/lib/haproxy/provision', () => ({ deployRenewed: deploy }));
// Wie lange eines gilt, steht im Zertifikat selbst. Hier entscheidet der Name.
vi.mock('@/lib/acme/store', async (original) => ({
  ...(await original<typeof import('@/lib/acme/store')>()),
  certificateLifetime: (cert: { mainDomain: string }) => (cert.mainDomain.startsWith('kurz') ? 1 : 90) * 86_400_000,
}));

let renew: typeof import('@/lib/acme/renew').renewCertificates;
let shortDue: typeof import('@/lib/acme/renew').shortLivedDue;
let home: string;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-renew-'));
  process.env.STRIX_ACME_HOME = home;
  ({ renewCertificates: renew, shortLivedDue: shortDue } = await import('@/lib/acme/renew'));
});
afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
  delete process.env.STRIX_ACME_HOME;
});
beforeEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  issue.mockReset().mockResolvedValue(undefined);
  deploy.mockReset().mockResolvedValue(undefined);
});

function certificate(name: string, renewAt: string, extra: Record<string, string> = {}) {
  fs.mkdirSync(path.join(home, `${name}_ecc`), { recursive: true });
  const conf = { Le_Domain: name, Le_Alt: 'no', Le_Webroot: 'no', Le_API: 'https://ca.example.org/dir', Le_Keylength: 'ec-384', Le_CertCreateTimeStr: '2026-10-01T00:00:00Z', Le_NextRenewTimeStr: renewAt, ...extra };
  fs.writeFileSync(path.join(home, `${name}_ecc`, `${name}.conf`), Object.entries(conf).map(([key, value]) => `${key}='${value}'`).join('\n'));
}
const PAST = '2020-01-01T00:00:00Z';
const FUTURE = '2099-01-01T00:00:00Z';

describe('renewCertificates', () => {
  it('nimmt nur Fälliges, mit denselben Angaben, und lädt einmal neu', async () => {
    certificate('a.example.org', PAST, { Le_Alt: 'www.example.org' });
    certificate('b.example.org', FUTURE);
    certificate('c.example.org', PAST, { Le_Webroot: 'dns_infoblox', Le_DNSSleep: '45' });
    certificate('nie.example.org', PAST, { Le_CertCreateTimeStr: '' });
    const result = await renew();
    expect(result.ok).toBe(true);
    expect(issue.mock.calls.map(([request]) => request)).toEqual([
      { domains: ['a.example.org', 'www.example.org'], server: 'https://ca.example.org/dir', hook: null, wait: null, keyLength: 'ec-384' },
      { domains: ['c.example.org'], server: 'https://ca.example.org/dir', hook: 'dns_infoblox', wait: 45, keyLength: 'ec-384' },
    ]);
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(deploy.mock.calls[0][1]).toEqual(['a.example.org', 'c.example.org']);
  });

  it('macht nach einem Fehler mit den übrigen weiter und nennt ihn', async () => {
    certificate('a.example.org', PAST);
    certificate('b.example.org', PAST);
    issue.mockRejectedValueOnce(new Error('NXDOMAIN'));
    const result = await renew();
    expect(result.ok).toBe(false);
    expect(result.output).toContain('a.example.org: NXDOMAIN');
    expect(deploy.mock.calls[0][1]).toEqual(['b.example.org']);
  });

  it('meldet, wenn HAProxy das neue nicht annimmt, und tut ohne Fälliges nichts', async () => {
    expect(await renew()).toEqual({ ok: true, output: '' });
    expect(deploy).not.toHaveBeenCalled();
    certificate('a.example.org', PAST);
    deploy.mockRejectedValueOnce(new Error('abgelehnt'));
    expect((await renew()).output).toContain('Einsetzen: abgelehnt');
  });

  it('nimmt im stündlichen Lauf nur, was wenige Tage gilt', async () => {
    certificate('lang.example.org', PAST);
    expect(shortDue()).toBe(false);
    certificate('kurz.example.org', PAST);
    expect(shortDue()).toBe(true);
    await renew(true);
    expect(issue.mock.calls.map(([request]) => request.domains)).toEqual([['kurz.example.org']]);
  });

  it('lässt einen Namen weg, den kein Ziel mehr trägt, aber erst, wenn es mit ihm scheitert', async () => {
    const read = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((file: string, ...rest: []) =>
      file === '/etc/haproxy/haproxy.cfg'
        ? 'frontend https_in\n    acl host_b hdr(host),lower -i b.example.org\n    use_backend b if host_b\nbackend b\n    server s1 192.0.2.1:80\n'
        : read(file, ...rest)) as typeof fs.readFileSync);
    try {
      certificate('a.example.org', PAST, { Le_Alt: 'weg.example.org,b.example.org,*.example.org' });
      issue.mockRejectedValueOnce(new Error('NXDOMAIN'));
      const result = await renew();
      expect(result.ok).toBe(true);
      expect(result.output).toContain('ohne weg.example.org');
      expect(issue.mock.calls.map(([request]) => request.domains)).toEqual([
        ['a.example.org', 'weg.example.org', 'b.example.org', '*.example.org'],
        ['a.example.org', 'b.example.org', '*.example.org'],
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it('setzt noch einmal ein, was ausgestellt ist und HAProxy fehlt, obwohl ein Ziel es braucht', async () => {
    const read = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((file: string, ...rest: []) =>
      file === '/etc/haproxy/haproxy.cfg'
        ? 'frontend https_in\n    acl host_k hdr(host),lower -i kurz.example.org\n    use_backend k if host_k\nbackend k\n    server s1 192.0.2.1:80\n'
        : read(file, ...rest)) as typeof fs.readFileSync);
    try {
      certificate('kurz.example.org', FUTURE);
      certificate('kurz-unbenutzt.example.net', FUTURE);
      // Auch der stündliche Lauf: ein Zertifikat für 24 Stunden wartet nicht auf die Nacht.
      expect(shortDue()).toBe(true);
      expect((await renew(true)).ok).toBe(true);
      expect(issue).not.toHaveBeenCalled();
      expect(deploy.mock.calls[0][1]).toEqual(['kurz.example.org']);
    } finally {
      spy.mockRestore();
    }
  });
});
