import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SECTION_SEP } from '@/lib/shell';
import { addScope, addService, parseHaproxyConfig, type CreateServiceInput } from '@/lib/haproxy/config';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { BOT_LINE } from '@/lib/haproxy/shield';
import { certificateRequest, pemFileName, type AcmeCertificate } from '@/lib/haproxy/certs';
import type { ChallengeChoice } from '@/lib/haproxy/challenge';
import { WITHOUT_SURFACE_PROTECTION } from '@/lib/haproxy/protected';

/**
 * Ein Zertifikat, das mehrere Ziele benutzen, überlebt, was mit einem davon geschieht.
 *
 * Gegen eine nachgebaute Maschine: Dateien und ausgestellte Zertifikate im Speicher, der Antrag
 * hält nur fest, für welche Namen gefragt wurde.
 */

const machine = vi.hoisted(() => ({
  files: new Map<string, string>(),
  certs: [] as (AcmeCertificate & { dir: string })[],
  expired: new Set<string>(),
  requests: [] as { domains: string[]; hook: string | null; keyLength?: string }[],
  hooks: ['dns_cf'],
  copyFails: false,
  reloadFails: false,
  reloads: 0,
  experimental: [] as string[],
  /** Was `haproxy -c` zum Ordner der Zertifikate sagt. `throws`: die Zeit läuft ab. */
  check: (() => null) as () => string | 'throws' | null,
}));
const CFG = '/etc/haproxy/haproxy.cfg';
const DIR = '/etc/haproxy/certs';
const words = (command: string) => [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((match) => match[1].replace(/'\\''/g, "'"));

vi.mock('@/lib/dns/delegation', () => ({ delegatedDomains: async () => [] }));
vi.mock('@/lib/sync/role', () => ({ assertProxyWritable: async () => undefined, isReplica: async () => false }));
vi.mock('@/lib/haproxy/config-version-store', async (original) => ({
  ...(await original<typeof import('@/lib/haproxy/config-version-store')>()),
  captureConfig: async () => true,
}));
vi.mock('@/lib/settings', async (original) => ({
  ...(await original<typeof import('@/lib/settings')>()),
  getSettings: async () => ({ experimental: machine.experimental, publicUrl: null }),
}));
vi.mock('@/lib/acme', () => ({
  acmeReady: () => true,
  configuredHooks: () => machine.hooks,
  listCertificates: () => machine.certs,
  newestCertificates: () => new Map(machine.certs.map((cert) => [cert.mainDomain, cert])),
  certificateExpired: (cert: AcmeCertificate) => machine.expired.has(cert.mainDomain),
  forgetCertificate: (name: string) => {
    machine.certs = machine.certs.filter((cert) => cert.mainDomain !== name);
  },
  issueCertificate: async (request: { domains: string[]; hook: string | null; keyLength?: string }) => {
    machine.requests.push(request);
    issued(request.domains, request.keyLength);
  },
}));
vi.mock('@/lib/acme/store', async (original) => ({
  ...(await original<typeof import('@/lib/acme/store')>()),
  certificateBundle: (cert: AcmeCertificate) => cert.domains.join(' '),
}));
vi.mock('@/lib/ssh', () => ({
  sshExec: vi.fn(async (_ssh: unknown, command: string) => {
    const { files } = machine;
    const out = (stdout: string, code = 0) => ({ code, stdout, stderr: code === 0 ? '' : stdout });
    if (command.includes('sha256sum') && command.includes(SECTION_SEP)) {
      return out(['HAProxy version 3.4.0-abc 2026/01/01', 'ja', 'f'.repeat(64), files.get(CFG) ?? ''].join(`\n${SECTION_SEP}\n`));
    }
    if (command.includes('sha256sum')) return out('f'.repeat(64));
    if (command.startsWith("'awk'")) {
      return out([...files.keys()].filter((path) => path.startsWith(`${DIR}/`)).map((path) => `==> ${path.slice(DIR.length + 1)}\n`).join(''));
    }
    const aside = /^test -f '([^']+)' && (mv|cp -a) '[^']+' '([^']+)' && echo ja$/.exec(command);
    if (aside) {
      if (!files.has(aside[1])) return out('', 1);
      files.set(aside[3], files.get(aside[1])!);
      if (aside[2] === 'mv') files.delete(aside[1]);
      return out('ja\n');
    }
    const args = words(command.split(' <<')[0]);
    const body = command.slice(command.indexOf('\n') + 1, command.lastIndexOf('\n') + 1);
    if (args[0] === 'tee') files.set(args[1], body);
    else if (args[0] === 'sh' && args[2]?.includes('mv -f "$1" "$2"')) files.set(args[5], body);
    else if (args[0] === 'cp') {
      const [from, to] = args.slice(-2);
      if (machine.copyFails && to === CFG && !from.includes('.backup-')) {
        files.set(CFG, '');
        return out('No space left on device', 1);
      }
      files.set(to, files.get(from) ?? '');
    } else if (args[0] === 'mv') {
      files.set(args[2], files.get(args[1])!);
      files.delete(args[1]);
    } else if (args[0] === 'rm') for (const path of args.slice(2)) files.delete(path);
    else if (args[0] === 'haproxy') {
      const answer = machine.check();
      if (answer === 'throws') throw new Error('Zeitüberschreitung nach 180 s');
      if (answer) return out(answer, 1);
    } else if (args[0] === 'strix-reload') {
      machine.reloads++;
      if (machine.reloadFails && files.get(CFG) !== undefined && machine.reloads === 1) return out('abgelehnt', 1);
    }
    return out('');
  }),
}));

