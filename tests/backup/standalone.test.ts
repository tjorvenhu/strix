import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { belongsIntoStandalone, STANDALONE_DIR, standaloneCompose, writeStandalone } from '@/lib/backup/standalone';
import { addScope, addService } from '@/lib/haproxy/config';
import { describeCrl } from '@/lib/haproxy/crl';
import { addStream } from '@/lib/haproxy/streams';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { bundledImage } from '@/lib/updates/bundle';
import { CLIENT_ROOT, ROOT_CRL } from '../haproxy/fixtures/client-ca';

/** HAProxy zum Mitnehmen: was im Ordner liegt, und dass die Anleitung sagt, was ohne Strix fehlt. */

let dir: string | null = null;
afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function machine(): { source: string; target: string } {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-standalone-'));
  const source = path.join(dir, 'haproxy');
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true });
    fs.writeFileSync(path.join(source, file), text);
  };
  const key = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
  const locked = addService(addScope(renderBaseConfig({ ipv6: false, errorStatuses: [503] }), 'WEB'), {
    scope: 'WEB', id: 'fotos', domains: ['fotos.example.org'], servers: [{ name: '', target: '10.0.0.5:80', weight: null }], redirect: null, routes: [],
    balance: null, sticky: false, lockedDomains: ['fotos.example.org'], passwordLock: null, userLock: { users: ['ada'], groups: [], key },
    responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: true, backendTls: 'off',
  });
  const config = addService(locked, {
    scope: 'WEB', id: 'team', domains: ['team.example.org', 'intern.example.org'], servers: [{ name: '', target: '10.0.0.6:80', weight: null }], redirect: null, routes: [],
    balance: null, sticky: false, lockedDomains: [], passwordLock: null, clientCert: { ca: 'firma', required: true, header: null },
    responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: true, backendTls: 'off',
  });
  put('strix-ca/firma.pem', CLIENT_ROOT);
  put('strix-ca/firma.crl', ROOT_CRL);
  put('haproxy.cfg', addStream(config, {
    scope: 'WEB', id: 'tcp_2222', name: 'SSH Büro', port: 2222, servers: [{ name: '', target: '10.0.0.5:22', weight: null }], balance: null, check: false,
    allowedSources: [], portal: { users: ['ada'], groups: [] },
  }));
  put('strix-portal/tcp_2222.map', '');
  put('haproxy.cfg.backup-20261222-100000', 'alt');
  put('errors/503.http', 'seite');
  put('errors/503.http.strix-original', 'alt');
  put('errors/503.http.strix-previous', 'alt');
  put('certs/example.org.pem', 'kein Zertifikat');
  put('strix-shield/paths.lst', 'muster');
  put('haproxy.cfg.strix-new', 'halb');
  return { source, target: path.join(dir, 'out') };
}

describe('HAProxy ohne Strix', () => {
  it('nimmt alles mit, was HAProxy liest, und keine Zwischenstände', () => {
    const { source, target } = machine();
    writeStandalone(source, target, 'haproxy:3.4.9', new Date('2026-12-22T10:00:00Z'));
    const root = path.join(target, STANDALONE_DIR);
    const files = (fs.readdirSync(root, { recursive: true }) as string[]).map((file) => file.replaceAll('\\', '/')).filter((file) => fs.statSync(path.join(root, file)).isFile()).sort();
    expect(files).toEqual([
      'README.txt', 'docker-compose.yml', 'haproxy/certs/example.org.pem', 'haproxy/errors/503.http', 'haproxy/haproxy.cfg', 'haproxy/strix-ca/firma.crl', 'haproxy/strix-ca/firma.pem', 'haproxy/strix-portal/tcp_2222.map', 'haproxy/strix-shield/paths.lst',
    ]);
    const readme = fs.readFileSync(path.join(root, 'README.txt'), 'utf8');
    expect(readme).toContain('fotos.example.org');
    expect(readme).toContain('SSH Büro (Port 2222)');
    expect(readme).toContain('HAProxy 3.4.9 oder neuer');
    expect(readme).toContain('Without Docker');
    // Läuft die Sperrliste ab, kommt dort niemand mehr hinein, und ohne Strix erinnert niemand daran.
    const until = describeCrl(ROOT_CRL)!.nextUpdate!.slice(0, 10);
    expect(readme).toContain(`  ${until}  Sperrliste firma: team.example.org, intern.example.org`);
    expect(readme).toContain(`  ${until}  Revocation list firma: team.example.org, intern.example.org`);
  });

  it('startet dasselbe Abbild auf dieselbe Weise wie der Stack', () => {
    const own = standaloneCompose(bundledImage('haproxy'));
    const stack = fs.readFileSync(path.join(__dirname, '..', '..', 'docker-compose.yml'), 'utf8');
    for (const line of ['network_mode: host', 'user: root', 'soft: 65536']) {
      expect(own).toContain(line);
      expect(stack).toContain(line);
    }
    expect(own).toContain(`image: ${bundledImage('haproxy')}`);
  });

  it('lässt Kopien und Vorläufiges weg', () => {
    for (const name of ['haproxy.cfg.backup-1', 'x.strix-new', 'x.strix-previous', '.strix-restore-new']) expect(belongsIntoStandalone(name), name).toBe(false);
    for (const name of ['haproxy.cfg', 'strix-shield', 'strix-ca']) expect(belongsIntoStandalone(name), name).toBe(true);
  });
});
