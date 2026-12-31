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
import { portalEntries } from '../lib/haproxy/portal';
import { addStream, parseStreams } from '../lib/haproxy/streams';
import { geoBlockCountries } from '../lib/haproxy/countries';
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
const PORTAL = { users: ['ada'], groups: ['technik'] };
/** Mehr, als in eine Zeile passen. */
const MANY_COUNTRIES = ['AT', 'DE', ...Array.from({ length: 26 }, (_, i) => `Q${String.fromCharCode(65 + i)}`)];
const service = (id: string, patch: Partial<CreateServiceInput>): CreateServiceInput => ({ ...BASE, id, domains: [`${id.replaceAll('_', '-')}.example.org`], ...patch });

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
    service('pruefung', { healthcheckPath: '/health?voll=1', healthcheckHost: 'innen.example.org:8080', healthcheckStatus: '200-299,401' }),
    service('pruefung_wildcard', { domains: ['*.pruefung.example.org'], healthcheckHost: 'app.pruefung.example.org', backendTls: 'insecure' }),
    service('reserve', { servers: [{ name: '', target: '10.0.0.11:80', weight: null }, { name: '', target: '10.0.0.12:80', weight: null, backup: true }] }),
    service('umschreiben', { rewrite: { from: '/app', to: '/' } }),
    service('komprimiert', { compression: true }),
    service('laender', { blockedCountries: ['CN'] }),
    service('laender_weiterleitung', { servers: [], healthcheck: false, redirect: { to: 'https://example.org', keepPath: true, permanent: false }, allowedCountries: MANY_COUNTRIES }),
    // Alles davon auf einmal, neben allem, was sonst an einem Ziel steht. Ohne Pause: hinter ihr läuft keine Regel mehr, und HAProxy sagt das.
    service('alles', {
      servers: [
        { name: '', target: '10.0.0.13:8443', weight: 2 }, { name: '', target: '10.0.0.14:8443', weight: 1 },
        { name: '', target: '10.0.0.15:8443', weight: null, backup: true }, { name: '', target: 'gibt-es-nicht.invalid:8443', weight: null, backup: true },
      ],
      balance: 'uri', sticky: true, tunnel: true, botCheck: true, guardExempt: true, compression: true, backendTls: 'verify',
      healthcheckPath: '/health', healthcheckHost: 'innen.example.org', healthcheckStatus: '200',
      rewrite: { from: '/a.b', to: '/neu' }, allowedCountries: MANY_COUNTRIES,
      responseHeaders: [{ name: 'X-Frame-Options', value: 'DENY' }], requestHeaders: [{ name: 'X-Test', value: '1' }],
      lockedDomains: ['alles.example.org'], passwordLock: createPasswordLock('Geheim-12345'), openPaths: ['/a.b/offen/*'], deniedPaths: ['/a.b/zu'],
      routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: '', target: '10.0.0.9:6001' }], check: true, backendTls: 'insecure', rewrite: { from: '/ws', to: '/' }, sendProxy: 'v1' }],
      sendProxy: 'v2',
      ...(edge.clientCerts ? { clientCert: { ca: 'firma', required: true, header: 'X-SSL-Client-CN' } } : {}),
    }),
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
  text = addStream(text, { scope: 'TEST', id: 'tcp_ssh', name: '', port: 2222, servers: [{ name: '', target: '10.0.0.10:22', weight: null }], balance: null, check: true, allowedSources: ['10.0.0.0/8'], portal: PORTAL });
  text = addStream(text, { scope: 'TEST', id: 'tcp_rdp', name: '', port: 3389, servers: [{ name: '', target: '10.0.0.10:3389', weight: null }], balance: null, check: true, allowedSources: [], portal: PORTAL });
  text = addStream(text, {
    scope: 'TEST', id: 'tcp_reserve', name: '', port: 5433, balance: 'leastconn', check: true, allowedSources: ['10.0.0.0/8'], allowedCountries: MANY_COUNTRIES, sendProxy: 'v1',
    servers: [{ name: '', target: '10.0.0.10:5432', weight: null }, { name: '', target: '10.0.0.11:5432', weight: null, backup: true }],
  });
  if (edge.passthrough) {
    const passed = { scope: 'TEST', port: 443, check: true };
    text = addStream(text, {
      ...passed, id: 'tls_mail', name: 'Post', domains: ['mail.example.org', '*.mail.example.org'], balance: 'leastconn', sendProxy: 'v2', allowedSources: ['10.0.0.0/8'], portal: PORTAL, allowedCountries: MANY_COUNTRIES,
      servers: [{ name: '', target: '10.0.0.11:443', weight: null }, { name: '', target: '10.0.0.12:443', weight: null, backup: true }],
    });
    // Mehr Namen, als HAProxy Wörter in eine Zeile nimmt.
    text = addStream(text, { ...passed, id: 'tls_viele', name: '', balance: null, domains: Array.from({ length: 150 }, (_, i) => `n${i}.wild.example.org`), servers: [{ name: '', target: '10.0.0.12:443', weight: null }], allowedSources: [] });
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

const { text } = configs[configs.length - 1];
const dir = mkdtempSync(join(tmpdir(), 'strix-config-'));
const put = (name: string, content: string) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), content);
};
let failed = false;
try {
  for (const file of errorFiles()) put(`errors/${file.status}.http`, file.content);
  for (const page of lockPages()) put(`strix-lock/${page.file}`, page.html);
  for (const country of geoBlockCountries(text)) put(`strix-geo/${country}.lst`, '198.51.100.0/24\n');
  for (const { id } of portalEntries(text)) put(`strix-portal/${id}.map`, '');
  put('strix-identity/users.map', renderUserMap(new Map([['ada', { name: 'Ada Müller', email: 'ada@example.org', groups: ['Technik'] }]])));
  put(
    'strix-mtls/domains.list',
    renderClientCertList(parseHaproxyConfig(text), [{ path: '/etc/haproxy/certs/a.pem', domains: ['*.example.org', '*.frei.example.org'] }], (name) => ({ file: backendCaFile(name), crl: null }), certCovers)
  );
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