const { createService, updateService, deleteService, deployRenewed } = await import('@/lib/haproxy/provision');

const SERVER = { $id: 'local', name: 'test' } as never;
const CHALLENGE: ChallengeChoice = {
  exposure: 'public', dnsHook: null, source: 'acme', acmeServer: 'letsencrypt', httpReachable: false,
};

function issued(domains: string[], keyLength = 'ec-384', createdAt: string | null = '2026-12-01T00:00:00Z') {
  machine.certs = machine.certs.filter((cert) => cert.mainDomain !== domains[0]);
  machine.certs.push({ mainDomain: domains[0], domains, keyLength, createdAt, renewAt: null, dir: `/x/${domains[0]}` });
}
/** Ausgestellt und ausgerollt. */
function present(domains: string[], keyLength?: string) {
  issued(domains, keyLength);
  machine.files.set(`${DIR}/${pemFileName(domains[0])}`, domains.join(' '));
}
const service = (id: string, domains: string[]): CreateServiceInput => ({
  scope: 'STANDARD', id, domains, servers: [{ name: 's1', target: '192.0.2.10:8080', weight: null }], healthcheck: false, redirect: null,
  routes: [], balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [],
  tunnel: false, botCheck: false, guardExempt: false, paused: false, backendTls: 'off', backendVerifyHost: null,
} as unknown as CreateServiceInput);
const route = (...services: CreateServiceInput[]) =>
  machine.files.set(CFG, services.reduce((text, input) => addService(text, input), BASE));
const update = (id: string, domains: string[], challenge = CHALLENGE) =>
  updateService(SERVER, id, service(id, domains), challenge, WITHOUT_SURFACE_PROTECTION);
/** Welche der Domains aller Ziele in keinem ausgerollten Zertifikat stehen. */
function uncovered(): string[] {
  const names = [...machine.files].filter(([path]) => path.startsWith(`${DIR}/`)).flatMap(([, text]) => text.trim().split(' '));
  const covers = (domain: string) =>
    names.some((name) => name === domain || (name.startsWith('*.') && domain.split('.').slice(1).join('.') === name.slice(2)));
  return parseHaproxyConfig(machine.files.get(CFG)!).flatMap((entry) => entry.domains).filter((domain) => !covers(domain));
}
const ok = (result: { steps: { ok: boolean }[] }) => expect(result.steps.filter((step) => !step.ok)).toEqual([]);

const BASE = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'STANDARD');

beforeEach(() => {
  machine.files.clear();
  machine.certs = [];
  machine.check = () => null;
  machine.experimental = [];
  machine.expired.clear();
  machine.requests = [];
  machine.hooks = ['dns_cf'];
  machine.copyFails = machine.reloadFails = false;
  machine.reloads = 0;
});

describe('certificateRequest', () => {
  const cert = (...domains: string[]): AcmeCertificate => ({
    mainDomain: domains[0], domains, keyLength: 'ec-384', createdAt: '2026-12-01T00:00:00Z', renewAt: null,
  });

  it('beantragt ohne Vorhandenes genau die Liste, ohne Namen unter der eigenen Wildcard', () => {
    expect(certificateRequest(['a.org', 'www.a.org'], [], [])).toEqual(['a.org', 'www.a.org']);
    expect(certificateRequest(['app.a.org', '*.a.org', 'a.org'], [], [])).toEqual(['*.a.org', 'a.org']);
  });

  it('weicht auf den nächsten freien Namen aus, auch für eine Wildcard, unter der noch nichts liegt', () => {
    expect(certificateRequest(['a.org', 'b.org'], [cert('a.org', '*.a.org')], [])).toEqual(['b.org', 'a.org']);
  });

  it('übernimmt Namen, wenn keiner frei ist, und ersetzt das eigene unter demselben Namen', () => {
    expect(certificateRequest(['a.org', 'b.org'], [cert('a.org', 'x.org'), cert('b.org', 'y.org')], [{ domains: ['x.org', 'y.org'] }]))
      .toEqual(['a.org', 'b.org', 'x.org']);
    expect(certificateRequest(['a.org', 'b.org'], [cert('a.org')], [])).toEqual(['a.org', 'b.org']);
  });
});

