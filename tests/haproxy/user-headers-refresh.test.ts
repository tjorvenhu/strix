import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addService, type CreateServiceInput } from '@/lib/haproxy/config';
import { DEFAULT_USER_HEADERS, renderUserMap, USER_MAP_FILE } from '@/lib/haproxy/user-headers';
import { syncAccess } from '@/lib/haproxy/user-lock';

/** Ein neuer Name gilt ohne Neuladen: verglichen wird mit dem laufenden HAProxy, getauscht über den Socket. */

const machine = vi.hoisted(() => ({
  config: '', file: null as string | null, loaded: null as string | null, staged: '', readOnly: false, reloads: 0, locks: 0, name: 'Ada',
}));

const people = () => new Map([['ada', { name: machine.name, email: 'ada@example.org', groups: [] }]]);

vi.mock('@/lib/auth/site-access', () => ({ accessContext: async () => ({ people: people() }) }));
vi.mock('@/lib/haproxy/stats-ask', () => ({
  askHaproxy: async (command: string) => {
    if (machine.loaded === null) return null;
    if (command.startsWith('show map')) return machine.loaded.split('\n').filter(Boolean).map((line, i) => `0x${i} ${line}`).join('\n');
    if (machine.readOnly) return 'Permission denied';
    if (command.startsWith('prepare map')) return ((machine.staged = ''), 'New version created: 3\n');
    if (command.startsWith('add map @3')) machine.staged += command.slice(command.indexOf('\n') + 1);
    if (command.startsWith('commit map @3')) machine.loaded = machine.staged;
    return '';
  },
}));
vi.mock('@/lib/haproxy/provision', () => ({
  withProxyLock: async (_id: string, fn: () => Promise<unknown>) => (machine.locks++, fn()),
  ensureFiles: async (_ssh: unknown, _dir: string, [file]: { content: string }[]) => ((machine.file = file.content), { ok: true, detail: '' }),
  loadLists: async () => (machine.reloads++, (machine.loaded = machine.file)),
}));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const readFile = async (path: string) => {
    const text = path === '/etc/haproxy/haproxy.cfg' ? machine.config : path === USER_MAP_FILE ? machine.file : null;
    if (text === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return text;
  };
  return { ...real, default: { ...real, readFile }, readFile };
});

const { refreshUserMap } = await import('@/lib/haproxy/user-headers-refresh');

const SERVICE: CreateServiceInput = {
  scope: 'KUNDEN', id: 'wiki', domains: ['wiki.example.org'], servers: [{ name: '', target: '10.0.0.4:80', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: ['wiki.example.org'], passwordLock: null,
  userLock: { users: ['ada'], groups: [], key: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64') },
  responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false, backendTls: 'off',
};
const config = (patch: Partial<CreateServiceInput>) =>
  syncAccess(
    addService('frontend f\n    bind :443\n    # Globale HTTPS-Settings\n# END AUTO KUNDEN SERVICES\n# END AUTO KUNDEN BACKENDS\n', { ...SERVICE, ...patch }),
    { port: 7080, generations: new Map([['ada', 'aaaaaaaaaa']]), groups: new Map(), returnTo: null }
  );

beforeEach(() => {
  Object.assign(machine, { config: config({ userHeaders: { ...DEFAULT_USER_HEADERS } }), readOnly: false, reloads: 0, locks: 0, name: 'Ada' });
  machine.file = machine.loaded = renderUserMap(people());
});

describe('Name, E-Mail und Gruppen im laufenden HAProxy', () => {
  it('tun ohne Änderung nichts und warten auf keinen Vorgang', async () => {
    expect(await refreshUserMap()).toBe('unchanged');
    expect(machine.locks).toBe(0);
  });

  it('ein neuer Name gilt ohne Neuladen und steht danach in der Datei', async () => {
    machine.name = 'Ada Neu';
    expect(await refreshUserMap()).toBe('updated');
    expect(machine.loaded).toBe(renderUserMap(people()));
    expect(machine.file).toBe(machine.loaded);
    expect(machine.reloads).toBe(0);
  });

  it('fällt auf, wenn ein gescheiterter Vorgang nur die Datei geschrieben hat', async () => {
    machine.name = 'Ada Neu';
    machine.file = renderUserMap(people());
    expect(await refreshUserMap()).toBe('updated');
    expect(machine.loaded).toBe(machine.file);
  });

  it('darf der Socket nur lesen, lädt HAProxy neu', async () => {
    machine.name = 'Ada Neu';
    machine.readOnly = true;
    expect(await refreshUserMap()).toBe('reloaded');
    expect(machine.reloads).toBe(1);
  });

  it('steht HAProxy, reicht die Datei', async () => {
    machine.name = 'Ada Neu';
    machine.loaded = null;
    expect(await refreshUserMap()).toBe('updated');
    expect(machine.file).toBe(renderUserMap(people()));
    expect(machine.reloads).toBe(0);
  });

  it('ohne ein Ziel, das den Benutzer bekommt, gibt es nichts zu tun', async () => {
    machine.config = config({});
    machine.name = 'Ada Neu';
    expect(await refreshUserMap()).toBe('none');
    expect(machine.locks).toBe(0);
  });
});
