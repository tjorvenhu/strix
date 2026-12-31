import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';

/** Die Routen der Oberfläche gehen denselben Weg wie API und MCP und behalten die Form ihrer Antwort. */

const calls = vi.hoisted(() => ({
  experimental: ['patterns', 'behaviour', 'lists', 'bot'],
  start: vi.fn(async (_options: Record<string, unknown>) => ({ $id: 'lauf1' })),
  precheckUpdate: vi.fn(async (..._args: unknown[]) => ({})),
  probe: vi.fn(async () => ({ configReadable: true, services: [], streams: [] })),
}));

const session = vi.hoisted(() => ({ access: 'all' as 'all' | 'proxy' }));
vi.mock('@/lib/session', () => ({
  getSession: async () => ({ userId: '' }),
  requireCsrf: async () => undefined,
  requireSession: async () => ({ userId: 'u1', email: 'a@example.org', access: session.access }),
}));
vi.mock('@/lib/settings', async (original) => ({
  ...(await original<typeof import('@/lib/settings')>()),
  getSettings: async () => ({ experimental: calls.experimental, publicUrl: 'https://strix.example.org', exposure: 'public', certificateSource: 'acme', acmeDirectory: null, acmeHttpReachable: false }),
}));
vi.mock('@/lib/geoip/store', () => ({ geoipTable: async () => null }));
vi.mock('@/lib/auth/users', () => ({ findUserByEmail: vi.fn() }));
vi.mock('@/lib/haproxy/runner', async (original) => ({
  ...(await original<typeof import('@/lib/haproxy/runner')>()),
  startHaproxyRun: calls.start,
}));
vi.mock('@/lib/haproxy/provision', async (original) => ({
  ...(await original<typeof import('@/lib/haproxy/provision')>()),
  probeProxy: calls.probe,
  readGlobalSettings: async () => ({ settings: { httpsLines: ['a b'], formerExempt: [], protection: null, shield: null }, dnsHooks: [] }),
  precheckSettings: async () => undefined,
  precheckScope: async () => undefined,
  precheckUpdate: calls.precheckUpdate,
  precheckDelete: async () => ({}),
  precheckCreate: async (_server: unknown, input: object) => ({ ...input, id: 'app_example_org' }),
  precheckStreamCreate: async (_server: unknown, input: object) => ({ ...input, id: 'tcp_5432' }),
  precheckStreamUpdate: async () => ({}),
  precheckStreamDelete: async () => ({}),
}));