describe('ein geteiltes Zertifikat', () => {
  it('bleibt, wenn ein neues Ziel seine Hauptdomain mit einer fremden zusammen trägt', async () => {
    present(['example.org', '*.example.org']);
    route(service('app', ['app.example.org']));
    ok(await createService(SERVER, service('main', ['example.org', 'example.net']), CHALLENGE));
    expect(machine.requests.map((request) => request.domains)).toEqual([['example.net', 'example.org']]);
    expect(machine.files.get(`${DIR}/example.org.pem`)).toBe('example.org *.example.org');
    expect(uncovered()).toEqual([]);
  });

  it('bleibt, wenn ein Ziel die Wildcard abgibt, unter der andere liegen', async () => {
    present(['example.org', '*.example.org']);
    route(service('main', ['example.org', '*.example.org']), service('app', ['app.example.org']));
    ok(await update('main', ['example.org']));
    expect(machine.requests).toEqual([]);
    expect(uncovered()).toEqual([]);
  });

  it('behält die Namen der anderen, wenn einer wegfällt', async () => {
    present(['a.org', 'b.org', 'c.org']);
    route(service('a', ['a.org', 'b.org']), service('c', ['c.org']));
    const result = await update('a', ['a.org']);
    ok(result);
    expect(result.released).toEqual(['b.org']);
    expect(machine.requests[0].domains).toEqual(['a.org', 'c.org']);
    expect(uncovered()).toEqual([]);
  });

  it('behält ein Zusatz neben sich und nimmt ihn mit dem Ziel wieder mit', async () => {
    present(['a.org', 'b.org', 'c.org']);
    route(service('a', ['a.org']), service('b', ['b.org']), service('c', ['c.org']));
    ok(await update('a', ['a.org', 'www.a.org']));
    expect(machine.requests[0].domains).toEqual(['www.a.org', 'a.org']);
    expect(uncovered()).toEqual([]);
    const result = await deleteService(SERVER, 'a', WITHOUT_SURFACE_PROTECTION);
    ok(result);
    expect(result.released).toEqual(['a.org', 'www.a.org']);
    expect(machine.certs.map((cert) => cert.mainDomain)).toEqual(['a.org']);
    expect(uncovered()).toEqual([]);
  });
});

describe('ein Zertifikat mit einem Namen, den es nicht mehr gibt', () => {
  it('geht weg, auch wenn die Hauptdomain schon vorher gewechselt hat', async () => {
    present(['a.org', 'b.org']);
    route(service('a', ['a.org', 'b.org']));
    ok(await update('a', ['b.org', 'a.org']));
    expect(machine.requests).toEqual([]);
    ok(await update('a', ['b.org']));
    expect(machine.certs.map((cert) => cert.domains)).toEqual([['b.org']]);
    expect(machine.files.has(`${DIR}/a.org.pem`)).toBe(false);
    expect(uncovered()).toEqual([]);
  });

  it('bleibt, wenn Strix keins ausstellen kann, statt das Ziel festzuhalten', async () => {
    present(['a.org', 'b.org']);
    route(service('a', ['a.org', 'b.org']));
    ok(await update('a', ['a.org'], { ...CHALLENGE, source: 'upload' }));
    expect(uncovered()).toEqual([]);
  });
});

it('ein abgelaufenes zählt nicht als vorhanden, und RSA bleibt RSA', async () => {
  present(['example.org', '*.example.org']);
  machine.expired.add('example.org');
  route();
  ok(await createService(SERVER, service('app', ['app.example.org']), CHALLENGE));
  expect(machine.requests[0].domains).toEqual(['app.example.org']);

  present(['rsa.org'], '2048');
  ok(await createService(SERVER, service('rsa', ['rsa.org', 'www.rsa.org']), CHALLENGE));
  expect(machine.requests[1]).toMatchObject({ domains: ['rsa.org', 'www.rsa.org'], keyLength: '2048' });
});

