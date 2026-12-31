/**
 * Die Konfiguration, die Strix schreibt, gegen ein echtes HAProxy prüfen: Grundkonfiguration
 * und jeder Zusatz, den die Oberfläche anbietet, in einer Datei. Eine Warnung zählt als Fehler:
 * HAProxy nimmt vieles an, was es im nächsten Zweig ablehnt oder was nichts bewirkt.
 *
 *   pnpm haproxy:verify-config            # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-config 3.4.9
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import bundle from '../lib/updates/bundle.json';
import { renderBaseConfig } from '../lib/haproxy/base-config';
import {
  addScope,
  addService,
  applyGlobalSettings,
  parseGlobalSettings,
  parseHaproxyConfig,
  syncShield,
  type CreateServiceInput,
} from '../lib/haproxy/config';
import { errorFiles } from '../lib/haproxy/error-pages';
import { lockPages } from '../lib/haproxy/lock-page';
import { createPasswordLock } from '../lib/haproxy/password-lock';
import { portalEntries } from '../lib/haproxy/portal';
import { addStream } from '../lib/haproxy/streams';
import { DEFAULT_SHIELD, patternFile } from '../lib/haproxy/shield';
import { renderBotPage } from '../lib/haproxy/bot-page';

/**
 * Jeder Eintrag steht für sich: seine Sperren, dann sein `use_backend`. Die Sperre des nächsten
 * folgt also auf ein `use_backend`. HAProxy wertet `http-request` trotzdem zuerst aus und sagt
 * genau das. Alle Sperren nach vorn zu ziehen risse die Einträge in der Datei auseinander.
 */
const EXPECTED = /a 'http-request' rule placed after a 'use_backend' rule will still be processed before/;

const BASE: CreateServiceInput = {
  scope: 'TEST', id: 'x', domains: [], servers: [{ name: '', target: '10.0.0.5:80', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [], tunnel: false,
  botCheck: false, guardExempt: false, healthcheck: true, backendTls: 'off',
};
const PORTAL = { users: ['ada'], groups: ['technik'] };
const service = (id: string, patch: Partial<CreateServiceInput>): CreateServiceInput => ({ ...BASE, id, domains: [`${id}.example.org`], ...patch });

function fullConfig(): string {
  let text = addScope(renderBaseConfig({ ipv6: true, errorStatuses: errorFiles().map((file) => file.status) }), 'TEST');
  const current = parseGlobalSettings(text);
  text = applyGlobalSettings(text, {
    httpsLines: current.httpsLines ?? [],

    protection: { ...current.protection!, blockedIps: ['198.51.100.7'], blockedCountries: ['CN'], rateLimit: { requests: 300, period: '10s' } },
  });
  const services: CreateServiceInput[] = [
    service('einfach', {}),
    service('name', { servers: [{ name: '', target: 'gibt-es-nicht.invalid:8080', weight: null }] }),
    service('https', { servers: [{ name: '', target: '10.0.0.6:8443', weight: null }], backendTls: 'insecure' }),
    service('verteilt', {
      servers: [{ name: '', target: '10.0.0.7:80', weight: 3 }, { name: '', target: '10.0.0.8:80', weight: 1 }],
      balance: 'leastconn',
      sticky: true,
    }),
    service('pfade', {
      tunnel: true,
      routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: '', target: '10.0.0.9:6001' }], check: true, backendTls: 'off' }],
    }),
    service('kopfzeilen', {
      responseHeaders: [{ name: 'X-Frame-Options', value: 'SAMEORIGIN' }],
      requestHeaders: [{ name: 'X-Test', value: '100% "ja"' }],
    }),
    service('gesperrt', { lockedDomains: ['gesperrt.example.org'], allowedIps: ['192.0.2.0/24', '2001:db8::/32'] }),
    service('oberflaeche', { lockedDomains: ['oberflaeche.example.org'], allowedIps: ['192.0.2.0/24'], apiOpen: true }),
    service('passwort', { lockedDomains: ['passwort.example.org'], passwordLock: createPasswordLock('Geheim-12345') }),
    service('ausnahmen', {
      domains: ['ausnahmen.example.org', 'offen.example.org'],
      lockedDomains: ['ausnahmen.example.org'],
      passwordLock: createPasswordLock('Geheim-12345'),
      openPaths: ['/health', '/api/*'],
      bypassIps: ['192.0.2.0/24', '2001:db8::/32'],
      deniedPaths: ['/admin/*', '/server.status'],
    }),
    service('ausnahmen_ip', {
      lockedDomains: ['ausnahmen-ip.example.org'],
      domains: ['ausnahmen-ip.example.org'],
      allowedIps: ['192.0.2.0/24'],
      openPaths: ['/health', '/api/*'],
      bypassIps: ['198.51.100.9'],
      deniedPaths: ['/admin/*'],
    }),
    service('portalip', { lockedDomains: ['portalip.example.org'], allowedIps: [], portal: PORTAL }),
    service('portalpass', {
      lockedDomains: ['portalpass.example.org'], passwordLock: createPasswordLock('Geheim-12345'), portal: PORTAL, bypassIps: ['192.0.2.1'], deniedPaths: ['/admin/*'],
    }),
    service('vpn', { domains: ['vpn.example.org', 'vpn-v4.example.org'], healthcheck: false, portalPage: true, servers: [{ name: '', target: '127.0.0.1:7080', weight: null }] }),
    service('eigene', {
      lockedDomains: ['eigene.example.org'], allowedIps: ['192.0.2.0/24'],
      custom: {
        backend: ['# für die Kasse', 'timeout server 5m', 'http-response set-header X-A "b # c"', 'http-request set-header Host intern.example.org'],
        frontend: ['http-request deny if { path_beg /alt } || { path_beg /neu } !METH_GET', 'http-request set-header X-B "\\$x"'],
      },
    }),
    service('wildcard', { domains: ['*.wild.example.org'], healthcheck: false }),
    service('umleitung', { servers: [], healthcheck: false, redirect: { to: 'https://example.org', keepPath: true, permanent: true } }),
    service('geprueft', { botCheck: true, guardExempt: true }),
    service('pausiert', { paused: true, tunnel: true }),
  ];
  for (const input of services) text = addService(text, input);
  text = addStream(text, { scope: 'TEST', id: 'tcp_db', name: 'SSH "Büro" #2 \$HOME', port: 5432, servers: [{ name: '', target: '10.0.0.10:5432', weight: null }], balance: null, check: true, allowedSources: ['10.0.0.0/8'] });
  text = addStream(text, { scope: 'TEST', id: 'tcp_ssh', name: '', port: 2222, servers: [{ name: '', target: '10.0.0.10:22', weight: null }], balance: null, check: true, allowedSources: ['10.0.0.0/8'], portal: PORTAL });
  text = addStream(text, { scope: 'TEST', id: 'tcp_rdp', name: '', port: 3389, servers: [{ name: '', target: '10.0.0.10:3389', weight: null }], balance: null, check: true, allowedSources: [], portal: PORTAL });
  return syncShield(text, {
    settings: {
      ...DEFAULT_SHIELD,
      probes: 'block',
      ban: { hits: 5, duration: '1h' },
      guard: { logins: 10, scans: 100, duration: '1h' },
      lists: ['spamhaus', 'attackers', 'tor'],
      bot: 'surge',
      freePaths: ['/api/'],
    },
    newKey: 'k'.repeat(44),
    freeHost: 'strix.example.org',
  });
}

