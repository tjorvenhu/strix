import { beforeEach, describe, it, expect, vi } from 'vitest';
import { settingsPatch, withDefaults } from '@/lib/settings';
import { readSettingsInput } from '@/lib/settings-actions';

/**
 * Selbsttätig aktualisiert sich nur noch Strix. HAProxy und acme.sh
 * kommen in der Fassung, die Strix mitbringt (`lib/updates/bundle.ts`).
 * Eine Zeile von vor dem Schalter hatte eine Liste je Bestandteil: wer dort
 * etwas selbsttätig aktualisieren ließ, bekommt Strix selbsttätig.
 */

const world = vi.hoisted(() => ({
  created: [] as unknown[],
  relation: 'differs',
  duringImageCheck: null as (() => void) | null,
}));
vi.mock('@/lib/db', async (original) => ({
  ...(await original<typeof import('@/lib/db')>()),
  listDocuments: vi.fn(async () => []),
  createDocument: vi.fn(async (_collection: string, data: object) => {
    world.created.push(data);
    return { $id: 'lauf', ...data };
  }),
  updateDocument: vi.fn(async () => ({})),
}));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications', () => ({ notify: vi.fn(async () => undefined) }));
vi.mock('@/lib/docker', () => ({
  haproxyContainerName: () => 'strix-haproxy',
  ownContainer: () => null,
  containerInfo: async () => null,
  // Der Lauf selbst soll hier stehen bleiben: geprüft wird nur, was ihn beginnen lässt.
  engine: { findContainer: () => new Promise(() => undefined) },
}));
vi.mock('@/lib/updates/check', () => ({
  bundledImageState: vi.fn(async () => {
    world.duringImageCheck?.();
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { relation: world.relation };
  }),
  checkUpdatesAfterNow: vi.fn(async () => []),
}));
vi.mock('@/lib/backup/restore', () => ({ restoreActive: () => false }));

const encrypt = (text: string) => text;

describe('withDefaults: autoUpdate', () => {
  it('schaltet es für eine neue Installation ein', () => {
    expect(withDefaults({}).autoUpdate).toBe(true);
  });

  it('übernimmt eine alte Liste: etwas darin heißt an, leer heißt aus', () => {
    expect(withDefaults({ autoUpdate: ['acme', 'haproxy'] as never }).autoUpdate).toBe(true);
    expect(withDefaults({ autoUpdate: [] as never }).autoUpdate).toBe(false);
  });

  it('übernimmt den Schalter von vor der Liste und gibt ihn nicht weiter', () => {
    const off = withDefaults({ autoUpdateHaproxy: false } as never);
    expect(off.autoUpdate).toBe(false);
    expect('autoUpdateHaproxy' in off).toBe(false);
    expect(withDefaults({ autoUpdateHaproxy: true } as never).autoUpdate).toBe(true);
  });

  it('nimmt einen gespeicherten Schalter, wie er ist', () => {
    expect(withDefaults({ autoUpdate: false }).autoUpdate).toBe(false);
  });
});

describe('autoUpdate über die API', () => {
  it('setzt den Schalter', () => {
    const current = withDefaults({});
    expect(settingsPatch({ autoUpdate: false }, current, encrypt).autoUpdate).toBe(false);
    expect(settingsPatch({ autoUpdate: true }, current, encrypt).autoUpdate).toBe(true);
  });

  it('lehnt die Liste je Bestandteil und den alten Schalter für HAProxy ab, statt sie still zu übergehen', () => {
    expect(() => readSettingsInput({ autoUpdate: ['haproxy'] })).toThrow();
    expect(() => readSettingsInput({ autoUpdateHaproxy: true })).toThrow();
    expect(readSettingsInput({ autoUpdate: true }).autoUpdate).toBe(true);
  });
});

describe('startUpdate: immer nur eines', () => {
  const flags = globalThis as unknown as { __strixUpdateRunning?: boolean; __strixBackupRunning?: boolean };
  const actor = { userId: 'u1', userEmail: 'admin@example.org' };

  beforeEach(() => {
    world.created = [];
    world.relation = 'differs';
    world.duringImageCheck = null;
    flags.__strixUpdateRunning = false;
    flags.__strixBackupRunning = false;
  });

  it('lässt von zwei Aufrufen zur selben Zeit einen durch', async () => {
    const { startUpdate } = await import('@/lib/updates/apply');
    const results = await Promise.allSettled([startUpdate('haproxy', actor), startUpdate('haproxy', actor)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(world.created).toHaveLength(1);
  });

  it('hält die Sperre schon, während es nach dem Abbild sieht, und gibt sie nach einer Absage frei', async () => {
    const { startUpdate } = await import('@/lib/updates/apply');
    let held: boolean | undefined;
    world.relation = 'same';
    world.duringImageCheck = () => (held = flags.__strixUpdateRunning);
    await expect(startUpdate('haproxy', actor)).rejects.toMatchObject({ status: 409 });
    expect(held).toBe(true);
    expect(flags.__strixUpdateRunning).toBe(false);
  });

  it('beginnt nicht während einer Sicherung', async () => {
    const { startUpdate } = await import('@/lib/updates/apply');
    flags.__strixBackupRunning = true;
    await expect(startUpdate('haproxy', actor)).rejects.toMatchObject({ status: 409 });
    expect(flags.__strixUpdateRunning).toBe(false);
  });
});
