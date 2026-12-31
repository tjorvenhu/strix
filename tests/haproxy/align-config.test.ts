import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SECTION_SEP } from '@/lib/shell';
import { addScope, FORMER_ADMIN_ACL, LOCK_PAGE_DIR, syncShield } from '@/lib/haproxy/config';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { DEFAULT_SHIELD, parseShield, shieldLines, shieldOutdated } from '@/lib/haproxy/shield';

/** Was Strix ohne Zutun an HAProxy schreibt: die Schutzregeln nach einem Update, die Seiten der Passwortabfrage. */

const machine = vi.hoisted(() => ({ config: '', origins: [] as unknown[], log: [] as string[], replica: false }));

vi.mock('@/lib/sync/role', () => ({ assertProxyWritable: async () => undefined, isReplica: async () => machine.replica }));
vi.mock('@/lib/settings', async (original) => ({
  ...(await original<typeof import('@/lib/settings')>()),
  getSettings: async () => ({ experimental: ['patterns', 'behaviour', 'lists', 'bot'], publicUrl: null }),
}));
vi.mock('@/lib/auth/site-access', () => ({ siteAccessOutdated: async () => false, accessContext: async () => ({ port: 3000, generations: new Map(), groups: new Map(), returnTo: null }) }));
vi.mock('@/lib/haproxy/config-version-store', () => ({
  captureConfig: async () => true,
  withConfigOrigin: (origin: unknown, fn: () => Promise<unknown>) => (machine.origins.push(origin), fn()),
}));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const readFile = (file: string, ...rest: []) => (file === '/etc/haproxy/haproxy.cfg' ? Promise.resolve(machine.config) : real.readFile(file, ...rest));
  return { ...real, default: { ...real, readFile }, readFile };
});
vi.mock('@/lib/ssh', () => {
  let staged = '';
  return {
    sshExec: vi.fn(async (_ssh: unknown, command: string) => {
      const out = (stdout: string) => ({ code: 0, stdout, stderr: '' });
      if (command.includes(SECTION_SEP)) return out(['HAProxy version 3.4.0', 'ja', 'f'.repeat(64), machine.config].join(`\n${SECTION_SEP}\n`));
      if (command.startsWith('sha256sum')) return out('f'.repeat(64));
      if (command.startsWith("'cat'")) return out(machine.config);
      if (command.startsWith("'tee' '/etc/haproxy/haproxy.cfg.strix-new'")) staged = command.slice(command.indexOf('\n') + 1, command.lastIndexOf('\n') + 1);
      if (command.startsWith("'cp' '/etc/haproxy/haproxy.cfg.strix-new'")) machine.config = staged;
      if (command.startsWith("'haproxy' '-c'")) {
        machine.log.push('prüfen');
        await new Promise((resolve) => setTimeout(resolve, 20));
        machine.log.push('geprüft');
      }
      if (command === "'strix-reload'") machine.log.push('laden');
      return out('');
    }),
  };
});

const { refreshSiteAccess } = await import('@/lib/haproxy/site-access-refresh');
const { followPageChanges } = await import('@/lib/haproxy/page-design-apply');
const { withProxyLock } = await import('@/lib/haproxy/provision');

const BASE = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'STANDARD');
const TODAY = syncShield(BASE, { settings: { ...DEFAULT_SHIELD, probes: 'block', freePaths: ['/hook'] } });
const block = (lines: string[]) => lines.map((line) => `    ${line}\n`).join('');
const state = parseShield(TODAY, FORMER_ADMIN_ACL)!;
const BEFORE = TODAY.replace(block(shieldLines(state, false)), () => block(shieldLines(state, false, { admin: null })));

beforeEach(() => Object.assign(machine, { config: BEFORE, origins: [], log: [], replica: false }));

describe('Schutzregeln nach einem Update', () => {
  it('kommen ohne Zutun auf die heutige Fassung, als eigener Eintrag unter „Fassungen“', async () => {
    expect(shieldOutdated(machine.config, FORMER_ADMIN_ACL)).toBe(true);
    await refreshSiteAccess();
    expect(machine.config).toBe(TODAY);
    expect(machine.origins).toEqual([{ cause: 'upgrade', by: null, subject: null, runId: null }]);
    await refreshSiteAccess();
    expect(machine.origins).toHaveLength(1);
  });

  it('rührt auf einem Folgeknoten und an einem von Hand geänderten Block nichts an', async () => {
    machine.replica = true;
    await refreshSiteAccess();
    expect(machine.config).toBe(BEFORE);
    machine.replica = false;
    const byHand = BEFORE.replace('deny_status 403 if strix_probe', 'deny_status 418 if strix_probe');
    machine.config = byHand;
    await refreshSiteAccess();
    expect(machine.config).toBe(byHand);
  });
});

describe('Seiten der Passwortabfrage', () => {
  it('werden unter der Sperre geschrieben und geprüft', async () => {
    machine.config = `${BASE}\n# ${LOCK_PAGE_DIR}/lock.html\n`;
    const pages = followPageChanges({ $id: 'local', name: 'test' } as never, { userId: 'u', userEmail: 'u' }, 'Test').catch(() => undefined);
    // Steht an, sobald die Fehlerseiten fertig sind, also neben den Seiten der Passwortabfrage.
    const other = withProxyLock('local', async () => {
      machine.log.push('anderer beginnt');
      await new Promise((resolve) => setTimeout(resolve, 60));
      machine.log.push('anderer fertig');
    });
    await Promise.all([pages, other]);
    expect(machine.log).toEqual(['anderer beginnt', 'anderer fertig', 'prüfen', 'geprüft', 'laden']);
  });
});