const text = fullConfig();
const odd = parseHaproxyConfig(text).filter((entry) => !entry.editable || entry.extras.length > 0);
if (odd.length > 0) {
  console.error(`Strix liest seine eigene Ausgabe nicht vollständig zurück: ${JSON.stringify(odd.map((e) => [e.id, e.extras]))}`);
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), 'strix-config-'));
const put = (name: string, content: string) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), content);
};
let failed = false;
try {
  for (const file of errorFiles()) put(`errors/${file.status}.http`, file.content);
  for (const page of lockPages()) put(`strix-lock/${page.file}`, page.html);
  put('strix-geo/CN.lst', '198.51.100.0/24\n');
  for (const { id } of portalEntries(text)) put(`strix-portal/${id}.map`, '');
  for (const kind of ['paths', 'queries', 'agents'] as const) put(`strix-shield/${kind}.lst`, patternFile(kind));
  for (const id of ['spamhaus', 'attackers', 'tor']) put(`strix-shield/list-${id}.lst`, '198.51.100.9\n');
  put('strix-shield/challenge.html', renderBotPage('normal'));

  const versions = process.argv.length > 2 ? process.argv.slice(2) : ['2.8', '3.0', bundle.haproxy.split(':')[1]];
  for (const version of versions) {
    const name = `strix-verify-config-${process.pid}`;
    // Die offiziellen Abbilder vor 3.3 sind ohne QUIC gebaut, auch `limited-quic` hilft dort nicht.
    put('haproxy.cfg', /^(2\.|3\.[0-2](\.|$))/.test(version) ? text.replace(/^ *bind quic.*\n/gm, '') : text);
    execFileSync('docker', ['run', '-d', '--rm', '--name', name, '--user', 'root', `haproxy:${version}`, 'sleep', '60'], { stdio: 'ignore' });
    try {
      execFileSync('docker', ['cp', `${dir}/.`, `${name}:/etc/haproxy`], { stdio: 'ignore' });
      const check = spawnSync(
        'docker',
        ['exec', name, 'sh', '-c',
          'mkdir -p /etc/haproxy/certs /run/haproxy && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=example.org -keyout /tmp/k -out /tmp/c 2>/dev/null; ' +
          'cat /tmp/c /tmp/k > /etc/haproxy/certs/a.pem; haproxy -c -f /etc/haproxy/haproxy.cfg'],
        { encoding: 'utf8' }
      );
      const problems = `${check.stdout}${check.stderr}`
        .split('\n')
        .filter((line) => /^\[(WARNING|ALERT|EMERG)\]/.test(line) && !EXPECTED.test(line));
      const ok = check.status === 0 && problems.length === 0;
      failed ||= !ok;
      console.log(`${ok ? 'ok  ' : 'FEHLER'} HAProxy ${version}`);
      if (!ok) console.log(problems.join('\n') || `${check.stdout}${check.stderr}`.trim());
    } finally {
      spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log('Alles in Ordnung.');
