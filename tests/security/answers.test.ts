import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const who = vi.hoisted(() => ({ userId: 'u1' }));
vi.mock('@/lib/session', () => ({ getSession: async () => who }));

import { handlers } from '../helpers/route-handlers';
import { ANSWER_HEADER, answerFor, onlyOnce, REQUEST_HEADER } from '@/lib/answers';

const ID = 'a'.repeat(32);
const request = (id: string | null = ID, url = 'http://strix/api/haproxy/base-config', method = 'POST') =>
  new Request(url, { method, headers: id ? { [REQUEST_HEADER]: id } : {} });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  who.userId = 'u1';
  (globalThis as { __strixAnswers?: Map<string, unknown> }).__strixAnswers?.clear();
});

describe('dieselbe Anfrage zweimal', () => {
  it('führt die Handlung einmal aus und antwortet beide Male dasselbe', async () => {
    const act = vi.fn(async () => reply({ success: true, data: 1 }));
    const route = onlyOnce(act);
    const first = await route(request());
    const second = await route(request());
    expect(act).toHaveBeenCalledTimes(1);
    expect(await second.json()).toEqual(await first.json());
    expect(first.headers.get(ANSWER_HEADER)).toBeNull();
    expect(second.headers.get(ANSWER_HEADER)).toBe('1');
  });

  it('wartet auf die erste, wenn sie noch läuft', async () => {
    let finish = (_: Response) => {};
    const act = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    const route = onlyOnce(act);
    const both = [route(request()), route(request())];
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await answerFor('u1', ID, 5)).toBe('running');
    finish(reply({ success: false, error: 'nein' }, 409));
    for (const response of await Promise.all(both)) expect(response.status).toBe(409);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it('führt ohne oder mit unbrauchbarer Kennung jedes Mal aus', async () => {
    const act = vi.fn(async () => reply({}));
    const route = onlyOnce(act);
    for (const id of [null, null, 'kurz', 'kurz']) await route(request(id));
    expect(act).toHaveBeenCalledTimes(4);
  });

  it('gibt eine Antwort nur dem Konto und der Anfrage, zu der sie gehört', async () => {
    const act = vi.fn(async () => reply({ success: true }));
    const route = onlyOnce(act);
    await route(request());
    expect(await answerFor('u2', ID, 5)).toBeNull();
    await route(request(ID, 'http://strix/api/haproxy/scopes'));
    who.userId = 'u2';
    await route(request());
    expect(act).toHaveBeenCalledTimes(3);
    who.userId = '';
    await route(request());
    expect(act).toHaveBeenCalledTimes(4);
  });

  it('merkt sich keinen Absturz', async () => {
    const act = vi.fn(async (): Promise<Response> => {
      throw new Error('kaputt');
    });
    const route = onlyOnce(act);
    await expect(route(request())).rejects.toThrow('kaputt');
    expect(await answerFor('u1', ID, 5)).toBeNull();
  });
});

describe('Routen, die HAProxy neu laden können', () => {
  /** Lesen nur, oder schreiben nichts am Proxy. */
  const HARMLESS = ['import/preview', 'runs/acknowledge', 'target-help', 'standalone'];

  const root = 'app/api/haproxy';
  const files = (readdirSync(root, { recursive: true }) as string[])
    .map((file) => `${root}/${file.split(path.sep).join('/')}`)
    .filter((file) => file.endsWith('/route.ts'));
  const cases = [...files, 'app/api/branding/route.ts', 'app/api/system/haproxy/route.ts'].flatMap((file) =>
    handlers(readFileSync(file, 'utf8'))
      .filter((handler) => handler.method !== 'GET')
      .map((handler) => ({ file, ...handler }))
  );

  it('findet die Handler, damit ein kaputter Pfad die Suite nicht grün macht', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(cases.length).toBeGreaterThan(25);
  });

  it.each(cases)('$file $method prüft CSRF, dann die Sitzung', ({ body }) => {
    const csrf = body.indexOf('await requireCsrf(request)');
    expect(csrf).toBeGreaterThan(-1);
    // Bei den Gruppen steht die Sitzung im gemeinsamen Helfer der Datei.
    expect(body.search(/await requireSession\(\)|await run\(request, name, 'scope-/)).toBeGreaterThan(csrf);
  });

  it.each(cases.filter(({ file }) => !HARMLESS.some((name) => file === `${root}/${name}/route.ts`)))(
    '$file $method nimmt dieselbe Anfrage nur einmal an',
    ({ body }) => expect(body).toMatch(/^export const \w+ = onlyOnce\(/)
  );
});
