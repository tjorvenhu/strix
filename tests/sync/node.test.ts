import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApplyState } from '@/lib/sync/types';

/** Die Auskunft eines Folgeknotens: ob sein Stand noch so liegt, wie er übernommen wurde. */

const reads = vi.hoisted(() => ({ files: 0, data: 0 }));

vi.mock('@/lib/sync/store', () => ({
  getSyncSettings: async () => ({
    role: 'replica',
    nodeId: 'b'.repeat(32),
    primary: null,
    applied: { fingerprint: 'f', seq: 1, at: '2026-12-01T10:00:00.000Z', localFingerprint: 'gleich', dataFingerprint: 'd', localDataFingerprint: 'gleich' },
  }),
}));
vi.mock('@/lib/sync/bundle', () => ({
  ROOT_DIRS: {},
  localFingerprint: () => {
    reads.files += 1;
    return 'gleich';
  },
}));
vi.mock('@/lib/sync/data-collect', () => ({
  localDataFingerprint: async () => {
    reads.data += 1;
    return 'gleich';
  },
}));
vi.mock('@/lib/settings', () => ({ getSettings: async () => ({ exposure: 'public' }) }));
vi.mock('@/lib/haproxy/provision', () => ({ probeProxy: async () => ({ version: '3.4.9' }) }));

const { nodeReport } = await import('@/lib/sync/node');

const apply = (state: ApplyState['state']): ApplyState => ({ seq: 2, state, startedAt: '2026-12-01T10:00:00.000Z', completedAt: null, steps: [], error: null });

beforeEach(() => {
  reads.files = 0;
  reads.data = 0;
});

describe('nodeReport', () => {
  it('liest während des Anwendens weder Dateien noch Daten: der Hauptknoten fragt alle anderthalb Sekunden', async () => {
    expect(await nodeReport(apply('running'))).toMatchObject({ intact: null, dataIntact: null });
    expect(reads).toEqual({ files: 0, data: 0 });
  });

  it('sieht danach und ohne Anwenden nach', async () => {
    expect(await nodeReport(apply('success'))).toMatchObject({ intact: true, dataIntact: true });
    expect(await nodeReport(null)).toMatchObject({ intact: true, dataIntact: true });
    expect(reads).toEqual({ files: 2, data: 2 });
  });
});
