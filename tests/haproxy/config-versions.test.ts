import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';
import { SECTION_SEP, HEREDOC_DELIMITER } from '@/lib/shell';
import { addScope, addService, replaceService, type CreateServiceInput } from '@/lib/haproxy/config';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { syncEdge } from '@/lib/haproxy/edge';
import { COLLECTIONS, type HaproxyConfigVersion, type HaproxyRun } from '@/lib/types';

/**
 * Fassungen von `haproxy.cfg`, gegen ein echtes Postgres und eine nachgebaute
 * Maschine: was festgehalten wird, dass nichts doppelt dasteht und nichts über
 * die Grenze hinaus, und dass das Zurückholen denselben Weg nimmt wie jeder
 * andere Vorgang (prüfen, Backup, einsetzen, neu laden, bei Fehler zurück).
 *
 * Läuft nur mit `TEST_DATABASE_URL` (`tests/helpers/test-database.ts`).
 */

const CFG = '/etc/haproxy/haproxy.cfg';

const machine = vi.hoisted(() => ({
  files: new Map<string, string>(),
  missing: new Set<string>(),
  checkCode: 0,
  /** Wie oft das Neuladen noch scheitert. */
  reloadFails: 0,
  log: [] as string[],
}));

function words(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((match) => match[1].replace(/'\\''/g, "'"));
}

vi.mock('@/lib/notifications', () => ({ notify: vi.fn(async () => 'disabled') }));
vi.mock('@/lib/ssh', () => ({
  sshExec: vi.fn(async (_ssh: unknown, command: string) => {
    const { files, log } = machine;
    const out = (stdout: string, code = 0) => ({ code, stdout, stderr: code === 0 ? '' : stdout });
    const sum = () => createHash('sha256').update(files.get(CFG) ?? '').digest('hex');

    if (command.includes(SECTION_SEP) || command.startsWith('haproxy -v')) {
      return out(['HAProxy version 3.4.0-abc 2026/01/01', 'ja', sum(), files.get(CFG) ?? ''].join(`\n${SECTION_SEP}\n`));
    }
    // Die Seiten der Passwortsperre: noch keine da, also schreibt der Vorgang sie.
    if (/^'(sha256sum|mkdir)' .*strix-lock/.test(command.split('\n')[0])) return out('');
    if (command.startsWith(`sha256sum '${CFG}'`)) return out(`${sum()}\n`);
    if (command === `'cat' '${CFG}'`) return files.has(CFG) ? out(files.get(CFG)!) : out('cat: no such file', 1);
    if (command.startsWith("'tee' ")) {
      files.set(
        words(command)[1],
        command.slice(command.indexOf('\n') + 1, command.lastIndexOf(`\n${HEREDOC_DELIMITER}`) + 1)
      );
      return out('');
    }
    if (command.startsWith("'cp' ")) {
      const [from, to] = words(command).slice(-2);
      files.set(to, files.get(from)!);
      log.push(to === CFG ? 'einsetzen' : 'backup');
      return out('');
    }
    if (command.startsWith("'haproxy' '-c'")) {
      log.push('prüfen');
      return out('', machine.checkCode);
    }
    if (command === "'strix-reload'") {
      log.push('laden');
      return machine.reloadFails-- > 0 ? out('bind: Address already in use', 1) : out('');
    }
    if (command.startsWith('test -e ')) {
      return out(words(command).map((file) => (machine.missing.has(file) ? 'nein' : 'ja')).join('\n'));
    }
    if (command.startsWith("'rm' ") || command.startsWith('printf') || command.startsWith('for f in') || command.startsWith("'awk'")) return out('');
    if (command.startsWith('ls -1 ')) return out('1\n');
    throw new Error(`Die nachgebaute Maschine kennt dieses Kommando nicht: ${command.slice(0, 120)}`);
  }),
}));

const INPUT: CreateServiceInput = {
  scope: 'STRIX',
  id: 'strix',
  domains: ['strix.example.org'],
  servers: [{ name: 'server1', target: '127.0.0.1:7080', weight: null }],
  redirect: null,
  routes: [],
  balance: null,
  sticky: false,
  lockedDomains: [],
  passwordLock: null,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
};
const LOCK = { salt: 'ab'.repeat(16), hash: 'cd'.repeat(32), token: 'ef'.repeat(32) };

const BASE = renderBaseConfig({ ipv6: false, errorStatuses: [503] });
const SURFACE = addService(addScope(BASE, 'STRIX'), INPUT);
const APP: CreateServiceInput = { ...INPUT, scope: 'KUNDEN', id: 'app', domains: ['app.example.org'], lockedDomains: ['app.example.org'], passwordLock: LOCK };
const app = (target: string) => ({ ...APP, servers: [{ name: 'server1', target, weight: null }] });
const V1 = addService(addScope(SURFACE, 'KUNDEN'), app('10.0.0.5:80'));
const V2 = replaceService(V1, 'app', app('10.0.0.6:80'));

const SCHEMA = `strix_test_versions_${process.pid}`;
const actor = { userId: 'u1', email: 'max@example.org', ip: null };

let db: typeof import('@/lib/db');
let store: typeof import('@/lib/haproxy/config-version-store');
let versions: typeof import('@/lib/haproxy/config-versions');
let runner: typeof import('@/lib/haproxy/runner');
let settings: typeof import('@/lib/settings');
let dataDir: string;

const suite = TEST_DATABASE_URL ? describe : describe.skip;
if (!TEST_DATABASE_URL) announceSkip('tests/haproxy/config-versions');

const origin = (by = 'max@example.org') => ({ cause: 'update' as const, by, subject: 'app', runId: null });

async function finished(runId: string): Promise<HaproxyRun> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const run = await db.getDocument<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, runId);
    if (run.status !== 'running') return run;
    if (Date.now() > deadline) throw new Error('Der Lauf wird nicht fertig.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Jede Fassung samt Inhalt, die neueste zuerst. */
const allVersions = () =>
  db.listDocuments<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, [db.Query.orderDesc('savedAt'), db.Query.limit(store.VERSIONS_KEEP)]);

/** Zwei Fassungen, die zweite steht in der Datei. */
async function twoVersions(before = V1, after = V2): Promise<string> {
  await store.saveVersion(before, origin());
  await store.saveVersion(after, origin());
  machine.files.set(CFG, after);
  return (await allVersions())[1].$id;
}

suite('Fassungen der Konfiguration', () => {
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-versions-'));
    process.env.STRIX_DATA_DIR = dataDir;
    await createTestSchema(SCHEMA);
    db = await import('@/lib/db');
    store = await import('@/lib/haproxy/config-version-store');
    versions = await import('@/lib/haproxy/config-versions');
    runner = await import('@/lib/haproxy/runner');
    settings = await import('@/lib/settings');
    await settings.getSettings();
  }, 30_000);

  afterAll(async () => {
    await (await import('@/lib/db/postgres-driver')).closeDatabase();
    await dropTestSchema(SCHEMA);
    delete process.env.STRIX_DATA_DIR;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    for (const row of await db.listAll(COLLECTIONS.HAPROXY_VERSIONS)) await db.deleteDocument(COLLECTIONS.HAPROXY_VERSIONS, row.$id);
    machine.files = new Map([[CFG, V1]]);
    machine.missing.clear();
    machine.checkCode = 0;
    machine.reloadFails = 0;
    machine.log = [];
  });

  describe('Speichern', () => {
    it('legt den Text nur verschlüsselt ab und bekommt ihn Zeichen für Zeichen zurück', async () => {
      await store.saveVersion(V1, origin());
      const [row] = await allVersions();
      expect(row).toMatchObject({ cause: 'update', by: 'max@example.org', subject: 'app', sha256: createHash('sha256').update(V1).digest('hex') });
      expect(store.openConfig(row.content)).toBe(V1);
      const stored = JSON.stringify(row);
      for (const secret of [...Object.values(LOCK), 'app.example.org']) expect(stored).not.toContain(secret);
    });

    it('hält denselben Inhalt nur einmal, ein wiedergekommener rückt nach vorn', async () => {
      await store.saveVersion('a\n', origin());
      await store.saveVersion('a\n', origin('eva@example.org'));
      expect(await allVersions()).toHaveLength(1);
      expect((await allVersions())[0].by).toBe('max@example.org');

      await store.saveVersion('b\n', origin());
      await store.saveVersion('a\n', origin('eva@example.org'));
      const rows = await allVersions();
      expect(rows.map((row) => store.openConfig(row.content))).toEqual(['a\n', 'b\n']);
      expect(rows[0].by).toBe('eva@example.org');
    });

    it('behält nur die letzten 50', async () => {
      for (let i = 1; i <= store.VERSIONS_KEEP + 3; i++) await store.saveVersion(`stand ${i}\n`, origin());
      const all = await db.listAll<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS);
      expect(all).toHaveLength(50);
      const texts = (await allVersions()).map((row) => store.openConfig(row.content));
      expect(texts[0]).toBe('stand 53\n');
      expect(texts.at(-1)).toBe('stand 4\n');
    });

    it('hält vor dem Schreiben fest, was von Hand geändert wurde', async () => {
      const capture = () => store.captureConfig({}, 'before');
      expect(await capture()).toBe(true);
      expect((await allVersions()).map((row) => row.cause)).toEqual(['initial']);
      // Unverändert: nichts Neues.
      await capture();
      expect(await allVersions()).toHaveLength(1);

      machine.files.set(CFG, `${V1}# von Hand\n`);
      await capture();
      const [latest] = await allVersions();
      expect(latest).toMatchObject({ cause: 'manual', by: null, runId: null });
      expect(store.openConfig(latest.content)).toContain('# von Hand');
    });

    it('meldet einen Fehler, statt den Vorgang aufzuhalten', async () => {
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      machine.files.delete(CFG);
      expect(await store.captureConfig({}, 'before')).toBe(false);
      quiet.mockRestore();
    });
  });

  describe('Vergleichen', () => {
    it('zeigt den Weg von heute zur Fassung, ohne Hashes und Schlüssel', async () => {
      const other = { ...app('10.0.0.6:80'), passwordLock: { ...LOCK, token: '12'.repeat(32) } };
      const id = await twoVersions(V1, replaceService(V1, 'app', other));
      const { diff, version } = await versions.getConfigVersionDiff(id);
      expect(version.current).toBe(false);
      const lines = diff.hunks.flat();
      const changed = (kind: string) => lines.filter((line) => line.kind === kind).map((line) => line.text.trim());
      expect(changed('added')).toContainEqual(expect.stringContaining('10.0.0.5:80'));
      expect(changed('removed')).toContainEqual(expect.stringContaining('10.0.0.6:80'));
      // Das geänderte Geheimnis fällt auf, ohne dazustehen.
      expect(changed('added')).toContain('acl pass_app req.cook(strix_lock_app) -m str ***');
      expect(changed('removed')).toContain('acl pass_app req.cook(strix_lock_app) -m str ***');
      const text = JSON.stringify(diff);
      for (const secret of [...Object.values(LOCK), other.passwordLock.token]) expect(text).not.toContain(secret);
    });

    it('sagt in der Liste, was heute gilt und ob jemand von Hand geändert hat', async () => {
      await twoVersions();
      const list = await versions.listConfigVersions();
      expect(list).toMatchObject({ keep: 50, changedOutside: false });
      expect(list.versions.map((version) => version.current)).toEqual([true, false]);
      expect(JSON.stringify(list)).not.toContain('content');

      machine.files.set(CFG, `${V2}# von Hand\n`);
      expect((await versions.listConfigVersions()).changedOutside).toBe(true);
    });

    it('kennt eine Fassung nicht, die es nicht gibt', async () => {
      await expect(versions.getConfigVersionDiff('gibt-es-nicht')).rejects.toMatchObject({ status: 404 });
    });
  });

  it('liest die Liste ohne Inhalt und kennt nur Läufe, die es noch gibt', async () => {
    const query = await import('@/lib/db/config-version-query');
    await twoVersions();
    const infos = await query.readVersionInfos(store.VERSIONS_KEEP);
    expect(infos).toEqual((await allVersions()).map(({ content: _content, ...info }) => info));
    expect(await query.readVersionInfos(1)).toEqual(infos.slice(0, 1));

    const run = await db.createDocument<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, { status: 'success', startedAt: new Date().toISOString() });
    expect(await query.knownRuns([run.$id, 'f'.repeat(32)])).toEqual(new Set([run.$id]));
    expect(await query.knownRuns([])).toEqual(new Set());
  });

  describe('Zurückholen', () => {
    it('läuft wie jeder Vorgang und lässt den heutigen Stand als Fassung stehen', async () => {
      const id = await twoVersions();
      machine.files.set(CFG, `${V2}# von Hand\n`);
      const { runId } = await versions.startConfigRestore(id, actor, false);
      const run = await finished(runId);

      expect(run).toMatchObject({ status: 'success', action: 'version-restore', triggeredBy: 'max@example.org' });
      expect(machine.log).toEqual(['prüfen', 'backup', 'einsetzen', 'laden']);
      expect(machine.files.get(CFG)).toBe(V1);

      const rows = await allVersions();
      expect(rows.map((row) => row.cause)).toEqual(['version-restore', 'manual', 'update']);
      expect(rows[0]).toMatchObject({ $id: id, by: 'max@example.org', runId });
      expect(store.openConfig(rows[1].content)).toContain('# von Hand');

      // Der Eintrag im Protokoll entsteht neben dem Lauf und kann einen Augenblick später da sein.
      const audit = await vi.waitFor(async () => {
        const rows = await db.listAll<{ action: string }>(COLLECTIONS.AUDIT_LOGS);
        expect(rows.map((row) => row.action)).toContain('haproxy_version_restored');
        return rows;
      });
      const written = JSON.stringify([audit, await db.listAll(COLLECTIONS.HAPROXY_RUNS)]);
      for (const secret of Object.values(LOCK)) expect(written).not.toContain(secret);
    });

    it('setzt nichts ein, wenn haproxy -c ablehnt', async () => {
      const id = await twoVersions();
      machine.checkCode = 1;
      const run = await finished((await versions.startConfigRestore(id, actor, false)).runId);
      expect(run.status).toBe('error');
      expect(machine.log).toEqual(['prüfen']);
      expect(machine.files.get(CFG)).toBe(V2);
    });

    it('stellt den alten Stand wieder her, wenn das Neuladen scheitert, und speichert nichts Neues', async () => {
      const id = await twoVersions();
      machine.reloadFails = 1;
      const run = await finished((await versions.startConfigRestore(id, actor, false)).runId);
      expect(run.status).toBe('error');
      expect(machine.log).toEqual(['prüfen', 'backup', 'einsetzen', 'laden', 'einsetzen', 'laden']);
      expect(machine.files.get(CFG)).toBe(V2);
      expect((await versions.listConfigVersions()).versions.map((version) => version.current)).toEqual([true, false]);
    });

    /** Abgelehnt vor dem Lauf, mit diesem Text, und an der Datei ändert sich nichts. */
    async function refused(id: string, text: string) {
      const before = machine.files.get(CFG);
      const runs = (await db.listAll(COLLECTIONS.HAPROXY_RUNS)).length;
      await expect(versions.startConfigRestore(id, actor, false)).rejects.toMatchObject({ status: 409, message: expect.stringContaining(text) });
      expect((await db.listAll(COLLECTIONS.HAPROXY_RUNS)).length).toBe(runs);
      expect(machine.files.get(CFG)).toBe(before);
      expect(machine.log).toEqual([]);
    }

    it('lehnt den heutigen Stand ab', async () => {
      await twoVersions();
      await refused((await allVersions())[0].$id, 'heutige Stand');
    });

    it('sagt, welche Datei fehlt', async () => {
      const id = await twoVersions();
      machine.missing.add('/etc/haproxy/errors/503.http');
      await refused(id, 'Fehlerseite, die es nicht mehr gibt: errors/503.http');
    });

    it('nennt Domains, für die das Zertifikat fehlt', async () => {
      await refused(await twoVersions(V1, SURFACE), 'kein gültiges Zertifikat mehr gibt: app.example.org');
    });

    it('fragt nach, wenn sich ändert, von wo HAProxy das PROXY-Protokoll erwartet', async () => {
      const caller = { ...actor, ip: '192.0.2.7' };
      const withBalancer = await twoVersions(syncEdge(V1, ['192.0.2.0/24']), V2);
      expect(await versions.restoreWarning(withBalancer, caller.ip)).toMatchObject({ params: { ip: caller.ip } });
      expect(await versions.restoreWarning(withBalancer, '198.51.100.7')).toBeNull();
      await expect(versions.startConfigRestore(withBalancer, caller, false)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('PROXY-Protokoll') });
      expect(machine.log).toEqual([]);
      expect((await finished((await versions.startConfigRestore(withBalancer, caller, true)).runId)).status).toBe('success');

      // Und andersherum: die Fassung kennt den Load Balancer nicht, der es heute schickt.
      const without = (await allVersions()).find((row) => store.openConfig(row.content) === V2)!.$id;
      machine.log = [];
      await refused(without, 'Schalten Sie es dort');
    });

    it('lässt das Ziel der Oberfläche nicht wegfallen', async () => {
      const row = await settings.getSettings();
      await db.updateDocument(COLLECTIONS.SETTINGS, row.$id, { publicUrl: 'https://strix.example.org' });
      try {
        await refused(await twoVersions(BASE, V1), 'https://strix.example.org');
      } finally {
        await db.updateDocument(COLLECTIONS.SETTINGS, row.$id, { publicUrl: null });
      }
    });

    it('geht auf einem Folgeknoten nicht', async () => {
      const id = await twoVersions();
      const { updateSyncSettings } = await import('@/lib/sync/store');
      await updateSyncSettings({ role: 'replica' });
      try {
        await refused(id, 'Folgeknoten');
      } finally {
        await updateSyncSettings({ role: 'single' });
      }
    });
  });

  it('hält auch einen gewöhnlichen Vorgang fest, mit Lauf und Auslöser', async () => {
    const run = await runner.startHaproxyRun({
      server: (await import('@/lib/helpers')).localServer(),
      action: 'scope-add',
      serviceId: 'intern',
      actor,
    });
    expect((await finished(run.$id)).status).toBe('success');
    const rows = await allVersions();
    expect(rows.map((row) => row.cause)).toEqual(['scope-add', 'initial']);
    expect(rows[0]).toMatchObject({ runId: run.$id, by: 'max@example.org', subject: 'intern' });
    expect(store.openConfig(rows[0].content)).toBe(machine.files.get(CFG));
  });
});
