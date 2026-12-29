import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/**
 * Der Sicherungsschlüssel in den Einstellungen: er liegt verschlüsselt in der
 * Datenbank, nach außen geht nur, ob einer gesetzt ist, und ein Schlüssel, der
 * sich nicht mehr lesen lässt, gilt nicht stillschweigend als „keiner".
 * Die Datenbank ist hier eine Zeile im Speicher, die Verschlüsselung ist echt.
 */

const store = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  audit: [] as { action: string; details?: string }[],
  /** Was `listDocuments` liefert, je Collection. */
  lists: {} as Record<string, unknown[]>,
}));

vi.mock('@/lib/db', () => ({
  getSingleton: vi.fn(async (_collection: string, _id: string, defaults: Record<string, unknown>) => {
    store.row ??= { $id: 'main', ...defaults };
    return store.row;
  }),
  updateDocument: vi.fn(async (_collection: string, _id: string, patch: Record<string, unknown>) => {
    store.row = { ...(store.row ?? { $id: 'main' }), ...patch };
    return store.row;
  }),
  listDocuments: vi.fn(async (collection: string) => store.lists[collection] ?? []),
  getDocument: vi.fn(async () => Promise.reject(new Error('gibt es nicht'))),
  createDocument: vi.fn(),
  deleteWhere: vi.fn(),
  Query: { orderDesc: () => ({}), limit: () => ({}), equal: () => ({}), lessThan: () => ({}) },
  COLLECTIONS: { UPDATE_RUNS: 'update_runs', RESTORE_RUNS: 'restore_runs' },
}));
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async (entry: { action: string; details?: string }) => {
    store.audit.push(entry);
  }),
}));
vi.mock('@/lib/docker', () => ({ ownContainer: () => 'strix', engine: {} }));

process.env.STRIX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-backup-settings-'));
process.env.ENCRYPTION_KEY = 'test-encryption-key-at-least-32-characters-long';

const { ApiError } = await import('@/lib/api');
const { backupOverview, changeBackupPassphrase, changeBackupSettings } = await import('@/lib/backup/actions');
const { PASSPHRASE_UNREADABLE, getBackupSettings, passphraseState, readPassphrase } = await import('@/lib/backup/settings');
const { archiveNameFor, backupMissedSince, backupRunning, startBackup } = await import('@/lib/backup/run');
const { finalizeRestore, restoreActive } = await import('@/lib/backup/restore');

const ACTOR = { userId: 'u1', userEmail: 'admin@example.org', ip: '203.0.113.9' };
const PASSPHRASE = 'Ein Sicherungsschlüssel für den Test';

beforeEach(() => {
  store.row = null;
  store.audit = [];
  store.lists = {};
});

afterAll(() => {
  fs.rmSync(process.env.STRIX_DATA_DIR!, { recursive: true, force: true });
});

