import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Ein Lauf, den es nicht gibt, und eine Datenbank, die nicht antwortet, sind zweierlei: auf 404
 * hört die Oberfläche auf zu fragen, auf 500 fragt sie weiter (`components/runs/sources.ts`).
 */

const db = vi.hoisted(() => ({ findDocument: vi.fn(), updateDocument: vi.fn() }));
vi.mock('@/lib/db', async (original) => ({ ...(await original<object>()), ...db }));
vi.mock('@/lib/session', () => ({
  requireCsrf: vi.fn(),
  requireSession: vi.fn(async () => ({ userId: 'u1', email: 'anna@example.com' })),
  getSession: vi.fn(async () => ({ userId: '' })),
}));
vi.mock('@/lib/sync/role', () => ({ assertDataWritable: vi.fn() }));

const updates = await import('@/app/api/updates/runs/[id]/route');
const backups = await import('@/app/api/backup/runs/[id]/route');
const tokens = await import('@/app/api/settings/service-tokens/[id]/route');

const context = { params: Promise.resolve({ id: 'r1' }) };
const request = () => new Request('http://strix.test/api/x', { method: 'DELETE' });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe.each([
  ['Updates', () => updates.GET(request(), context)],
  ['Sicherungen', () => backups.GET(request(), context)],
  ['API-Keys', () => tokens.DELETE(request(), context)],
])('%s', (_name, call) => {
  it('404, wenn es die Zeile nicht gibt', async () => {
    db.findDocument.mockResolvedValueOnce(null);
    expect((await call()).status).toBe(404);
  });

  it('500, wenn die Datenbank nicht antwortet', async () => {
    db.findDocument.mockRejectedValueOnce(new Error('Verbindung weg'));
    expect((await call()).status).toBe(500);
  });
});
