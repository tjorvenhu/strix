import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HaproxyStep } from '@/lib/types';

/** Strix ersetzt sich selbst: erst, wenn in diesem Prozess nichts mehr läuft, das dabei halb liegen bliebe. */

const world = vi.hoisted(() => ({ work: null as string | null, started: [] as string[], removed: [] as string[], row: {} as Record<string, unknown> }));
vi.mock('@/lib/updates/busy', () => ({ workInProgress: () => world.work }));
vi.mock('@/lib/db', async (original) => ({
  ...(await original<typeof import('@/lib/db')>()),
  listDocuments: async () => [],
  createDocument: async (_collection: string, data: object) => ({ $id: 'lauf', ...data }),
  updateDocument: async (_collection: string, _id: string, patch: object) => Object.assign(world.row, patch),
}));
vi.mock('@/lib/audit', () => ({ logAudit: async () => undefined }));
vi.mock('@/lib/notifications', () => ({ notify: async () => undefined }));
vi.mock('@/lib/backup/restore', () => ({ restoreActive: () => false }));
vi.mock('@/lib/updates/check', () => ({ bundledImageState: async () => ({ relation: 'differs' }), checkUpdatesAfterNow: async () => [] }));
vi.mock('@/lib/docker', () => ({
  haproxyContainerName: () => 'strix-haproxy',
  ownContainer: () => 'eigener',
  containerInfo: async () => ({ version: '1.1.0', imageId: 'alt' }),
  engine: {
    inspectContainer: async () => ({ Id: 'eigener', Image: 'alt', Config: { Image: 'ghcr.io/x/strix:latest' }, Mounts: [] }),
    inspectImage: async (name: string) => ({ Id: name === 'alt' ? 'alt' : 'neu', Config: {} }),
    pullImage: async () => undefined,
    findContainer: async () => null,
    createContainer: async () => undefined,
    start: async (name: string) => void world.started.push(name),
    removeContainer: async (name: string) => void world.removed.push(name),
  },
}));

const { startUpdate } = await import('@/lib/updates/apply');
const steps = () => JSON.parse(String(world.row.steps ?? '[]')) as HaproxyStep[];

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(world, { work: null, started: [], removed: [], row: {} });
  (globalThis as { __strixUpdateRunning?: boolean }).__strixUpdateRunning = false;
});
afterEach(() => vi.useRealTimers());

const begin = () => startUpdate('strix', { userId: 'u1', userEmail: 'admin@example.org' });

describe('Übergabe an den Helfer', () => {
  it('beginnt gleich, wenn nichts läuft', async () => {
    await begin();
    await vi.advanceTimersByTimeAsync(10);
    expect(world.started).toEqual(['strix-updater']);
    expect(steps().map(({ label }) => label)).toEqual(['Abbild holen', 'Übergabe']);
  });

  it('wartet auf einen laufenden Vorgang und sagt, worauf', async () => {
    world.work = 'Zertifikate werden gerade erneuert. Danach geht es weiter.';
    await begin();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(world.started).toEqual([]);
    expect(steps().at(-1)).toEqual({ label: 'Auf laufende Vorgänge warten', ok: true, detail: world.work });
    world.work = null;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(world.started).toEqual(['strix-updater']);
  });

  it('gibt nach einer Stunde auf, ohne etwas anzufassen', async () => {
    world.work = 'Am Reverse-Proxy läuft noch ein Vorgang. Danach geht es weiter.';
    await begin();
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(world.started).toEqual([]);
    expect(world.removed).toEqual(['strix-updater']);
    expect(world.row).toMatchObject({ status: 'error', error: expect.stringContaining('Nach einer Stunde') });
  });
});
