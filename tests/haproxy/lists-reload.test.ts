import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SECTION_SEP } from '@/lib/shell';
import { addScope, applyGlobalSettings } from '@/lib/haproxy/config';
import { renderBaseConfig } from '@/lib/haproxy/base-config';

/** Eine Liste, die geschrieben und nicht geladen wurde, wird beim nächsten Abgleich nachgeholt. */

const machine = vi.hoisted(() => ({ config: '', files: new Map<string, string>(), check: 0, reload: 0, reloads: 0, fetched: true }));

vi.mock('@/lib/dns/delegation', () => ({ delegatedDomains: async () => [] }));
vi.mock('@/lib/sync/role', () => ({ assertProxyWritable: async () => undefined, isReplica: async () => false }));
vi.mock('@/lib/geoip/store', () => ({ geoipTable: async () => ({}) }));
vi.mock('@/lib/geoip/networks', async (original) => ({
  ...(await original<typeof import('@/lib/geoip/networks')>()),
  geoBlockFileContent: () => '192.0.2.0/24\n',
}));
vi.mock('@/lib/haproxy/blocklist-fetch', () => ({ ensureBlocklists: async () => undefined, fetchBlocklist: async () => machine.fetched }));
vi.mock('@/lib/ssh', () => ({
  sshExec: vi.fn(async (_ssh: unknown, command: string) => {
    const out = (stdout: string, code = 0) => ({ code, stdout, stderr: code === 0 ? '' : stdout });
    if (command.includes(SECTION_SEP)) return out(['HAProxy version 3.4.0', 'ja', 'f'.repeat(64), machine.config].join(`\n${SECTION_SEP}\n`));
    if (command.startsWith("'sha256sum'")) return out([...machine.files].map(([path, digest]) => `${digest}  ${path}`).join('\n'));
    if (command.includes('strix-geo')) {
      const { createHash } = await import('node:crypto');
      machine.files.set('/etc/haproxy/strix-geo/CN.lst', createHash('sha256').update('192.0.2.0/24\n').digest('hex'));
      return out('');
    }
    if (command.startsWith("'haproxy' '-c'")) return out('kaputt', machine.check);
    if (command === "'strix-reload'") {
      machine.reloads++;
      return out('kein Socket', machine.reload);
    }
    return out('');
  }),
}));

const { refreshBlocklists, refreshGeoBlockFiles } = await import('@/lib/haproxy/provision');
const SERVER = { $id: 'local', name: 'test' } as never;
const BASE = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'STANDARD');
const protection = { blockedIps: [], blockedCountries: ['CN'], allowedCountries: [], rateLimit: null };

beforeEach(() => {
  Object.assign(machine, { config: applyGlobalSettings(BASE, { httpsLines: [], protection }), check: 0, reload: 0, reloads: 0, fetched: true });
  machine.files.clear();
  delete (globalThis as { __strix_lists_unloaded?: boolean }).__strix_lists_unloaded;
});

describe('Länderlisten', () => {
  it.each(['check', 'reload'] as const)('lädt HAProxy beim nächsten Mal, wenn %s scheiterte', async (stage) => {
    machine[stage] = 1;
    await expect(refreshGeoBlockFiles(SERVER)).rejects.toThrow();
    machine[stage] = 0;
    // Die Datei steht schon in der neuen Fassung da.
    expect(await refreshGeoBlockFiles(SERVER)).toBe('reloaded');
    expect(await refreshGeoBlockFiles(SERVER)).toBe('unchanged');
  });
});

describe('Sperrlisten', () => {
  it('holt das Neuladen nach, auch wenn die Quelle nichts Neues hat', async () => {
    const { syncShield } = await import('@/lib/haproxy/config');
    const { DEFAULT_SHIELD } = await import('@/lib/haproxy/shield');
    machine.config = syncShield(BASE, { settings: { ...DEFAULT_SHIELD, lists: ['spamhaus'] } });
    machine.reload = 1;
    await expect(refreshBlocklists(SERVER)).rejects.toThrow();
    Object.assign(machine, { reload: 0, fetched: false });
    expect(await refreshBlocklists(SERVER)).toBe('reloaded');
    expect(await refreshBlocklists(SERVER)).toBe('unchanged');
  });

  it('nimmt auch eine ausstehende Länderliste mit', async () => {
    machine.reload = 1;
    await expect(refreshGeoBlockFiles(SERVER)).rejects.toThrow();
    machine.reload = 0;
    expect(await refreshBlocklists(SERVER)).toBe('reloaded');
  });
});
