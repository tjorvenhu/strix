import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Sicherung und Zurückspielen, während nebenher etwas anderes geschieht: ein Vorgang
 * am Proxy tauscht Dateien, oder jemand lädt gerade ein zweites Archiv hoch.
 */

const during = vi.hoisted(() => ({ lookup: null as null | (() => Promise<void>) }));

vi.mock('@/lib/db', async (original) => ({
  ...(await original<typeof import('@/lib/db')>()),
  // Die Frage nach einem laufenden Update: hier wartet `prepareRestore` auf die Datenbank.
  listDocuments: vi.fn(async () => {
    await during.lookup?.();
    return [];
  }),
}));
vi.mock('@/lib/backup/archive', async (original) => ({
  ...(await original<typeof import('@/lib/backup/archive')>()),
  inspectArchive: vi.fn(async () => ({ blockers: [], warnings: [] })),
}));

import { withProxyLockLocal } from '@/lib/haproxy/provision';
import { LOCAL_SERVER_ID } from '@/lib/helpers';
import { backupRunning, releaseBackupLock, stageProxyFiles } from '@/lib/backup/run';
import { prepareRestore, readStaged, stageUpload } from '@/lib/backup/restore';

const ACTOR = { userId: 'u1', userEmail: 'admin@example.org' };
/** Nur der Anfang zählt: daran erkennt Strix gzip. */
const archive = () => new Blob([new Uint8Array([0x1f, 0x8b, 1, 2, 3])]).stream();

let root: string;
const before = { data: process.env.STRIX_DATA_DIR, container: process.env.STRIX_CONTAINER };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-consistency-'));
  process.env.STRIX_DATA_DIR = path.join(root, 'data');
  process.env.STRIX_CONTAINER = 'strix';
  fs.mkdirSync(path.join(root, 'data'));
  during.lookup = null;
});

afterEach(() => {
  for (const [name, value] of [['STRIX_DATA_DIR', before.data], ['STRIX_CONTAINER', before.container]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  (globalThis as { __strixRestoreRunning?: boolean }).__strixRestoreRunning = false;
  releaseBackupLock();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('die Dateien für eine Sicherung', () => {
  it('werden erst gelesen, wenn ein laufender Vorgang fertig ist', async () => {
    const dirs = { haproxy: path.join(root, 'haproxy'), acme: path.join(root, 'acme') };
    const staging = path.join(root, 'staging');
    for (const dir of [...Object.values(dirs), staging]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dirs.haproxy, 'haproxy.cfg'), 'alt');
    fs.writeFileSync(path.join(dirs.acme, 'account.conf'), 'konto');

    let finish!: () => void;
    const busy = withProxyLockLocal(LOCAL_SERVER_ID, async () => {
      // Mitten im Tausch: die Datei ist weg, die neue noch nicht da.
      fs.rmSync(path.join(dirs.haproxy, 'haproxy.cfg'));
      await new Promise<void>((resolve) => (finish = resolve));
      fs.writeFileSync(path.join(dirs.haproxy, 'haproxy.cfg'), 'neu');
    });
    const staged = stageProxyFiles(staging, dirs);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fs.readdirSync(staging)).toEqual([]);
    finish();
    await Promise.all([busy, staged]);
    expect(fs.readFileSync(path.join(staging, 'haproxy', 'haproxy.cfg'), 'utf8')).toBe('neu');
    expect(fs.readFileSync(path.join(staging, '.acme.sh', 'account.conf'), 'utf8')).toBe('konto');
  });

  it('fehlt ein Ordner, scheitert die Sicherung', async () => {
    const staging = path.join(root, 'staging');
    fs.mkdirSync(staging);
    await expect(stageProxyFiles(staging, { haproxy: path.join(root, 'fehlt'), acme: path.join(root, 'fehlt') })).rejects.toThrow(/nicht kopieren/);
  });
});

describe('das Zurückspielen', () => {
  it('beginnt mit dem geprüften Archiv', async () => {
    await stageUpload(archive(), 'gut.tar.gz', ACTOR);
    const { id } = readStaged()!;
    expect((await prepareRestore(id)).staged.name).toBe('gut.tar.gz');
  });

  it('beginnt nicht, wenn im selben Moment ein anderes Archiv hochgeladen wird', async () => {
    await stageUpload(archive(), 'geprüft.tar.gz', ACTOR);
    const { id } = readStaged()!;
    let release!: () => void;
    let upload: Promise<unknown> | null = null;
    during.lookup = async () => {
      // Der Upload läuft noch, wenn die Datenbank geantwortet hat.
      const slow = new ReadableStream<Uint8Array>({
        start(controller) {
          release = () => {
            controller.enqueue(new Uint8Array([0x1f, 0x8b, 9]));
            controller.close();
          };
        },
      });
      upload ??= stageUpload(slow, 'ungeprüft.tar.gz', ACTOR);
    };
    await expect(prepareRestore(id)).rejects.toMatchObject({ status: 409 });
    expect(backupRunning()).toBe(false);
    release();
    await upload;
  });
});
