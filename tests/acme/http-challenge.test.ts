import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Ein eben angelegter DNS-Eintrag: beantragt wird erst, wenn die Nameserver ihn zeigen. Sonst sagt die
 * Zertifizierungsstelle „NXDOMAIN“, und das neue Ziel scheitert an etwas, das Sekunden später stimmt.
 */

const dns = vi.hoisted(() => ({ visibleAt: 0, servers: ['192.0.2.53', '192.0.2.54'], slow: '', silent: false }));
vi.mock('@/lib/dns/nameservers', () => ({ nameserverAddresses: async () => dns.servers }));
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    server = '';
    setServers([server]: string[]) { this.server = server; }
    ask = async () => {
      if (dns.silent) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
      if (Date.now() < dns.visibleAt + (this.server === dns.slow ? 9_000 : 0)) throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
      return ['192.0.2.1'];
    };
    resolve4 = this.ask;
    resolve6 = async () => { throw Object.assign(new Error('nodata'), { code: 'ENODATA' }); };
    resolveCname = async () => { throw Object.assign(new Error('nodata'), { code: 'ENODATA' }); };
  },
}));

const { httpSolver } = await import('@/lib/acme/http-challenge');
const PROOFS = [{ domain: 'neu.example.org', token: 't', keyAuthorization: 't.k', dnsValue: '' }];

/** Wie lange `present` wartet. */
async function waits(): Promise<{ ms: number; fresh: boolean; lines: string[] }> {
  const lines: string[] = [];
  const solver = httpSolver((line) => lines.push(line), 0);
  const start = Date.now();
  let ms = -1;
  const done = solver.present(PROOFS).then(() => { ms = Date.now() - start; });
  while (ms < 0) await vi.advanceTimersByTimeAsync(500);
  await done;
  await solver.cleanup(PROOFS);
  return { ms, fresh: solver.fresh(), lines };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  Object.assign(dns, { visibleAt: 0, slow: '', silent: false });
});
afterEach(() => void vi.useRealTimers());

describe('HTTP-01', () => {
  it('wartet nicht, wenn die Domain längst steht oder niemand zu fragen ist', async () => {
    expect(await waits()).toMatchObject({ fresh: false, lines: [] });
    dns.silent = true;
    const blind = await waits();
    expect(blind.fresh).toBe(false);
    expect(blind.ms).toBeLessThan(10_000);
  });

  it('wartet auf einen neuen Eintrag, bis der langsamste Nameserver ihn zeigt', async () => {
    Object.assign(dns, { visibleAt: Date.now() + 4_000, slow: '192.0.2.54' });
    const { ms, fresh } = await waits();
    expect(ms).toBeGreaterThanOrEqual(13_000 + 10_000);
    expect(ms).toBeLessThan(40_000);
    expect(fresh).toBe(true);
  });

  it('gibt nach anderthalb Minuten an die Zertifizierungsstelle ab, wenn der Eintrag fehlt', async () => {
    dns.visibleAt = Infinity;
    const { ms, fresh, lines } = await waits();
    expect(ms).toBeGreaterThan(89_000);
    expect(ms).toBeLessThan(100_000);
    expect(fresh).toBe(false);
    expect(lines.join()).toContain('neu.example.org');
  });
});

