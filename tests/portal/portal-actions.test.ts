import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Das Captive Portal einrichten und ändern: in welcher Reihenfolge, und was geschieht, wenn etwas davon scheitert. */

const world = vi.hoisted(() => ({
  log: [] as string[],
  minutes: 60,
  page: null as string | null,
  rows: [] as Record<string, unknown>[],
  refuse: new Map<string, string>(),
  /** Wer auf das Ende des Vorgangs an der Seite wartet. */
  waiting: [] as (() => void)[],
}));

const stream = (id: string) => ({ id, name: id, port: 1, servers: [], allowedSources: [], editable: true, portal: null });

vi.mock('@/lib/haproxy/api-actions', () => {
  const start = (what: string) => async (id: string, change: Record<string, unknown>) => {
    const reason = world.refuse.get(id);
    if (reason) throw new Error(reason);
    world.log.push(`${what} ${id} ${Object.keys(change).join('+')}`);
    return { runId: `lauf-${id}` };
  };
  return {
    createServiceRun: async () => {
      world.log.push('seite angelegt');
      return { runId: 'lauf-seite', serverId: 'local', serviceId: 'vpn' };
    },
    updateServiceRun: start('ziel'),
    updateStreamRun: start('stream'),
    deleteServiceRun: vi.fn(),
    withUserIds: async (body: object) => body,
  };
});
vi.mock('@/lib/haproxy/provision', () => ({
  probeProxy: async () => ({
    configReadable: true,
    services: world.page ? [{ id: 'vpn', domains: [world.page], portalPage: true, paused: false, editable: true, lockedDomains: [] }] : [],
    streams: ['ssh', 'db', 'rdp'].map(stream),
  }),
}));
vi.mock('@/lib/haproxy/streams', () => ({ isOpenToAll: () => true, streamLabel: (entry: { name: string }) => entry.name }));
vi.mock('@/lib/haproxy/protected', () => ({ surfaceTarget: () => null }));
vi.mock('@/lib/haproxy/runner', () => ({
  // Der Lauf steht an, bis der Test ihn beendet. Eine Frist gäbe vorher auf.
  waitForRun: (_id: string, timeout: number) =>
    new Promise((resolve) => {
      world.waiting.push(() => resolve({ status: 'error' }));
      if (timeout < Infinity) resolve({ status: 'running' });
    }),
}));
vi.mock('@/lib/settings', () => ({
  getSettings: async () => ({ publicUrl: null, portalMinutes: world.minutes }),
  updateSettings: async ({ portalMinutes }: { portalMinutes: number }) => {
    world.minutes = portalMinutes;
    world.log.push(`dauer ${portalMinutes}`);
    return { portalMinutes };
  },
}));
vi.mock('@/lib/db', () => ({
  NotFoundError: class extends Error {},
  createDocument: async (_collection: string, row: Record<string, unknown>) => {
    world.rows.push(row);
    return { ...row, $id: `zeile-${world.rows.length}` };
  },
}));
vi.mock('@/lib/audit', () => ({ logAudit: async () => undefined }));
vi.mock('@/lib/notifications', () => ({ notify: vi.fn(async () => 'sent') }));
vi.mock('@/lib/portal/names', () => ({
  readPortalNames: async () => ({ state: 'single', records: [], managed: false }),
  ensurePortalRecords: vi.fn(),
  removePortalRecords: vi.fn(async () => void world.log.push('alte namen weg')),
}));
vi.mock('@/lib/portal/grants', () => ({ activeAddresses: () => [], endGrant: vi.fn(), listGrants: async () => [] }));
vi.mock('@/lib/portal/sync', () => ({ syncPortal: async () => void world.log.push('angeglichen') }));

const { createPortal, updatePortal } = await import('@/lib/portal/actions');
const { notify } = await import('@/lib/notifications');
const actor = { userId: 'u', email: 'ada@example.org', ip: null } as never;
const choice = { entries: ['ssh', 'db', 'rdp'], users: ['u'], groups: [] };

beforeEach(() => {
  Object.assign(world, { log: [], minutes: 60, page: null, rows: [], refuse: new Map(), waiting: [] });
  vi.mocked(notify).mockClear();
});

describe('Einrichten', () => {
  it('prüft Dauer und Domain, bevor ein Vorgang beginnt', async () => {
    await expect(createPortal({ domain: 'vpn.example.org', minutes: 7 }, actor)).rejects.toThrow(/Dauer/);
    await expect(createPortal({ domain: 'keine domain', minutes: 15 }, actor)).rejects.toThrow();
    expect(world.log).toEqual([]);
  });

  it('trägt die Auswahl ein, wenn die Seite steht, auch mit gescheitertem DNS-Schritt, und nennt jeden Fehlschlag', async () => {
    world.refuse.set('db', 'Die Weiterleitung wurde von Hand geändert.');
    await createPortal({ domain: 'vpn.example.org', minutes: 60, ...choice }, actor);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(world.log.filter((line) => line.startsWith('stream'))).toEqual([]);

    // Er endet als Fehler, etwa am DNS-Eintrag. In der Datei steht die Seite trotzdem.
    world.page = 'vpn.example.org';
    for (const go of world.waiting) go();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(world.log.filter((line) => line.startsWith('stream'))).toHaveLength(2));
    expect(world.rows).toMatchObject([{ serviceId: 'db', status: 'error' }]);
  });

  it('trägt nichts ein, wenn die Seite nicht entstand', async () => {
    await createPortal({ domain: 'vpn.example.org', ...choice }, actor);
    for (const go of world.waiting) go();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(world.log).toEqual(['seite angelegt']);
  });
});

describe('Ändern', () => {
  beforeEach(() => void (world.page = 'vpn.example.org'));

  it('lässt nichts halb getan, wenn die Domain abgelehnt wird', async () => {
    world.refuse.set('vpn', 'Unter der Domain läuft schon ein Ziel.');
    await expect(updatePortal({ domain: 'neu.example.org', minutes: 15, ...choice }, actor)).rejects.toThrow(/schon ein Ziel/);
    expect([world.log, world.minutes]).toEqual([[], 60]);
    await expect(updatePortal({ minutes: 7, ...choice }, actor)).rejects.toThrow(/Dauer/);
    expect(world.log).toEqual([]);
  });

  it('beginnt mit der Seite, und ein Eintrag hält die übrigen nicht auf', async () => {
    world.refuse.set('db', 'Von Hand geändert.');
    const result = await updatePortal({ on: false, minutes: 15, ...choice }, actor);
    expect(world.log).toEqual(['ziel vpn paused', 'dauer 15', 'angeglichen', 'stream ssh portalUsers+portalGroups', 'stream rdp portalUsers+portalGroups']);
    // Der abgelehnte steht als gescheiterter Vorgang da und geht als Benachrichtigung hinaus.
    expect(result).toEqual({ runId: 'lauf-vpn', accessRunIds: ['lauf-ssh', 'zeile-1', 'lauf-rdp'] });
    expect(world.rows).toMatchObject([{ action: 'stream-update', serviceId: 'db', status: 'error', phase: 'done', error: 'Von Hand geändert.' }]);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'run_failed', entry: 'db', error: 'Von Hand geändert.' }));
  });

  it('gleicht bei einer längeren Dauer nichts an', async () => {
    await updatePortal({ minutes: 120 }, actor);
    expect(world.log).toEqual(['dauer 120']);
  });
});
