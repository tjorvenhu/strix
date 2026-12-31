/**
 * Die Konfiguration, die Strix schreibt, gegen ein echtes HAProxy prüfen: Grundkonfiguration
 * und jeder Zusatz, den die Oberfläche anbietet, in einer Datei. Eine Warnung zählt als Fehler:
 * HAProxy nimmt vieles an, was es im nächsten Zweig ablehnt oder was nichts bewirkt.
 *
 * Was an den Ports 80 und 443 selbst etwas ändert (`listeners.ts`), einzeln und zusammen.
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
  backendCaFile,
  parseGlobalSettings,
  parseHaproxyConfig,
  syncShield,
  type CreateServiceInput,
} from '../lib/haproxy/config';
import { errorFiles } from '../lib/haproxy/error-pages';
import { lockPages } from '../lib/haproxy/lock-page';
import { createPasswordLock } from '../lib/haproxy/password-lock';
import { addStream, parseStreams } from '../lib/haproxy/streams';
import { DEFAULT_SHIELD, patternFile } from '../lib/haproxy/shield';
import { renderBotPage } from '../lib/haproxy/bot-page';
import { DEFAULT_USER_HEADERS, renderUserMap } from '../lib/haproxy/user-headers';
import { syncAccess } from '../lib/haproxy/user-lock';
import { certCovers } from '../lib/haproxy/certs';
import { renderClientCertList } from '../lib/haproxy/client-cert';
import { syncEdge } from '../lib/haproxy/edge';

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
const service = (id: string, patch: Partial<CreateServiceInput>): CreateServiceInput => ({ ...BASE, id, domains: [`${id}.example.org`], ...patch });

interface Edge {
  clientCerts?: boolean;
  passthrough?: boolean;
  proxyFrom?: string[];
}

function fullConfig(edge: Edge): string {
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
    service('wildcard', { domains: ['*.wild.example.org'], healthcheck: false }),
    service('umleitung', { servers: [], healthcheck: false, redirect: { to: 'https://example.org', keepPath: true, permanent: true } }),
    service('geprueft', { botCheck: true, guardExempt: true }),
    service('pausiert', { paused: true, tunnel: true }),
    service('benutzer', {
      lockedDomains: ['benutzer.example.org'],
      userLock: { users: ['ada'], groups: ['technik'], key: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64') },
      userHeaders: { ...DEFAULT_USER_HEADERS, user: 'X-Wer' },
      openPaths: ['/health'],
      requestHeaders: [{ name: 'X-Test', value: '1' }],
      routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: '', target: '10.0.0.9:6001' }], check: false, backendTls: 'off' }],
    }),
    ...(edge.clientCerts
      ? [
          service('zertifikat', {
            clientCert: { ca: 'firma', required: true, header: 'X-SSL-Client-CN' },
            routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: '', target: '10.0.0.9:6001' }], check: false, backendTls: 'off' as const, sendProxy: 'v1' as const }],
            sendProxy: 'v2',
          }),
          service('zertifikat_frei', {
            clientCert: { ca: 'firma', required: false, header: null },
            lockedDomains: ['zertifikat-frei.example.org'],
            domains: ['zertifikat-frei.example.org', '*.frei.example.org'],
            passwordLock: createPasswordLock('Geheim-12345'),
          }),
        ]
      : []),
  ];
  for (const input of services) text = addService(text, input);
  text = syncAccess(text, { port: 7080, generations: new Map([['ada', 'aaaaaaaaaa'], ['ben', 'bbbbbbbbbb']]), groups: new Map([['technik', ['ben']]]), returnTo: null });
  text = addStream(text, { scope: 'TEST', id: 'tcp_db', name: 'SSH "Büro" #2 \$HOME', port: 5432, servers: [{ name: '', target: '10.0.0.10:5432', weight: null }], balance: null, check: true, allowedSources: ['10.0.0.0/8'] });
  if (edge.passthrough) {
    const passed = { scope: 'TEST', name: 'Post', port: 443, balance: null, check: true };
    text = addStream(text, { ...passed, id: 'tls_mail', domains: ['mail.example.org', '*.mail.example.org'], servers: [{ name: '', target: '10.0.0.11:443', weight: null }], sendProxy: 'v2', allowedSources: ['10.0.0.0/8'] });
    // Mehr Namen, als HAProxy Wörter in eine Zeile nimmt.
    text = addStream(text, { ...passed, id: 'tls_viele', name: '', domains: Array.from({ length: 150 }, (_, i) => `n${i}.wild.example.org`), servers: [{ name: '', target: '10.0.0.12:443', weight: null }], allowedSources: [] });
  }
  text = syncShield(text, {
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
  return syncEdge(text, edge.proxyFrom);
}

const FROM = ['192.0.2.1', '2001:db8::/64'];
const VARIANTS: [string, Edge][] = [
  ['ohne Zusatz an den Ports', {}],
  ['Client-Zertifikate', { clientCerts: true }],
  ['TLS durchreichen', { passthrough: true }],
  ['PROXY-Protokoll', { proxyFrom: FROM }],
  ['alles zusammen', { clientCerts: true, passthrough: true, proxyFrom: FROM }],
];
const configs = VARIANTS.map(([label, edge]) => ({ label, text: fullConfig(edge) }));
for (const { label, text } of configs) {
  const odd = [...parseHaproxyConfig(text), ...parseStreams(text)].filter((entry) => !entry.editable || entry.extras.length > 0);
  if (odd.length > 0) {
    console.error(`${label}: Strix liest seine eigene Ausgabe nicht vollständig zurück: ${JSON.stringify(odd.map((e) => [e.id, e.extras]))}`);
    process.exit(1);
  }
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
  put('strix-identity/users.map', renderUserMap(new Map([['ada', { name: 'Ada Müller', email: 'ada@example.org', groups: ['Technik'] }]])));
  put(
    'strix-mtls/domains.list',
    renderClientCertList(parseHaproxyConfig(configs[configs.length - 1].text), [{ path: '/etc/haproxy/certs/a.pem', domains: ['*.example.org', '*.frei.example.org'] }], (name) => ({ file: backendCaFile(name), crl: null }), certCovers)
  );
  put('strix-geo/CN.lst', '198.51.100.0/24\n');
  for (const kind of ['paths', 'queries', 'agents'] as const) put(`strix-shield/${kind}.lst`, patternFile(kind));
  for (const id of ['spamhaus', 'attackers', 'tor']) put(`strix-shield/list-${id}.lst`, '198.51.100.9\n');
  put('strix-shield/challenge.html', renderBotPage('normal'));

  const versions = process.argv.length > 2 ? process.argv.slice(2) : ['2.8', '3.0', bundle.haproxy.split(':')[1]];
  for (const version of versions) {
    const name = `strix-verify-config-${process.pid}`;
    // Die offiziellen Abbilder vor 3.3 sind ohne QUIC gebaut, auch `limited-quic` hilft dort nicht.
    configs.forEach(({ text }, index) => put(`test-${index}.cfg`, /^(2\.|3\.[0-2](\.|$))/.test(version) ? text.replace(/^ *bind quic.*\n/gm, '') : text));
    execFileSync('docker', ['run', '-d', '--rm', '--name', name, '--user', 'root', `haproxy:${version}`, 'sleep', '60'], { stdio: 'ignore' });
    try {
      execFileSync('docker', ['cp', `${dir}/.`, `${name}:/etc/haproxy`], { stdio: 'ignore' });
      execFileSync(
        'docker',
        ['exec', name, 'sh', '-c',
          'mkdir -p /etc/haproxy/certs /etc/haproxy/strix-ca /run/haproxy && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=example.org -keyout /tmp/k -out /tmp/c 2>/dev/null; ' +
          'cat /tmp/c /tmp/k > /etc/haproxy/certs/a.pem; cp /tmp/c /etc/haproxy/strix-ca/firma.pem'],
        { stdio: 'ignore' }
      );
      configs.forEach(({ label }, index) => {
        const check = spawnSync('docker', ['exec', name, 'haproxy', '-c', '-f', `/etc/haproxy/test-${index}.cfg`], { encoding: 'utf8' });
        const problems = `${check.stdout}${check.stderr}`
          .split('\n')
          .filter((line) => /^\[(WARNING|ALERT|EMERG)\]/.test(line) && !EXPECTED.test(line));
        const ok = check.status === 0 && problems.length === 0;
        failed ||= !ok;
        console.log(`${ok ? 'ok  ' : 'FEHLER'} HAProxy ${version}: ${label}`);
        if (!ok) console.log(problems.join('\n') || `${check.stdout}${check.stderr}`.trim());
      });
    } finally {
      spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log('Alles in Ordnung.');
