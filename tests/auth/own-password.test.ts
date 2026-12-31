import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiError } from '@/lib/api';

/** Ein neuer Zugang mit allen Rechten verlangt das eigene Passwort, eine offene Sitzung reicht nicht. */

const RIGHT = 'Mein-Passwort-1';

const db = vi.hoisted(() => ({
  verify: vi.fn(async (_id: string, password: string) => password === 'Mein-Passwort-1'),
  createUser: vi.fn(async (input: object) => ({ $id: 'neu', name: 'Neu', email: 'neu@example.org', ...input })),
  setPassword: vi.fn(async () => undefined),
  setRole: vi.fn(async () => undefined),
  user: { $id: 'k1', name: 'Kim', email: 'kim@example.org', role: 'website', effectiveRole: 'website', blocked: false },
  hasPassword: true,
  startedAt: 0,
  fresh: true,
  createDocument: vi.fn(async (_c: string, doc: object) => ({ $id: 't1', prefix: 'strix_ab', ...doc })),
  updateDocument: vi.fn(async () => undefined),
  token: { $id: 't1', name: 'deploy', prefix: 'strix_ab', revokedAt: null, areas: 'proxy' as string | null },
}));

vi.mock('@/lib/session', () => ({
  requireCsrf: async () => undefined,
  requireSession: async () => ({ userId: 'ich', email: 'ich@example.org' }),
  getSession: async () => null,
  sessionStart: async () => ({ at: db.startedAt, fresh: db.fresh }),
}));
vi.mock('@/lib/auth/users', () => ({
  verifyPassword: db.verify,
  hasPassword: async () => db.hasPassword,
  createUser: db.createUser,
  setPassword: db.setPassword,
  setRole: db.setRole,
  getUser: async () => db.user,
  listUsers: async () => [],
  deleteUser: async () => undefined,
}));
vi.mock('@/lib/audit', () => ({ logAudit: async () => undefined, getClientIP: () => null }));
vi.mock('@/lib/sync/role', () => ({ assertDataWritable: async () => undefined }));
vi.mock('@/lib/db', async (original) => ({
  ...(await original<typeof import('@/lib/db')>()),
  listAll: async () => [],
  findDocument: async () => db.token,
  createDocument: db.createDocument,
  updateDocument: db.updateDocument,
}));

const { resetCounters } = await import('@/lib/rate-limit');
const { requireOwnPassword } = await import('@/lib/auth/own-password');
const users = await import('@/app/api/users/route');
const user = await import('@/app/api/users/[id]/route');
const tokens = await import('@/app/api/settings/service-tokens/route');
const token = await import('@/app/api/settings/service-tokens/[id]/route');

const request = (method: string, body: object) =>
  new Request('http://strix/x', { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const params = { params: Promise.resolve({ id: 'k1' }) };

beforeEach(() => {
  resetCounters();
  vi.clearAllMocks();
  Object.assign(db.user, { role: 'website', effectiveRole: 'website', blocked: false });
  db.token.areas = 'proxy';
  Object.assign(db, { hasPassword: true, startedAt: 0, fresh: true });
});

describe('die Prüfung', () => {
  const status = (password: unknown) =>
    requireOwnPassword({ userId: 'ich' }, password).then(
      () => 200,
      (err: ApiError) => err.status
    );

  it('sperrt nach fünf falschen, auch wenn alle zugleich kommen', async () => {
    const all = await Promise.all(Array.from({ length: 8 }, () => status('falsch')));
    expect(all.filter((code) => code === 429)).toHaveLength(3);
    expect(db.verify).toHaveBeenCalledTimes(5);
    expect(await status(RIGHT)).toBe(429);
  });

  it('nimmt von einem Konto ohne Passwort eine frische Anmeldung, sonst nichts', async () => {
    db.hasPassword = false;
    db.startedAt = Date.now() - 5 * 60_000;
    expect(await status(undefined)).toBe(200);
    expect(await status('geraten')).toBe(400);
    // Still wieder angemeldet, ohne dass der Anbieter gefragt hat.
    db.fresh = false;
    expect(await status(undefined)).toBe(403);
    db.fresh = true;
    db.startedAt = Date.now() - 16 * 60_000;
    expect(await status(undefined)).toBe(403);
    // Wer ein Passwort hat, kommt mit einer frischen Anmeldung allein nicht weiter.
    Object.assign(db, { hasPassword: true, startedAt: Date.now() });
    expect(await status(undefined)).toBe(400);
  });

  it('ein richtiges setzt den Zähler zurück, ein leeres zählt nicht', async () => {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 4; i++) expect(await status('falsch')).toBe(400);
      expect(await status('')).toBe(400);
      expect(await status(RIGHT)).toBe(200);
    }
  });
});

