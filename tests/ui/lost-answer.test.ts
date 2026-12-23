import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchOnce } from '@/ui/tool/lostAnswer';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const stored = (body: unknown, status = 200) => json(body, status, { 'X-Strix-Answer': '1' });
const page = (status: number) => new Response('<h1>weg</h1>', { status, headers: { 'content-type': 'text/html' } });
const gone = () => Promise.reject(new TypeError('Failed to fetch'));

/** Die Antworten der Reihe nach, die letzte bleibt. */
function network(...steps: (() => Promise<Response>)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return (steps.length > 1 ? steps.shift()! : steps[0])();
  });
  return calls;
}

async function send(): Promise<Response> {
  const result = fetchOnce('/api/haproxy/base-config', { method: 'POST', headers: { 'X-CSRF-Token': 'x' } });
  result.catch(() => {});
  await vi.runAllTimersAsync();
  return result;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchOnce', () => {
  it('gibt eine angekommene Antwort weiter, auch eine Absage', async () => {
    const calls = network(async () => json({ success: false, error: 'nein' }, 409));
    const response = await send();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ success: false, error: 'nein' });
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0].init?.headers).get('X-Strix-Request')).toMatch(/^[0-9a-f]{32}$/);
    expect(new Headers(calls[0].init?.headers).get('X-CSRF-Token')).toBe('x');
  });

  it('holt eine verlorene Antwort ab, statt die Handlung zu wiederholen', async () => {
    const calls = network(gone, gone, async () => page(503), async () => json({ success: true }, 202), async () => stored({ success: true, data: 7 }));
    expect(await (await send()).json()).toEqual({ success: true, data: 7 });
    expect(calls.filter((call) => call.init?.method === 'POST')).toHaveLength(1);
    const id = new Headers(calls[0].init?.headers).get('X-Strix-Request');
    expect(calls.slice(1).every((call) => call.url === `/api/answers/${id}`)).toBe(true);
  });

  it('erkennt eine Fehlerseite des Proxys als verlorene Antwort', async () => {
    network(async () => page(502), async () => stored({ success: true }));
    expect((await send()).status).toBe(200);
  });

  it('meldet den ursprünglichen Fehler, wenn die Anfrage nie ankam', async () => {
    const calls = network(gone, async () => json({ success: false }, 404));
    await expect(send()).rejects.toThrow('Failed to fetch');
    expect(calls).toHaveLength(2);
  });

  it('gibt auf, wenn der Server weg bleibt', async () => {
    network(gone);
    await expect(send()).rejects.toThrow('Failed to fetch');
  });

  it('lässt einen Abbruch durch die Seite einen Abbruch sein', async () => {
    const calls = network(() => Promise.reject(new DOMException('weg', 'AbortError')));
    await expect(send()).rejects.toThrow('weg');
    expect(calls).toHaveLength(1);
  });
});
