import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Vorgeholte Antworten: einmal benutzt, schnell veraltet, nach einer Änderung weg. */

type Warm = typeof import('@/ui/tool/warmRequests');
let warm: Warm;
const load = vi.fn(async (url: string) => new Response(url));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  const store = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) } });
  load.mockClear();
  warm = await import('@/ui/tool/warmRequests');
  warm.pageOpened('/dns');
  warm.rememberRequest('/api/dns/zones');
  warm.pageOpened('/dashboard');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Vorgeholte Antworten', () => {
  it('fragt, was die Seite beim letzten Mal las, und gibt es einmal her', async () => {
    warm.warmPage('/dns', load);
    warm.warmPage('/dns', load);
    expect(load.mock.calls).toEqual([['/api/dns/zones']]);
    expect(await (await warm.takeWarm('/api/dns/zones'))?.text()).toBe('/api/dns/zones');
    expect(await warm.takeWarm('/api/dns/zones')).toBeNull();
  });

  it('gibt nichts Altes, nichts nach einer Änderung und keine Absage her', async () => {
    warm.warmPage('/dns', load);
    vi.advanceTimersByTime(9_000);
    expect(await warm.takeWarm('/api/dns/zones')).toBeNull();
    warm.warmPage('/dns', load);
    warm.dropWarm();
    expect(await warm.takeWarm('/api/dns/zones')).toBeNull();
    warm.warmPage('/dns', async () => new Response('', { status: 500 }));
    expect(await warm.takeWarm('/api/dns/zones')).toBeNull();
  });

  it('gibt einer schon offenen Seite nichts Vorgeholtes', async () => {
    vi.advanceTimersByTime(2_000);
    warm.warmPage('/dns', load);
    expect(await warm.takeWarm('/api/dns/zones')).toBeNull();
    warm.pageOpened('/dns');
    expect(await (await warm.takeWarm('/api/dns/zones'))?.text()).toBe('/api/dns/zones');
  });

  it('wirft alles weg, wenn ein Vorgang endet', async () => {
    const { emitRunFinished } = await import('@/components/runs/runs');
    warm.warmPage('/dns', load);
    emitRunFinished({ kind: 'haproxy', id: 'lauf' }, 'success');
    expect(await warm.takeWarm('/api/dns/zones')).toBeNull();
  });

  it('merkt sich nur, was zum Öffnen der Seite gehört', () => {
    warm.rememberRequest('/api/activity');
    warm.rememberRequest('/api/haproxy/stats?hours=1');
    warm.rememberRequest('/api/haproxy/stats?hours=6');
    vi.advanceTimersByTime(2_000);
    warm.rememberRequest('/api/spaeter');
    warm.pageOpened('/dns');
    warm.warmPage('/dashboard', load);
    expect(load.mock.calls).toEqual([['/api/haproxy/stats?hours=6']]);
  });
});