describe('Konten', () => {
  const NEW = { name: 'Neu', email: 'neu@example.org', password: 'Neues-Passwort-1' };

  it('ein Verwalter entsteht nur mit dem eigenen Passwort, auch ohne genannte Art', async () => {
    for (const body of [{ ...NEW, role: 'all' }, NEW, { ...NEW, role: 'all', ownPassword: NEW.password }]) {
      expect((await users.POST(request('POST', body))).status).toBe(400);
    }
    expect(db.createUser).not.toHaveBeenCalled();
    expect((await users.POST(request('POST', { ...NEW, role: 'all', ownPassword: RIGHT }))).status).toBe(200);
  });

  it('ein Konto nur für Websites entsteht ohne', async () => {
    expect((await users.POST(request('POST', { ...NEW, role: 'website' }))).status).toBe(200);
    expect(db.verify).not.toHaveBeenCalled();
  });

  it('zum Verwalter machen verlangt es, zurückstufen nicht', async () => {
    expect((await user.PATCH(request('PATCH', { role: 'all' }), params)).status).toBe(400);
    expect(db.setRole).not.toHaveBeenCalled();
    expect((await user.PATCH(request('PATCH', { role: 'all', ownPassword: RIGHT }), params)).status).toBe(200);

    Object.assign(db.user, { role: 'all', effectiveRole: 'all' });
    db.verify.mockClear();
    expect((await user.PATCH(request('PATCH', { role: 'website' }), params)).status).toBe(200);
    expect(db.verify).not.toHaveBeenCalled();
  });

  it('das Passwort eines Verwalters setzen verlangt es, das eines Kontos für Websites nicht', async () => {
    expect((await user.PATCH(request('PATCH', { password: 'Neues-Passwort-1' }), params)).status).toBe(200);
    db.setPassword.mockClear();
    // Auch, wenn „Alles“ nur von einer Benutzergruppe kommt.
    for (const role of ['all', 'website']) {
      Object.assign(db.user, { role, effectiveRole: 'all' });
      expect((await user.PATCH(request('PATCH', { password: 'Neues-Passwort-1' }), params)).status).toBe(400);
      expect((await user.PATCH(request('PATCH', { role: 'read', password: 'Neues-Passwort-1' }), params)).status).toBe(400);
    }
    db.user.blocked = true;
    expect((await user.PATCH(request('PATCH', { blocked: false }), params)).status).toBe(400);
    expect(db.setPassword).not.toHaveBeenCalled();
  });

  it('setzt kein Passwort, wenn sich die Rolle nicht ändern ließ', async () => {
    Object.assign(db.user, { role: 'all', effectiveRole: 'all' });
    db.setRole.mockRejectedValueOnce(Object.assign(new Error('letztes Konto'), { status: 409 }));
    await user.PATCH(request('PATCH', { role: 'read', password: 'Neues-Passwort-1', ownPassword: RIGHT }), params);
    expect(db.setRole).toHaveBeenCalledWith('k1', 'ich', { role: 'read' });
    expect(db.setPassword).not.toHaveBeenCalled();
  });
});

describe('API-Keys', () => {
  it('„Alles“ verlangt es, auch wenn kein Recht genannt ist', async () => {
    expect((await tokens.POST(request('POST', { name: 'deploy', access: 'all' }))).status).toBe(400);
    expect((await tokens.POST(request('POST', { name: 'deploy' }))).status).toBe(400);
    expect(db.createDocument).not.toHaveBeenCalled();
    expect((await tokens.POST(request('POST', { name: 'deploy', access: 'all', ownPassword: RIGHT }))).status).toBe(200);
    expect((await tokens.POST(request('POST', { name: 'deploy', access: 'proxy' }))).status).toBe(200);
  });

  it('auf „Alles“ heben verlangt es, senken und die Adressen eines solchen Keys nicht', async () => {
    expect((await token.PATCH(request('PATCH', { access: 'all' }), params)).status).toBe(400);
    expect(db.updateDocument).not.toHaveBeenCalled();
    db.token.areas = null;
    expect((await token.PATCH(request('PATCH', { access: 'all', allowedIps: ['10.0.0.0/8'] }), params)).status).toBe(200);
    expect((await token.PATCH(request('PATCH', { access: 'read' }), params)).status).toBe(200);
    expect(db.verify).not.toHaveBeenCalled();
  });
});