const request = (method: string, body: object) =>
  new Request('http://strix/x', { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7' } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
const started = () => calls.start.mock.calls[0][0] as Record<string, never>;

const settings = await import('@/app/api/haproxy/settings/route');
const services = await import('@/app/api/haproxy/services/route');
const service = await import('@/app/api/haproxy/services/[id]/route');
const streams = await import('@/app/api/haproxy/streams/route');
const stream = await import('@/app/api/haproxy/streams/[id]/route');
const scopes = await import('@/app/api/haproxy/scopes/route');

const TARGET = { scope: 'STANDARD', domains: ['app.example.org'], servers: [{ target: '10.0.0.5:80' }] };
const STREAM = { scope: 'STANDARD', port: 5432, servers: [{ target: '10.0.0.5:5432' }] };

beforeEach(() => {
  calls.experimental = ['patterns', 'behaviour', 'lists', 'bot'];
  calls.start.mockClear();
  calls.precheckUpdate.mockClear();
});

describe('Einstellungen', () => {
  it('lehnt Schutzregeln ab, solange Experimentelles aus ist, statt sie still zu verwerfen', async () => {
    calls.experimental = [];
    expect((await answer(await settings.PATCH(request('PATCH', { httpsLines: [], shield: { probes: 'block' } })))).status).toBe(409);
    expect(calls.start).not.toHaveBeenCalled();
    expect((await answer(await settings.PATCH(request('PATCH', { httpsLines: ['x y'] })))).body.data).toEqual({ runId: 'lauf1' });
  });

  it('nimmt eine leere Liste als leer', async () => {
    await settings.PATCH(request('PATCH', { httpsLines: [] }));
    expect(started()).toMatchObject({ action: 'settings', settings: { httpsLines: [] } });
  });
});

describe('Ziele und Weiterleitungen', () => {
  it('antwortet beim Anlegen mit Lauf und Kennung', async () => {
    expect((await answer(await services.POST(request('POST', TARGET)))).body.data).toEqual({ runId: 'lauf1', serviceId: 'app_example_org' });
    expect((await answer(await streams.POST(request('POST', STREAM)))).body.data).toEqual({ runId: 'lauf1', serviceId: 'tcp_5432' });
  });

  it('schreibt aus dem Formular den ganzen Eintrag, ohne den alten zu lesen, unter seiner Kennung', async () => {
    calls.probe.mockRejectedValue(new ApiError('nicht gefragt'));
    expect((await answer(await service.PATCH(request('PATCH', TARGET), params('app')))).body.data).toEqual({ runId: 'lauf1' });
    expect(started()).toMatchObject({ action: 'update', serviceId: 'app', input: { id: 'app', tunnel: false }, dns: { release: true } });
    expect(started()).not.toHaveProperty('resolve');
    // Der Mensch vor dem Formular soll sich nicht selbst aussperren.
    expect(calls.precheckUpdate.mock.calls[0][4]).toEqual({ publicUrl: 'https://strix.example.org', clientIp: expect.any(String) });

    calls.start.mockClear();
    expect((await answer(await stream.PATCH(request('PATCH', STREAM), params('db')))).body.data).toEqual({ runId: 'lauf1' });
    expect(started()).toMatchObject({ action: 'stream-update', streamInput: { id: 'db' } });
    expect(started()).not.toHaveProperty('resolveStream');
  });

  it('lässt eigene Zeilen nur „Alles“ ändern, und bearbeiten darf das Ziel trotzdem auch „Reverse-Proxy“', async () => {
    const own = { backend: ['timeout server 5m'], frontend: [] };
    const change = async (body: object) => (await service.PATCH(request('PATCH', { ...TARGET, ...body }), params('app'))).status;
    calls.probe.mockResolvedValue({ configReadable: true, services: [{ id: 'app', custom: own }], streams: [] } as never);
    session.access = 'proxy';
    try {
      expect((await services.POST(request('POST', { ...TARGET, custom: own }))).status).toBe(403);
      expect((await services.POST(request('POST', { ...TARGET, customFrontend: ['http-request allow'] }))).status).toBe(403);
      expect(await change({ custom: { backend: ['timeout server 6m'], frontend: [] } })).toBe(403);
      expect(await change({ custom: null })).toBe(403);
      expect(await change({ customBackend: [] })).toBe(403);
      expect(await change({ customFrontend: ['http-request allow'] })).toBe(403);
      expect(calls.start).not.toHaveBeenCalled();
      // Unverändert mitgeschickt, wie es das Formular tut: es gilt, was beim Schreiben dasteht.
      expect(await change({ custom: own, tunnel: true })).toBe(200);
      expect(started().input).not.toHaveProperty('custom');
    } finally {
      session.access = 'all';
      calls.start.mockClear();
    }
    expect(await change({ custom: own })).toBe(200);
    expect(started()).toMatchObject({ input: { custom: own } });
  });

  it('antwortet beim Entfernen und bei Gruppen wie bisher', async () => {
    expect((await answer(await service.DELETE(request('DELETE', { removeDns: true }), params('app')))).body.data).toEqual({ runId: 'lauf1' });
    expect(started()).toMatchObject({ dns: { release: true } });
    expect((await answer(await stream.DELETE(request('DELETE', {}), params('db')))).body.data).toEqual({ runId: 'lauf1' });
    const { data } = (await answer(await scopes.POST(request('POST', { name: 'Kunden' })))).body;
    expect(data).toEqual({ runs: [{ runId: 'lauf1', serverName: expect.any(String) }] });
  });
});
