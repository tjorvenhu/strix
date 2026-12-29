import { spawnSync } from 'node:child_process';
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
  fs.mkdirSync(path.join(dir, 'strix-lock'));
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
    expect(calls).toEqual(['haproxy', 'strix-reload']);
    expect(tree()).toEqual([
      'certs/000-strix-default.pem',
      'errors/404.http',
      'errors/404.http.strix-original',
      'haproxy.cfg',
      'strix-lock/lock.html',
    ]);
    expect(fs.readFileSync(path.join(dir, 'haproxy.cfg'), 'utf8')).toContain('/etc/haproxy/strix-lock/lock.html');
    // Sonst schickte die Seite ein Feld, das die Konfiguration nicht mehr kennt.
    expect(fs.readFileSync(path.join(dir, 'strix-lock/lock.html'), 'utf8')).toContain('name="strix_lock_password"');
    expect(await renameProxyFiles(dir, async () => ({ code: 1, output: 'nie' }))).toBe('nothing');
  });

  it('nimmt aus 0.7 auch die Schutzregeln mit, samt der Seite der Bot-Prüfung', async () => {
    put('haproxy.cfg', 'acl tyto_probe path -f /etc/haproxy/tyto-shield/paths.lst\n');
    put('tyto-shield/paths.lst', 'a');
    put('tyto-shield/challenge.html', 'var task="%[var(txn.tyto_bot_key)]";document.cookie="tyto_bot="');
    put('tyto-lock/lock.html', '<input name="tyto_lock_password">');
    put('errors/404.http.tyto-previous', 'gestern');
    expect(await renameProxyFiles(dir, async () => ({ code: 0, output: '' }))).toBe('done');
    expect(fs.readFileSync(path.join(dir, 'haproxy.cfg'), 'utf8')).toBe('acl strix_probe path -f /etc/haproxy/strix-shield/paths.lst\n');
    expect(fs.readFileSync(path.join(dir, 'strix-shield/challenge.html'), 'utf8')).toBe('var task="%[var(txn.strix_bot_key)]";document.cookie="strix_bot="');
    // Beide Vorgänger haben eine Sperrseite: die jüngere gilt.
    expect(fs.readFileSync(path.join(dir, 'strix-lock/lock.html'), 'utf8')).toBe('<input name="strix_lock_password">');
    expect(tree().filter((name) => /tyto|hapm/.test(name))).toEqual([]);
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
    expect(fs.readFileSync(path.join(acme, 'account.conf'), 'utf8')).toBe("SAVED_NSUPDATE_KEY='/root/.acme.sh/strix-nsupdate.key'\nSAVED_CF_Token='x'\n");
    expect(tree()).toContain('acme/hapm-trust/infoblox.pem');
    removeOldAcmeFiles(acme);
    expect(tree().filter((name) => name.startsWith('acme/'))).toEqual(['acme/account.conf', 'acme/strix-nsupdate.key', 'acme/strix-trust/infoblox.pem']);
  });
});

describe('Sicherungen und Schlüssel von vor der Umbenennung', () => {
  const KEY = 'a'.repeat(64);

  it('erkennt die Archive am Namen, neue wie alte', () => {
    expect(isBackupArchiveName('hapm-backup-20261124-023000.tar.gz')).toBe(true);
    expect(isBackupArchiveName('tyto-backup-20261222-023000.tar.gz')).toBe(true);
    expect(isBackupArchiveName('strix-backup-20261224-023000.tar.gz.gpg')).toBe(true);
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
    expect(isPairingKey(`tytosync_${'x'.repeat(43)}`)).toBe(true);
    expect(isPairingKey(`fremdsync_${'x'.repeat(43)}`)).toBe(false);
  });
});

/** `migrate_volumes` aus install.sh, mit einem `docker`, das Ordner statt Volumes kopiert. */
describe('Umzug aus den Volumes', { timeout: 20_000 }, () => {
  const source = fs.readFileSync('install.sh', 'utf8').replaceAll('\r\n', '\n');
  const script = source.slice(source.indexOf('copy_volume() {'), source.indexOf('\nmigrate_volumes\n'));
  const shell = (p: string) => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`) : p);

  function migrate(failAt = '') {
    return spawnSync(
      'sh',
      [
        '-c',
        `set -eu
step() { :; }; note() { :; }; warn() { echo "$1"; }; show_log() { :; }; fail() { echo "$1"; exit 1; }
docker() { [ -d "$VOLUMES/$3" ]; }
${script}
copy_volume() { cp -a "$VOLUMES/$1/." "$2/"; [ "$1" != "$FAIL_AT" ] || exit 9; }
migrate_volumes`,
      ],
      { encoding: 'utf8', env: { ...process.env, STORAGE: shell(path.join(dir, 'data')), VOLUMES: shell(path.join(dir, 'volumes')), LOG: shell(path.join(dir, 'log')), FAIL_AT: failAt } }
    );
  }
  const data = () => tree().filter((name) => name.startsWith('data/'));

  beforeEach(() => {
    put('volumes/hapm_data/secrets.json', '{}');
    put('volumes/hapm_haproxy-etc/haproxy.cfg', 'global');
    put('volumes/hapm_postgres-data/PG_VERSION', '17');
    put('volumes/hapm_postgres-data/base/1', 'zeilen');
    fs.mkdirSync(path.join(dir, 'data'));
  });

  it('legt alles an seinen Platz, der Nachbarordner ist danach weg', () => {
    expect(migrate()).toMatchObject({ status: 0 });
    expect(data()).toEqual(['data/haproxy/haproxy.cfg', 'data/postgres/PG_VERSION', 'data/postgres/base/1', 'data/strix/secrets.json']);
  });

  it('hält eine abgebrochene Kopie der Datenbank nicht für fertig und beginnt sie von vorn', () => {
    expect(migrate('hapm_postgres-data').status).toBe(9);
    expect(fs.existsSync(path.join(dir, 'data/postgres'))).toBe(false);
    put('data/postgres.neu/halb', 'Rest');
    expect(migrate()).toMatchObject({ status: 0 });
    expect(data()).toEqual(['data/haproxy/haproxy.cfg', 'data/postgres/PG_VERSION', 'data/postgres/base/1', 'data/strix/secrets.json']);
  });

  it('legt beiseite, was unter dem Namen schon da war', () => {
    put('data/haproxy/eigene.txt', 'von Hand');
    expect(migrate().stdout).toContain('haproxy.alt');
    expect(data()).toContain('data/haproxy.alt/eigene.txt');
    expect(data()).toContain('data/haproxy/haproxy.cfg');
  });
});
