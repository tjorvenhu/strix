import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assessKey } from '@/lib/backup/archive';
import { keyFingerprint, parseManifest } from '@/lib/backup/manifest';
import { isBackupArchiveName } from '@/lib/backup/run';
import { removeOldAcmeFiles, renameAcmeFiles, renameProxyFiles } from '@/lib/legacy/files';
import { generatePairingKey, isPairingKey } from '@/lib/sync/envelope';

let dir: string;
const put = (name: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
};
const tree = () =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();

const OLD_CFG = 'backend a\n    errorfile 401 /etc/haproxy/hapm-lock/lock.html\n';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(tmpdir(), 'umzug-'));
  put('haproxy.cfg', OLD_CFG);
  put('hapm-lock/lock.html', '<input name="hapm_lock_password">');
  put('hapm-crowdsec/spoe.cfg', 'x');
  put('errors/404.http', 'heute');
  put('errors/404.http.hapm-original', 'damals');
  put('certs/000-hapm-default.pem', 'PEM');
  fs.mkdirSync(path.join(dir, 'tyto-lock'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('renameProxyFiles', () => {
  it('stellt Dateien und Konfiguration zusammen um, geprüft und neu geladen', async () => {
    const calls: string[] = [];
    const result = await renameProxyFiles(dir, async (argv) => {
      calls.push(argv[0]);
      // Bis die neue Datei gilt, müssen die alten Pfade noch da sein.
      if (argv[0] === 'haproxy') expect(tree()).toContain('hapm-lock/lock.html');
      return { code: 0, output: '' };
    });
    expect(result).toBe('done');
    expect(calls).toEqual(['haproxy', 'tyto-reload']);
    expect(tree()).toEqual([
      'certs/000-tyto-default.pem',
      'errors/404.http',
      'errors/404.http.tyto-original',
      'haproxy.cfg',
      'tyto-lock/lock.html',
    ]);
    expect(fs.readFileSync(path.join(dir, 'haproxy.cfg'), 'utf8')).toContain('/etc/haproxy/tyto-lock/lock.html');
    // Sonst schickte die Seite ein Feld, das die Konfiguration nicht mehr kennt.
    expect(fs.readFileSync(path.join(dir, 'tyto-lock/lock.html'), 'utf8')).toContain('name="tyto_lock_password"');
    expect(await renameProxyFiles(dir, async () => ({ code: 1, output: 'nie' }))).toBe('nothing');
  });

  it('lässt alles stehen, wenn HAProxy die Datei ablehnt', async () => {
    const result = await renameProxyFiles(dir, async () => ({ code: 1, output: 'unknown keyword' }));
    expect(result).toEqual({ problem: 'unknown keyword' });
    expect(fs.readFileSync(path.join(dir, 'haproxy.cfg'), 'utf8')).toBe(OLD_CFG);
    expect(tree()).toContain('hapm-lock/lock.html');
    expect(tree()).toContain('errors/404.http.hapm-original');
    expect(tree().some((name) => name.endsWith('-new'))).toBe(false);
  });

  it('holt die alte Datei zurück, wenn das Neuladen scheitert', async () => {
    const result = await renameProxyFiles(dir, async (argv) => ({ code: argv[0] === 'haproxy' ? 0 : 1, output: 'Success=0' }));
    expect(result).toEqual({ problem: 'Success=0' });
    expect(fs.readFileSync(path.join(dir, 'haproxy.cfg'), 'utf8')).toBe(OLD_CFG);
    expect(tree()).toContain('hapm-lock/lock.html');
  });
});

describe('acme.sh', () => {
  it('zieht Schlüssel und Zertifizierungsstellen mit, samt dem gemerkten Pfad', () => {
    put('acme/hapm-nsupdate.key', 'key');
    put('acme/hapm-trust/infoblox.pem', 'CA');
    put('acme/account.conf', "SAVED_NSUPDATE_KEY='/root/.acme.sh/hapm-nsupdate.key'\nSAVED_CF_Token='x'\n");
    const acme = path.join(dir, 'acme');
    renameAcmeFiles(acme);
    renameAcmeFiles(acme);
    expect(fs.readFileSync(path.join(acme, 'account.conf'), 'utf8')).toBe("SAVED_NSUPDATE_KEY='/root/.acme.sh/tyto-nsupdate.key'\nSAVED_CF_Token='x'\n");
    expect(tree()).toContain('acme/hapm-trust/infoblox.pem');
    removeOldAcmeFiles(acme);
    expect(tree().filter((name) => name.startsWith('acme/'))).toEqual(['acme/account.conf', 'acme/tyto-nsupdate.key', 'acme/tyto-trust/infoblox.pem']);
  });
});

describe('Sicherungen und Schlüssel von vor der Umbenennung', () => {
  const KEY = 'a'.repeat(64);

  it('erkennt die Archive am Namen, neue wie alte', () => {
    expect(isBackupArchiveName('hapm-backup-20261124-023000.tar.gz')).toBe(true);
    expect(isBackupArchiveName('tyto-backup-20261224-023000.tar.gz.gpg')).toBe(true);
    expect(isBackupArchiveName('fremd-backup-20261224-023000.tar.gz')).toBe(false);
  });

  it('liest ihr Manifest und erkennt denselben Schlüssel wieder, einen anderen nicht', () => {
    const manifest = parseManifest(
      JSON.stringify({ app: 'hapm', format: 1, version: '0.6.1', createdAt: '2026-11-24T02:30:00Z', keyFingerprint: keyFingerprint(KEY, 'hapm') })
    );
    expect(manifest?.version).toBe('0.6.1');
    expect(assessKey({ manifest, fileKey: KEY, envKey: null }).blockers).toEqual([]);
    expect(assessKey({ manifest, fileKey: 'b'.repeat(64), envKey: null }).blockers).not.toEqual([]);
  });

  it('nimmt einen Kopplungsschlüssel, den beide Knoten schon kennen', () => {
    expect(isPairingKey(generatePairingKey())).toBe(true);
    expect(isPairingKey(`hapmsync_${'x'.repeat(43)}`)).toBe(true);
    expect(isPairingKey(`fremdsync_${'x'.repeat(43)}`)).toBe(false);
  });
});
