import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ApiError } from '@/lib/api';
import { NotFoundError } from '@/lib/db/driver';
import { handlers } from '../helpers/route-handlers';

const db = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), token: 't1' }));
vi.mock('@/lib/db', async (original) => ({
  ...(await original<object>()),
  getDocument: vi.fn(async (collection: string, id: string) => {
    const row = db.rows.get(id);
    if (!row) throw new NotFoundError(collection, id);
    return structuredClone(row);
  }),
  createDocument: vi.fn(async (_collection: string, data: Record<string, unknown>, id: string) => {
    db.rows.set(id, { ...data });
    return data;
  }),
  updateDocument: vi.fn(async (_collection: string, id: string, data: Record<string, unknown>) => {
    db.rows.set(id, { ...db.rows.get(id), ...data });
    return data;
  }),
  deleteDocument: vi.fn(async (_collection: string, id: string) => void db.rows.delete(id)),
}));
vi.mock('@/lib/service-auth', () => ({
  requireServiceToken: vi.fn(async () => {
    if (!db.token) throw new ApiError('Service-Token ungültig.', 401);
    return { id: db.token, name: 'deploy', access: 'all' };
  }),
}));
const { idempotent, REPLAYED_HEADER } = await import('@/lib/idempotency');

const request = (key: string | null, body: unknown = { domains: ['a.example.org'] }, path = '/api/internal/haproxy/services') =>
  new Request(`https://strix.example.org${path}`, { method: 'POST', body: JSON.stringify(body), headers: key === null ? {} : { 'Idempotency-Key': key } });
let runs = 0;
const start = vi.fn(async (_request: Request) => Response.json({ success: true, data: { runId: `run${++runs}` } }));
const route = idempotent(start);
const runIn = async (response: Response) => ((await response.json()) as { data: { runId: string } }).data.runId;

beforeEach(() => {
  db.rows.clear();
  db.token = 't1';
  runs = 0;
  start.mockClear();
});

describe('Idempotency-Key', () => {
  it('startet bei einer Wiederholung nichts noch einmal und antwortet mit demselben Lauf', async () => {
    const first = await route(request('deploy-42'));
    const again = await route(request('deploy-42'));
    expect(await runIn(first)).toBe('run1');
    expect(await runIn(again)).toBe('run1');
    expect(first.headers.get(REPLAYED_HEADER)).toBeNull();
    expect(again.headers.get(REPLAYED_HEADER)).toBe('true');
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('übersteht einen Neustart: die Antwort steht in der Datenbank', async () => {
    await route(request('deploy-42'));
    (globalThis as { __strixIdempotent?: Map<string, unknown> }).__strixIdempotent!.clear();
    expect(await runIn(await route(request('deploy-42')))).toBe('run1');
  });

  it('wartet auf die erste, wenn beide zugleich kommen', async () => {
    const answers = await Promise.all([1, 2, 3].map(() => route(request('deploy-42'))));
    expect(await Promise.all(answers.map(runIn))).toEqual(['run1', 'run1', 'run1']);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('führt ohne die Kopfzeile jedes Mal aus, und je Key und Kennung für sich', async () => {
    await route(request(null));
    await route(request(null));
    await route(request('x'));
    db.token = 't2';
    await route(request('x'));
    expect(start).toHaveBeenCalledTimes(4);
  });

  it('lehnt dieselbe Kennung für einen anderen Aufruf ab', async () => {
    await route(request('x'));
    expect((await route(request('x', { domains: ['b.example.org'] }))).status).toBe(422);
    expect((await route(request('x', undefined, '/api/internal/haproxy/streams'))).status).toBe(422);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('merkt sich keine Absage: danach darf derselbe Aufruf gelingen', async () => {
    start.mockResolvedValueOnce(Response.json({ success: false, error: 'belegt' }, { status: 409 }));
    expect((await route(request('x'))).status).toBe(409);
    expect(db.rows.size).toBe(0);
    expect(await runIn(await route(request('x')))).toBe('run1');
  });

  it('sagt nach einem Absturz mittendrin, wo nachzusehen ist, statt noch einmal zu beginnen', async () => {
    await route(request('x'));
    for (const row of db.rows.values()) row.response = null;
    const answer = await route(request('x'));
    expect(answer.status).toBe(409);
    expect(await answer.text()).toContain('/runs');
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('vergisst nach einem Tag', async () => {
    await route(request('x'));
    for (const row of db.rows.values()) row.startedAt = new Date(Date.now() - 25 * 3_600_000).toISOString();
    expect(await runIn(await route(request('x')))).toBe('run2');
  });

  it('prüft zuerst das Token, dann die Kennung', async () => {
    expect((await route(request('mit leer zeichen'))).status).toBe(400);
    db.token = '';
    expect((await route(request('x'))).status).toBe(401);
    expect(start).not.toHaveBeenCalled();
  });
});

describe('jede schreibende Route der API', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => (statSync(join(dir, entry)).isDirectory() ? files(join(dir, entry)) : entry === 'route.ts' ? [join(dir, entry)] : []));
  const writing = files('app/api/internal').flatMap((file) =>
    handlers(readFileSync(file, 'utf8')).filter((handler) => handler.method !== 'GET').map((handler) => ({ file, ...handler }))
  );
  it.each(writing)('$file $method nimmt eine Kennung', ({ method, body }) => {
    expect(body.startsWith(`export const ${method} = idempotent(`)).toBe(true);
  });
});