describe('der Sicherungsschlüssel in den Einstellungen', () => {
  it('ist ohne Angabe nicht gesetzt: die Vorgabe bleibt unverschlüsselt', async () => {
    const overview = await backupOverview();
    expect(overview.settings).toMatchObject({ encrypted: false, passphraseUnreadable: false });
    expect(readPassphrase(await getBackupSettings())).toBeNull();
    expect((await archiveNameFor(new Date(2026, 10, 24, 2, 30, 0))).fileName).toBe('strix-backup-20261124-023000.tar.gz');
  });

  it('liegt verschlüsselt in der Datenbank, und die Übersicht nennt ihn nicht', async () => {
    const overview = await changeBackupPassphrase(PASSPHRASE, ACTOR);
    expect(overview.settings).toMatchObject({ encrypted: true, passphraseUnreadable: false });

    const stored = String(store.row?.passphrase);
    expect(stored).not.toContain(PASSPHRASE);
    expect(stored).toMatch(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
    // Weder im Klartext noch als Chiffrat: nach außen geht nur „gesetzt".
    const sent = JSON.stringify(overview);
    expect(sent).not.toContain(PASSPHRASE);
    expect(sent).not.toContain(stored);
    expect(Object.keys(overview.settings).sort()).toEqual(['enabled', 'encrypted', 'hostPath', 'keep', 'passphraseUnreadable', 'time']);

    expect(readPassphrase(await getBackupSettings())).toBe(PASSPHRASE);
    expect(await archiveNameFor(new Date(2026, 10, 24, 2, 30, 0), '-vor-ruecksicherung')).toEqual({
      fileName: 'strix-backup-20261124-023000-vor-ruecksicherung.tar.gz.gpg',
      passphrase: PASSPHRASE,
    });
  });

  it('steht im Protokoll, ohne den Schlüssel selbst: gesetzt, geändert, entfernt', async () => {
    await changeBackupPassphrase(PASSPHRASE, ACTOR);
    await changeBackupPassphrase(`${PASSPHRASE} neu`, ACTOR);
    await changeBackupPassphrase(null, ACTOR);
    // Entfernen, wo nichts gesetzt ist, ist kein Ereignis.
    await changeBackupPassphrase(null, ACTOR);
    expect(store.audit.map((entry) => entry.action)).toEqual([
      'backup_encryption_set',
      'backup_encryption_set',
      'backup_encryption_removed',
    ]);
    expect(store.audit.map((entry) => entry.details)).toEqual([
      'Sicherungen werden verschlüsselt',
      'Sicherungsschlüssel geändert',
      'Sicherungen werden nicht mehr verschlüsselt',
    ]);
    expect(JSON.stringify(store.audit)).not.toContain(PASSPHRASE);
    expect((await backupOverview()).settings.encrypted).toBe(false);
  });

  it('lehnt einen Schlüssel ab, der die Regeln nicht erfüllt, und lässt den Stand, wie er ist', async () => {
    await changeBackupPassphrase(PASSPHRASE, ACTOR);
    for (const bad of ['zu kurz', ' mit Leerzeichen davor', 'zwei\nZeilen im Schlüssel', 42, undefined, '']) {
      await expect(changeBackupPassphrase(bad, ACTOR)).rejects.toBeInstanceOf(ApiError);
    }
    expect(readPassphrase(await getBackupSettings())).toBe(PASSPHRASE);
  });

  it('bleibt, wenn die übrigen Einstellungen geändert werden: API und MCP kommen an ihn nicht heran', async () => {
    await changeBackupPassphrase(PASSPHRASE, ACTOR);
    // Was die interne API und `update_backup_settings` aufrufen. Ein Feld `passphrase` im Rumpf zählt nicht.
    const overview = await changeBackupSettings({ keep: 7, passphrase: null, encrypted: false }, ACTOR);
    expect(overview.settings).toMatchObject({ keep: 7, encrypted: true });
    expect(readPassphrase(await getBackupSettings())).toBe(PASSPHRASE);
  });

  it('gilt als gesetzt, aber unlesbar, wenn er sich nicht entschlüsseln lässt: gesichert wird dann nicht im Klartext', async () => {
    await changeBackupPassphrase(PASSPHRASE, ACTOR);
    // Wie nach einem geänderten ENCRYPTION_KEY: das Chiffrat passt nicht mehr zum Schlüssel.
    const [iv, tag, data] = String(store.row!.passphrase).split(':');
    store.row!.passphrase = `${iv}:${'0'.repeat(tag.length)}:${data}`;

    const settings = await getBackupSettings();
    expect(passphraseState(settings)).toEqual({ encrypted: true, passphraseUnreadable: true });
    expect(() => readPassphrase(settings)).toThrow(PASSPHRASE_UNREADABLE);
    await expect(archiveNameFor(new Date())).rejects.toThrow(PASSPHRASE_UNREADABLE);
    expect((await backupOverview()).settings).toMatchObject({ encrypted: true, passphraseUnreadable: true });
  });
});

describe('eine Sicherung während eines Updates', () => {
  const flags = globalThis as unknown as { __strixUpdateRunning?: boolean };

  it('wird abgelehnt, ob das Update in diesem Prozess läuft oder schon übergeben ist', async () => {
    store.row = { $id: 'main', enabled: true, hostPath: '/srv/sicherung', time: '02:30', keep: 14, passphrase: null };
    flags.__strixUpdateRunning = true;
    await expect(startBackup(ACTOR)).rejects.toMatchObject({ status: 409 });
    flags.__strixUpdateRunning = false;
    store.lists.update_runs = [{ $id: 'u', status: 'running' }];
    await expect(startBackup(ACTOR)).rejects.toMatchObject({ status: 409 });
    expect(backupRunning()).toBe(false);
  });

  it('wird nachgeholt, wenn sie fällig wurde, während Strix sich selbst ersetzt hat', async () => {
    const at = (hour: number, minute: number, second = 0) => new Date(2026, 10, 4, hour, minute, second);
    const since = at(2, 29).toISOString();
    const now = at(2, 36).getTime();
    expect(await backupMissedSince(since, '02:30', now)).toBe(true);
    // Fällig war sie davor oder erst danach.
    expect(await backupMissedSince(since, '02:15', now)).toBe(false);
    expect(await backupMissedSince(since, '04:00', now)).toBe(false);
    // Sie lief noch, bevor das Update begann.
    store.lists.backup_runs = [{ startedAt: at(2, 30, 5).toISOString() }];
    expect(await backupMissedSince(at(2, 30, 40).toISOString(), '02:30', now)).toBe(false);
  });
});

describe('ein Zurückspielen, das vor dem Anhalten von Strix scheiterte', () => {
  const flags = globalThis as unknown as { __strixRestoreRunning?: boolean };
  const dir = () => path.join(process.env.STRIX_DATA_DIR!, '.restore');

  it('wird ohne Aufruf der Seite abgeschlossen und gibt Sicherung und Update frei', async () => {
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(
      path.join(dir(), 'state.json'),
      JSON.stringify({ runId: 'r1', helper: null, startedAt: '2026-11-04T01:00:00Z', actor: ACTOR, archive: { source: 'upload', name: 'x.tar.gz', sizeBytes: 1 }, beforeBackup: null, beforeRun: null })
    );
    fs.writeFileSync(path.join(dir(), 'progress'), 'ok backup x\nfail prepare voll\ndone error prepare\n');
    flags.__strixRestoreRunning = true;
    await finalizeRestore();
    expect(restoreActive()).toBe(false);
    expect(fs.existsSync(dir())).toBe(false);
    expect(store.audit.map((entry) => entry.action)).toEqual(['backup_restore_failed']);
  });

  it('kostet ohne einen Lauf nichts, und der Scheduler ruft es jede Minute', async () => {
    await expect(finalizeRestore()).resolves.toBeUndefined();
    expect(store.audit).toEqual([]);
    const tick = fs.readFileSync('lib/scheduler.ts', 'utf8').split('async function tickMinute')[1].split('\n}')[0];
    expect(tick).toContain('finalizeRestore().catch(');
  });
});
