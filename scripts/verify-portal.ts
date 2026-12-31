/**
 * Angemeldete Adressen gegen ein echtes HAProxy prüfen, für HTTP und TCP: gesperrt vor der Anmeldung,
 * offen danach, zu nach Ablauf ohne dass jemand nachfragt, offen nach einem Neuladen und Neustart.
 *
 *   pnpm haproxy:verify-portal           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-portal 3.2       # eine bestimmte
 *
 * Braucht Docker. Die Anfragen kommen aus dem Container selbst, von verschiedenen Adressen in
 * 127.0.0.0/8: durch die Portfreigabe von Docker trügen alle dieselbe. Strix läuft hier nicht. Was es
 * zur Laufzeit tut, sind dieselben Funktionen wie im Betrieb (`lib/haproxy/portal-runtime.ts`).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addService, type CreateServiceInput } from '../lib/haproxy/config';
import { createPasswordLock } from '../lib/haproxy/password-lock';
import { lockPages } from '../lib/haproxy/lock-page';
import { PORTAL_PATHS, portalEntries, portalMapFile, renderPortalMap } from '../lib/haproxy/portal';
import { cutConnections, oldWorkers } from '../lib/haproxy/portal-runtime';
import { replaceMap } from '../lib/haproxy/stats-socket';
import type { Ask } from '../lib/haproxy/stats-socket';
import { addStream, type CreateStreamInput } from '../lib/haproxy/streams';
import { syncAccess } from '../lib/haproxy/user-lock';
import { bundledVersion } from '../lib/updates/bundle';

const VERSIONS = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['2.8', '3.0', bundledVersion('haproxy')];
const NAME = 'strix-verify-portal';
const STATS = 18491;
const MASTER = 18492;
const PORTAL = { users: ['ada'], groups: ['technik'] };
const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
/** Wer sich anmeldet, wer es nicht tut, und wer eine feste Adresse hat. */
const [GUEST, STRANGER, OFFICE] = ['127.0.0.5', '127.0.0.6', '127.0.0.7'];

const BASE = `global
    log stdout format raw local0
    stats socket ipv4@0.0.0.0:9999 level admin

defaults
    mode http
    timeout connect 5s
    timeout client 60s
    timeout server 60s

frontend https_in
    bind :8080

    # Globale HTTPS-Settings
    http-request set-header X-Test 1

# END AUTO TEST SERVICES

frontend anwendung
    bind 127.0.0.1:9001
    http-request return status 200 content-type text/plain string "drin"

frontend strix
    bind 127.0.0.1:7080
    http-request return status 200 content-type text/plain lf-string "strix %[path] %[req.fhdr(x-forwarded-for)]"

# END AUTO TEST BACKENDS
`;

const service = (id: string, patch: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
  scope: 'TEST', id, domains: [`${id}.test`], servers: [{ name: '', target: '127.0.0.1:9001', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [`${id}.test`], passwordLock: null, allowedIps: [], portal: PORTAL,
  responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false, backendTls: 'off', ...patch,
});
const stream = (port: number, patch: Partial<CreateStreamInput> = {}): CreateStreamInput => ({
  scope: 'TEST', id: `tcp_${port}`, name: '', port, servers: [{ name: '', target: '127.0.0.1:9003', weight: null }], balance: null, check: false,
  allowedSources: [], portal: PORTAL, ...patch,
});

/** Ein Dienst ohne HTTP: begrüßt und hält die Verbindung, bis sie jemand trennt. */
const TCP_SERVICE = `use IO::Socket::INET;
$SIG{PIPE} = 'IGNORE'; $SIG{CHLD} = 'IGNORE';
my $server = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 9003, Listen => 50, ReuseAddr => 1) or die $!;
while (my $client = $server->accept) { next if fork; syswrite $client, "hallo"; sysread $client, my $data, 100; exit }
`;
/** `client.pl <adresse> <port> [host] [pfad]`: der Status, bei TCP „offen“ oder „zu“. */
const CLIENT = `use IO::Socket::INET;
my ($from, $port, $host, $path) = @ARGV;
my $s = IO::Socket::INET->new(PeerAddr => "127.0.0.1:$port", LocalAddr => $from, Timeout => 3) or do { print 'zu'; exit };
if (!$host) { my $n = sysread $s, my $data, 5; print $n ? 'offen' : 'zu'; exit }
print $s "GET $path HTTP/1.0\\r\\nHost: $host\\r\\nX-Forwarded-For: 203.0.113.9\\r\\n\\r\\n"; my $all = join '', <$s>;
my ($status) = $all =~ /^HTTP\\S+ (\\d+)/; my ($body) = $all =~ /\\r\\n\\r\\n(.*)/s; print $status == 200 ? $body : $status;
`;
/** `hold.pl <adresse> <port> <datei>`: hält eine Verbindung und schreibt, wenn sie endet. */
const HOLD = `use IO::Socket::INET;
my ($from, $port, $file) = @ARGV;
my $s = IO::Socket::INET->new(PeerAddr => "127.0.0.1:$port", LocalAddr => $from) or die $!;
sysread $s, my $data, 5; open my $f, '>', $file; syswrite $f, 'offen'; sysread $s, $data, 5; truncate $f, 0; seek $f, 0, 0; syswrite $f, 'getrennt';
`;

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
}

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const remove = () => spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => Math.floor(Date.now() / 1000);