describe('wenn das Einsetzen scheitert', () => {
  it('steht nach einem halben cp wieder die alte Konfiguration da', async () => {
    route(service('a', ['a.org']), service('b', ['b.org']));
    present(['a.org']);
    const before = machine.files.get(CFG);
    machine.copyFails = true;
    const result = await deleteService(SERVER, 'a', WITHOUT_SURFACE_PROTECTION);
    expect(result.steps.some((step) => !step.ok)).toBe(true);
    expect(result.released).toBeUndefined();
    expect(machine.files.get(CFG)).toBe(before);
    expect(machine.files.get(`${DIR}/a.org.pem`)).toBe('a.org');
  });

  it('lädt HAProxy das zurückgelegte Zertifikat wieder', async () => {
    route(service('a', ['a.org']));
    present(['a.org']);
    machine.reloadFails = true;
    await deleteService(SERVER, 'a', WITHOUT_SURFACE_PROTECTION);
    expect(machine.files.get(`${DIR}/a.org.pem`)).toBe('a.org');
    // Neu laden, zurückrollen, und noch einmal mit der Datei.
    expect(machine.reloads).toBe(3);
  });

  it.each([
    ['die Prüfung die Zeit überschreitet', () => (machine.check = () => 'throws')],
    ['ein von Hand geänderter Block jeden Vorgang aufhält', () => {
      // Ein Ziel mit Bot-Prüfung, und der Block rechnet sie nicht: `syncShield` wirft.
      const text = machine.files.get(CFG)!.replace(/^backend b$/m, `backend b\n    ${BOT_LINE}`);
      machine.experimental = ['patterns', 'behaviour', 'lists', 'bot'];
      machine.files.set(CFG, text.replace('    # Globale HTTPS-Settings', '    # Schutzregeln\n    acl fremd path /x\n\n    # Globale HTTPS-Settings'));
    }],
  ])('liegt das Zertifikat wieder da, wenn %s', async (_, arrange) => {
    route(service('a', ['a.org']), service('b', ['b.org']));
    present(['a.org']);
    arrange();
    const before = machine.files.get(CFG);
    const result = await deleteService(SERVER, 'a', WITHOUT_SURFACE_PROTECTION);
    expect(result.steps.some((step) => !step.ok)).toBe(true);
    expect(machine.files.get(CFG)).toBe(before);
    expect(machine.files.get(`${DIR}/a.org.pem`)).toBe('a.org');
    expect(uncovered()).toEqual(['b.org']);
  });
});

describe('erneuerte Zertifikate einsetzen', () => {
  const placed = (name: string) => machine.files.get(`${DIR}/${name}.pem`)?.trim();
  beforeEach(() => {
    route(service('a', ['a.org']), service('b', ['b.org']));
    for (const name of ['a.org', 'b.org']) {
      issued([name]);
      machine.files.set(`${DIR}/${name}.pem`, 'alt');
    }
  });

  it('lässt weg, was es inzwischen nicht mehr gibt, und setzt die übrigen ein', async () => {
    await deployRenewed(SERVER, ['weg.org', 'a.org', 'b.org']);
    expect([placed('a.org'), placed('b.org'), placed('weg.org')]).toEqual(['a.org', 'b.org', undefined]);
    expect(machine.reloads).toBe(1);
  });

  it('hält wegen eines abgelehnten nicht die übrigen auf und nennt es', async () => {
    machine.check = () => (placed('a.org') === 'a.org' ? 'unable to load certificate' : null);
    await expect(deployRenewed(SERVER, ['a.org', 'b.org'])).rejects.toThrow(/^a\.org: .*unable to load/);
    expect([placed('a.org'), placed('b.org')]).toEqual(['alt', 'b.org']);
  });

  it('versucht es nur einmal, wenn es nicht an den Zertifikaten liegt', async () => {
    const check = vi.fn(() => 'unknown keyword');
    machine.check = check;
    await expect(deployRenewed(SERVER, ['a.org', 'b.org'])).rejects.toThrow('unknown keyword');
    // Mit den neuen, und einmal ohne sie.
    expect(check).toHaveBeenCalledTimes(2);
    expect([placed('a.org'), placed('b.org')]).toEqual(['alt', 'alt']);
  });
});

describe('die Sperre einer Wildcard', () => {
  const notes = (result: { steps: { label: string; detail?: string }[] }) =>
    result.steps.filter((step) => step.label === 'Sperre einer Wildcard gilt auch hier').map((step) => step.detail);
  const locked = { ...service('wild', ['*.x.org']), lockedDomains: ['*.x.org'], allowedIps: ['10.0.0.0/8'] };

  it('meldet der Lauf am neuen Ziel darunter und beim Sperren der Wildcard, danach nicht mehr', async () => {
    present(['x.org', '*.x.org']);
    route(locked);
    const created = await createService(SERVER, service('app', ['app.x.org']), CHALLENGE);
    ok(created);
    expect(notes(created)).toEqual([expect.stringContaining('*.x.org hält auch Besucher von app.x.org auf')]);
    expect(notes(await update('app', ['app.x.org']))).toEqual([]);

    route(service('wild', ['*.x.org']), service('app', ['app.x.org']));
    const change = await updateService(SERVER, 'wild', locked, CHALLENGE, WITHOUT_SURFACE_PROTECTION);
    expect(notes(change)).toHaveLength(1);
  });
});
