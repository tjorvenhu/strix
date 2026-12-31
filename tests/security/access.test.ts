import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { ACCESS_LEVELS, accessOf, allows, needOf, ROUTES, type AccessLevel, type HttpMethod } from '@/lib/access';
import { handlers } from '../helpers/route-handlers';

/**
 * Was ein API-Key und ein Konto darf. Der wichtigste Fall ist der, den niemand bemerkt: eine neue
 * Route, die für jemanden offen ist, der sie nicht benutzen soll.
 */

const db = vi.hoisted(() => ({ token: {} as Record<string, unknown>, audits: [] as Record<string, unknown>[] }));
vi.mock('@/lib/db', async (original) => ({
  ...(await original<object>()),
  listDocuments: vi.fn(async () => [db.token]),
  updateDocument: vi.fn(async () => ({})),
}));
vi.mock('@/lib/audit', async (original) => ({
  ...(await original<object>()),
  logAudit: vi.fn(async (entry: Record<string, unknown>) => void db.audits.push(entry)),
}));
const { requireServiceToken } = await import('@/lib/service-auth');
const { resetCounters } = await import('@/lib/rate-limit');

function files(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files(path, out);
    else if (entry === 'route.ts') out.push(path);
  }
  return out;
}

const routes = [...files('app/api/internal'), 'app/api/mcp/route.ts'].map((file) => ({
  route: `/${relative('app', dirname(file)).replaceAll('\\', '/')}`,
  methods: handlers(readFileSync(file, 'utf8')).map((handler) => handler.method as HttpMethod),
}));