const askAt = (port: number): Ask => (command) =>
  new Promise((resolve) => {
    const socket = createConnection(port, '127.0.0.1');
    let answer = '';
    socket.setTimeout(10_000, () => socket.destroy(new Error('Zeit')));
    socket.on('connect', () => socket.write(`${command}\n`));
    socket.on('data', (chunk) => (answer += chunk));
    socket.on('error', () => resolve(null));
    socket.on('close', () => resolve(answer));
  });
const stats = askAt(STATS);
const master = askAt(MASTER);

const http = (from: string, host: string, path = '/') => docker('exec', NAME, 'perl', '/etc/haproxy/client.pl', from, '8080', `${host}.test`, path);
const tcp = (from: string, port: number) => docker('exec', NAME, 'perl', '/etc/haproxy/client.pl', from, String(port));

async function ready(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if ((await stats('show info'))?.includes('Version')) return;
    await wait(250);
  }
  throw new Error(`HAProxy startet nicht: ${spawnSync('docker', ['logs', NAME], { encoding: 'utf8' }).stderr}`);
}

async function verify(version: string) {
  console.log(`HAProxy ${version}`);
  const dir = mkdtempSync(join(tmpdir(), 'strix-portal-'));
  let text = addService(BASE, service('wiki'));
  text = addService(text, service('fest', { allowedIps: [OFFICE] }));
  text = addService(text, service('pfade', { deniedPaths: ['/admin/*'], openPaths: ['/health'] }));
  text = addService(text, service('passwort', { passwordLock: createPasswordLock('Geheim-12345') }));
  text = addService(text, service('benutzer', { userLock: { users: ['ada'], groups: [], key: KEY } }));
  text = addService(text, service('portal', {
    lockedDomains: [], portal: null, portalPage: true, servers: [{ name: '', target: '127.0.0.1:7080', weight: null }],
  }));
  text = addStream(text, stream(2222));
  text = addStream(text, stream(2223, { allowedSources: [OFFICE] }));
  text = addStream(text, stream(2224, { portal: null }));
  text = syncAccess(text, { port: 7080, generations: new Map([['ada', 'aaaaaaaaaa']]), groups: new Map(), returnTo: null });

  const ids = portalEntries(text).map((entry) => entry.id);
  /** Was `syncPortal` tut: erst die Datei, dann der laufende Prozess. */
  const open = async (map: Map<string, number>, running = true) => {
    const content = renderPortalMap(map);
    for (const id of ids) {
      writeFileSync(join(dir, 'strix-portal', `${id}.map`), content);
      if (running && !(await replaceMap(stats, portalMapFile(id), content))) throw new Error(`Die Liste ${portalMapFile(id)} ließ sich nicht setzen.`);
    }
  };
  /** Alles, was angemeldete Adressen kennt, von einer Adresse aus. */
  const reach = (from: string) => ({
    wiki: http(from, 'wiki'), fest: http(from, 'fest'), pfade: http(from, 'pfade'), passwort: http(from, 'passwort'), benutzer: http(from, 'benutzer'),
    tcp: tcp(from, 2222), tcpFest: tcp(from, 2223),
  });
  const closed = { wiki: '403', fest: '403', pfade: '403', passwort: '401', benutzer: '302', tcp: 'zu', tcpFest: 'zu' };
  const passed = { wiki: 'drin', fest: 'drin', pfade: 'drin', passwort: 'drin', benutzer: 'drin', tcp: 'offen', tcpFest: 'offen' };
  const same = (name: string, got: object, wanted: object) => check(name, JSON.stringify(got) === JSON.stringify(wanted), JSON.stringify(got));

  try {
    for (const folder of ['strix-lock', 'strix-portal']) mkdirSync(join(dir, folder));
    for (const page of lockPages()) writeFileSync(join(dir, 'strix-lock', page.file), page.html);
    writeFileSync(join(dir, 'service.pl'), TCP_SERVICE);
    writeFileSync(join(dir, 'client.pl'), CLIENT);
    writeFileSync(join(dir, 'hold.pl'), HOLD);
    writeFileSync(join(dir, 'haproxy.cfg'), text);
    await open(new Map(), false);
    remove();
    docker('run', '-d', '--name', NAME, '--user', 'root', '-p', `127.0.0.1:${STATS}:9999`, '-p', `127.0.0.1:${MASTER}:9998`,
      '-v', `${dir.replaceAll('\\', '/')}:/etc/haproxy`, `haproxy:${version}`, 'haproxy', '-S', '0.0.0.0:9998', '-f', '/etc/haproxy/haproxy.cfg');
    await ready();
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/service.pl');
    await wait(500);
    same('ohne Anmeldung ist alles zu', reach(GUEST), closed);
    same('eine feste Adresse kommt nur dort durch, wo sie steht', reach(OFFICE), { ...closed, fest: 'drin', tcpFest: 'offen' });
    check('eine Weiterleitung ohne beides bleibt offen für alle', tcp(STRANGER, 2224) === 'offen');
    check('ein offener Pfad bleibt offen, ein gesperrter gesperrt', http(GUEST, 'pfade', '/health') === 'drin' && http(GUEST, 'pfade', '/admin/x') === '403');

    const loadedAt = await stats('show info');
    await open(new Map([[GUEST, now() + 600]]));
    same('nach der Anmeldung ist alles offen, ohne Neuladen', reach(GUEST), passed);
    check('es lief derselbe Prozess weiter', /Pid: \d+/.exec(loadedAt ?? '')?.[0] === /Pid: \d+/.exec((await stats('show info')) ?? '')?.[0]);
    same('nur für diese Adresse', reach(STRANGER), closed);
    check('ein gesperrter Pfad bleibt auch dann gesperrt', http(GUEST, 'pfade', '/admin/x') === '403');

    const many = new Map(Array.from({ length: 900 }, (_, i) => [`2001:db8:${i.toString(16)}:1::/64`, now() + 600] as const));
    await open(new Map([...many, [GUEST, now() + 600]]));
    const inside = await stats(`get map ${portalMapFile('wiki')} 2001:db8:383:1:aa::1`);
    check('900 Adressen passen hinein, und IPv6 gilt als /64', /found=yes|match=yes/.test(inside ?? ''), inside ?? '');

    // Eine Verbindung von vor dem Neuladen lebt im alten Prozess weiter.
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/hold.pl', GUEST, '2222', '/tmp/gast');
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/hold.pl', OFFICE, '2223', '/tmp/buero');
    await wait(700);
    await master('reload');
    await ready();
    same('nach einem Neuladen gilt die Anmeldung weiter', reach(GUEST), passed);
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/hold.pl', GUEST, '2223', '/tmp/gast2');
    await wait(700);
    const held = () => ['gast', 'gast2', 'buero'].map((file) => docker('exec', NAME, 'cat', `/tmp/${file}`)).join(' ');
    check('laufende Verbindungen überstehen das Neuladen', held() === 'offen offen offen', held());

    // Beenden oder Entfernen: die Adresse fällt vor ihrem Ende weg.
    await open(new Map());
    const processes = [stats, ...(await oldWorkers(master))];
    check('der alte Prozess ist zu finden', processes.length > 1, String(processes.length));
    await cutConnections(processes, text, new Map(ids.map((id) => [id, [GUEST, OFFICE]])));
    await wait(700);
    check('danach enden ihre Verbindungen, in beiden Prozessen, die der festen Adresse nicht', held() === 'getrennt getrennt offen', held());
    same('und neue kommen nicht mehr durch', reach(GUEST), closed);

    const until = now() + 9;
    await open(new Map([[GUEST, until]]));
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/hold.pl', GUEST, '2222', '/tmp/gast');
    docker('restart', '-t', '1', NAME);
    await ready();
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/service.pl');
    await wait(500);
    check('nach einem Neustart gilt sie weiter', http(GUEST, 'wiki') === 'drin' && tcp(GUEST, 2222) === 'offen');
    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/hold.pl', GUEST, '2222', '/tmp/gast3');
    await wait(Math.max(0, until - now() + 1) * 1000 + 500);
    same('und läuft von selbst ab, ohne dass jemand nachfragt', reach(GUEST), closed);
    check('eine laufende Verbindung bleibt dabei offen', docker('exec', NAME, 'cat', '/tmp/gast3') === 'offen');

    check('die Portalseite steht jedem offen und erfährt die echte Adresse', http(STRANGER, 'portal') === `strix /api/access/portal ${STRANGER}`, http(STRANGER, 'portal'));
    check('die Anmeldung darunter auch', http(STRANGER, 'portal', PORTAL_PATHS.login) === `strix /api/access/login ${STRANGER}`);
    for (const path of ['/dashboard', '/api/users', '/.strix/', '/.strix/anmelden/', '/.strix/anmelden/../../api/users', '/.strix/portal%2f..', '//', '/api/access/portal', '/.STRIX/portal', '/_next/static/x.js']) {
      const got = http(STRANGER, 'portal', path);
      check(`und sonst nichts von Strix: ${path}`, got === '404', got);
    }
  } finally {
    remove();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  for (const version of VERSIONS) await verify(version);
  console.log(failed === 0 ? '\nAlles in Ordnung.' : `\n${failed} Prüfungen gescheitert.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