/** Die Routen der Oberfläche: jede, die eine Sitzung verlangt. */
const own = files('app/api')
  .filter((file) => /require(Verified)?Session\(/.test(readFileSync(file, 'utf8')))
  .map((file) => ({
    route: `/${relative('app', dirname(file)).replaceAll('\\', '/')}`,
    methods: handlers(readFileSync(file, 'utf8')).map((handler) => handler.method as HttpMethod),
  }));

describe('jede Route sagt, welches Recht sie verlangt', () => {
  it.each(routes)('$route', ({ route, methods }) => {
    // Der MCP-Endpunkt lehnt GET und DELETE selbst ab, ohne Anmeldung.
    const wanted = route === '/api/mcp' ? ['POST'] : methods;
    expect(Object.keys(ROUTES[route] ?? {}).sort(), 'in ROUTES eintragen (lib/access.ts)').toEqual([...wanted].sort());
    for (const method of wanted as HttpMethod[]) {
      if (route !== '/api/mcp') expect(ROUTES[route][method]!.write, method).toBe(method !== 'GET');
      expect(needOf(method, route.replace(/\[\w+\]/g, 'x1'))).toEqual(ROUTES[route][method]);
    }
  });

  it.each(own)('$route', ({ route, methods }) => {
    expect(Object.keys(ROUTES[route] ?? {}).sort(), 'in ROUTES eintragen (lib/access.ts)').toEqual([...methods].sort());
    for (const method of methods) {
      const need = ROUTES[route][method]!;
      expect(needOf(method, route.replace(/\[\w+\]/g, 'x1'))).toEqual(need);
      // Was schreibt und trotzdem als Lesen gilt, steht hier mit Namen, damit es niemand nebenbei wird.
      const reads = ['/api/haproxy/target-help', '/api/audit/export'].includes(route);
      if (method !== 'GET' && need.area !== 'own') expect(need.write, method).toBe(!reads);
    }
  });

  it('kennt keine Route, die es nicht gibt', () => {
    expect(Object.keys(ROUTES).filter((route) => ![...routes, ...own].some((entry) => entry.route === route))).toEqual([]);
  });

  it('jede Route der Oberfläche prüft die Sitzung mit ihrer Anfrage oder ist mit Absicht offen', () => {
    const open = files('app/api')
      .filter((file) => !/requireServiceToken|require(Verified)?Session\(request\)/.test(readFileSync(file, 'utf8')))
      .map((file) => `/${relative('app', dirname(file)).replaceAll('\\', '/')}`);
    expect(open.sort()).toEqual([
      '/api/access/login', '/api/access/logout',
      '/api/access/portal', '/api/access/portal/address', '/api/access/portal/state', '/api/access/return',
      '/api/auth/2fa/validate', '/api/auth/forgot-password', '/api/auth/login', '/api/auth/logout', '/api/auth/me', '/api/auth/oidc/callback', '/api/auth/oidc/start', '/api/auth/options',
      '/api/auth/passkey/login/options', '/api/auth/passkey/login/verify', '/api/auth/reset-password',
      '/api/branding/favicon', '/api/branding/logo/[slot]', '/api/health', '/api/setup', '/api/sync/node',
    ]);
  });

  it('hält „Reverse-Proxy“ von allem fern, was Strix selbst ausmacht, und lässt „Nur lesen“ nichts ändern', () => {
    const closed = ['/api/users', '/api/settings', '/api/settings/service-tokens', '/api/updates', '/api/backup', '/api/sync', '/api/audit'];
    for (const route of closed) expect(allows('proxy', needOf('GET', route)), route).toBe(false);
    for (const [route, methods] of Object.entries(ROUTES)) {
      for (const need of Object.values(methods)) if (need.write && need.area !== 'own') expect(allows('read', need), route).toBe(false);
    }
    // Private Schlüssel sind auch zum Lesen zu.
    for (const route of ['/api/backup/download', '/api/haproxy/standalone']) expect(allows('read', needOf('POST', route))).toBe(false);
  });

  it('ohne Angabe ist eine Route nur für „Alles“ offen, auch zum Lesen', () => {
    for (const [method, path] of [['GET', '/api/internal/neu'], ['OPTIONS', '/api/internal/haproxy/services'], ['GET', '/api/internal/haproxy/services/a/b']]) {
      expect(ACCESS_LEVELS.filter((level) => allows(level, needOf(method, path)))).toEqual(['all']);
    }
  });

  it('gibt „Reverse-Proxy“ nur, was zu einem Ziel gehört', () => {
    const open = Object.entries(ROUTES).filter(([route]) => routes.some((entry) => entry.route === route)).flatMap(([route, methods]) =>
      Object.values(methods).some((need) => allows('proxy', need)) ? [route.replace('/api/internal/', '')] : []
    );
    expect(open).toEqual([
      '/api/mcp', 'haproxy/proxies', 'haproxy/services', 'haproxy/services/[id]', 'haproxy/streams', 'haproxy/streams/[id]',
      'haproxy/portal', 'haproxy/portal/names', 'haproxy/portal/grants', 'haproxy/scopes',
      'haproxy/runs', 'haproxy/runs/[id]', 'haproxy/certificates', 'haproxy/certificates/issue', 'haproxy/certificate-authorities',
      'haproxy/target-check', 'dns/zones', 'dns/delegations', 'dns/delegations/[id]',
    ]);
  });
});

describe('requireServiceToken', () => {
  const token = (areas: string | null) => ({ $id: 't1', name: 'deploy', prefix: 'strix_abc', areas, allowedIps: null, revokedAt: null });
  const ask = (method: string, path: string) =>
    requireServiceToken(new Request(`https://strix.example.org${path}`, { method, headers: { authorization: 'Bearer strix_x' } }));

  beforeEach(() => {
    db.audits.length = 0;
  });

  it('lässt einen Key von vor den Rechten alles tun', async () => {
    db.token = token(null);
    await expect(ask('PATCH', '/api/internal/settings')).resolves.toMatchObject({ access: 'all' });
  });

  it.each<[AccessLevel, string, string, boolean]>([
    ['read', 'GET', '/api/internal/settings', true],
    ['read', 'GET', '/api/internal/haproxy/services/app?serverId=local', true],
    ['read', 'POST', '/api/internal/haproxy/services', false],
    ['proxy', 'DELETE', '/api/internal/haproxy/services/app', true],
    ['proxy', 'POST', '/api/mcp', true],
    ['proxy', 'GET', '/api/internal/audit', false],
    ['proxy', 'PATCH', '/api/internal/haproxy/settings', false],
  ])('%s: %s %s', async (level, method, path, allowed) => {
    db.token = token(level);
    if (allowed) await expect(ask(method, path)).resolves.toMatchObject({ name: 'deploy', access: level });
    else await expect(ask(method, path)).rejects.toMatchObject({ status: 403 });
  });

  it('schreibt eine Absage ins Protokoll, dieselbe einmal je Stunde, und zählt sie nicht als Fehlversuch', async () => {
    db.token = token('read');
    for (let i = 0; i < 30; i++) await expect(ask('POST', '/api/internal/backup')).rejects.toMatchObject({ status: 403 });
    expect(db.audits).toHaveLength(1);
    expect(db.audits[0]).toMatchObject({ action: 'service_token_area_rejected' });
    await expect(ask('GET', '/api/internal/backup')).resolves.toBeTruthy();
  });

  it('sperrt nach zwanzig Fehlversuchen den ganzen IPv6-Anschluss, nicht nur die eine Adresse', async () => {
    resetCounters();
    db.token = { ...token('all'), revokedAt: '2026-01-01' };
    const from = (address: string) =>
      requireServiceToken(
        new Request('https://strix.example.org/api/internal/backup', { headers: { authorization: 'Bearer strix_x', 'x-forwarded-for': address } })
      );
    for (let i = 0; i < 20; i++) await expect(from(`2001:db8:1:2::${i.toString(16)}`)).rejects.toMatchObject({ status: 401 });
    await expect(from('2001:db8:1:2:ffff::1')).rejects.toMatchObject({ status: 429 });
    await expect(from('2001:db8:1:3::1')).rejects.toMatchObject({ status: 401 });
    resetCounters();
  });

  it('lässt mit einer Adressliste, die sich nicht lesen lässt, niemanden durch', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.token = { ...token('all'), allowedIps: '["10.0.0.' };
    await expect(ask('GET', '/api/internal/backup')).rejects.toMatchObject({ status: 403 });
    expect(quiet.mock.calls.flat().join(' ')).toContain('nicht lesbar');
    quiet.mockRestore();
    resetCounters();
  });

  it('gibt einem Recht, das sie nicht kennt, nichts', async () => {
    db.token = token('dns');
    expect(accessOf('dns')).toBeNull();
    await expect(ask('GET', '/api/internal/haproxy/services')).rejects.toMatchObject({ status: 403 });
  });
});
