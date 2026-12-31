/**
 * Healthcheck, Reserve, umgeschriebene Pfade, Komprimierung und Länder gegen ein echtes HAProxy.
 *
 *   pnpm haproxy:verify-options           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-options 3.2       # eine bestimmte
 *
 * Braucht Docker. Was geschrieben und zurückgelesen wird, hält `tests/haproxy/target-options.test.ts` fest.
 * Ob HAProxy damit tut, was die Oberfläche verspricht, zeigt nur HAProxy: ob eine Reserve erst einspringt
 * und dann wieder geht, ob ein Live-Strom trotz Komprimierung sofort ankommt, was ein Muster aus einem Pfad macht.
 *
 * Die Ziele sind Server in diesem Prozess: so lassen sie sich mittendrin abschalten.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage, type Server } from 'node:http';
import { connect, createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { addService, applyGlobalSettings, parseGlobalSettings, type CreateServiceInput } from '../lib/haproxy/config';
import { PRIVATE_NETWORKS } from '../lib/haproxy/countries';
import { rewritePath, type PathRewrite } from '../lib/haproxy/path-rewrite';
import { addStream, type CreateStreamInput } from '../lib/haproxy/streams';
import { bundledVersion } from '../lib/updates/bundle';

const VERSIONS = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['2.8', '3.0', bundledVersion('haproxy')];
const NAME = 'strix-verify-options';
const PORT = 18486;
/** Die TCP-Weiterleitungen. HAProxy sieht Verbindungen dorthin von 198.51.100.1, der Adresse des Netzes. */
const TCP = { reserve: 18487, blocked: 18488, elsewhere: 18489, allowed: 18490, refused: 18491 } as const;
const SUBNET = '198.51.100.0/24';

/** `accept-proxy`: der Aufruf nennt die Adresse selbst, von der er kommt. */
const BASE = `global
    log stdout format raw local0

defaults
    mode http
    log global
    option httplog
    option redispatch
    timeout connect 2s
    timeout client 30s
    timeout server 30s

frontend https_in
    bind :8080 accept-proxy

    # Globale HTTPS-Settings
    http-request set-header X-Test 1

# END AUTO TEST SERVICES

# END AUTO TEST BACKENDS
`;

/** Wer in welchem Land liegt. „AA“ enthält die Adresse, von der die TCP-Verbindungen kommen. */
const COUNTRIES = { AA: '198.51.100.0/24', BB: '203.0.113.0/24' } as const;
const FROM = { aa: '198.51.100.77', bb: '203.0.113.77', nowhere: '192.0.2.77', lan: '192.168.1.77' } as const;

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const remove = () => {
  spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });
  spawnSync('docker', ['network', 'rm', NAME], { stdio: 'ignore' });
};

/* ── Die Ziele ── */

/** Antwortet mit seinem Namen und dem Pfad, den es bekam. Merkt sich, was der Healthcheck fragte. */
function application(name: string, seen: { path: string; host: string }[] = []): Server {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/pruefung')) {
      seen.push({ path: url, host: req.headers.host ?? '' });
      res.writeHead(url.includes('krank') ? 404 : 204).end();
    } else if (url.startsWith('/strom')) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('data: eins\n\n');
      setTimeout(() => res.end('data: zwei\n\n'), 1500);
    } else if (url.startsWith('/gepackt')) {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync('schon gepackt '.repeat(300)));
    } else if (url.startsWith('/bild')) {
      res.writeHead(200, { 'content-type': 'image/png' }).end('x'.repeat(5000));
    } else if (url.startsWith('/fertig')) {
      res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-transform' }).end('x'.repeat(5000));
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`${name} ${url}${url.startsWith('/gross') ? ` ${'text '.repeat(1000)}` : ''}`);
    }
  });
  // Kein echtes WebSocket: nach der Umstellung kommt zurück, was ankommt.
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => undefined);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n');
    socket.on('data', (data) => socket.end(`${req.url} ${String(data)}`));
  });
  return server;
}

const listen = (server: Server | TcpServer, port = 0) =>
  new Promise<number>((resolve) => server.listen(port, '0.0.0.0', () => resolve((server.address() as AddressInfo).port)));
function stop(server: Server) {
  server.closeAllConnections();
  server.close();
}

/* ── Aufrufe ── */

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
  /** Nach wie vielen Millisekunden das erste Stück der Antwort da war. */
  first: number;
}

function options(host: string, path: string, headers: Record<string, string> = {}, from: string = FROM.lan) {
  return {
    path,
    headers: { host, ...headers },
    createConnection: () => {
      const socket = connect(PORT, '127.0.0.1');
      socket.write(`PROXY TCP4 ${from} 127.0.0.1 40000 443\r\n`);
      return socket;
    },
  };
}

function get(host: string, path: string, headers: Record<string, string> = {}, from?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const req = request(options(host, path, { connection: 'close', ...headers }, from), (res: IncomingMessage) => {
      const parts: Buffer[] = [];
      let first = 0;
      res.on('data', (part: Buffer) => {
        first ||= Date.now() - started;
        parts.push(part);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts), first }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('keine Antwort')));
    req.end();
  });
}
const text = async (host: string, path: string, headers?: Record<string, string>, from?: string) => {
  const reply = await get(host, path, headers, from);
  return reply.status === 200 ? reply.body.toString() : String(reply.status);
};

function upgrade(host: string, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request(
      options(host, path, { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'accept-encoding': 'gzip' })
    );
    req.on('upgrade', (_res, socket) => {
      socket.on('error', reject);
      socket.once('data', (data: Buffer) => {
        socket.destroy();
        resolve(data.toString());
      });
      socket.write('hallo');
    });
    req.on('response', (res) => resolve(String(res.statusCode)));
    req.on('error', reject);
    req.end();
  });
}

/** Was eine TCP-Verbindung zuerst liest. Leer: sie wurde abgewiesen. */
function knock(port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    const done = (answer: string) => {
      socket.destroy();
      resolve(answer);
    };
    socket.on('data', (data) => done(data.toString()));
    socket.on('error', () => done(''));
    socket.on('close', () => done(''));
    socket.setTimeout(4000, () => done(''));
  });
}

/** Bis etwas gilt, höchstens 20 Sekunden: der Healthcheck braucht drei Fehlschläge und zwei Erfolge im Abstand von zwei Sekunden. */
async function until(test: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    if (await test()) return true;
    await sleep(250);
  }
  return false;
}

/* ── Die Prüfungen ── */

const REWRITES: { host: string; rewrite: PathRewrite; paths: string[] }[] = [
  { host: 'weg', rewrite: { from: '/app', to: '/' }, paths: ['/app', '/app/', '/app/x?a=/app/b', '/app//boese.example', '/apple', '/x/app/y', '/app/%2e%2e/x'] },
  { host: 'neu', rewrite: { from: '/app', to: '/shop/v1' }, paths: ['/app', '/app/', '/app/x?a=1', '/apple', '/'] },
  { host: 'davor', rewrite: { from: '/', to: '/shop' }, paths: ['/', '/x/y?a=1'] },
  { host: 'zeichen', rewrite: { from: '/a.b+c', to: '/' }, paths: ['/a.b+c/x', '/aXb+c/x'] },
];

async function verify(version: string) {
  console.log(`HAProxy ${version}`);
  const dir = mkdtempSync(join(tmpdir(), 'strix-options-'));
  const seen: { path: string; host: string }[] = [];
  const main = application('haupt', seen);
  const spare = application('reserve');
  const [mainPort, sparePort] = [await listen(main), await listen(spare)];
  let mainTcp = createTcpServer((socket) => socket.on('error', () => undefined).end('haupt'));
  const spareTcp = createTcpServer((socket) => socket.on('error', () => undefined).end('reserve'));
  const [mainTcpPort, spareTcpPort] = [await listen(mainTcp), await listen(spareTcp)];
  const at = (port: number) => `host.docker.internal:${port}`;

  const service = (id: string, patch: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
    scope: 'TEST', id, domains: [`${id.replaceAll('_', '-')}.example.org`], servers: [{ name: '', target: at(mainPort), weight: null }], redirect: null, routes: [],
    balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [], tunnel: false,
    healthcheck: false, backendTls: 'off', ...patch,
  });
  const stream = (id: string, port: number, patch: Partial<CreateStreamInput> = {}): CreateStreamInput => ({
    scope: 'TEST', id, name: '', port, servers: [{ name: '', target: at(mainTcpPort), weight: null }], balance: null, check: true, allowedSources: [], ...patch,
  });
  const withReserve = [{ name: '', target: at(mainPort), weight: null }, { name: '', target: at(sparePort), weight: null, backup: true }];

  let config = BASE;
  for (const { host, rewrite } of REWRITES) config = addService(config, service(host, { rewrite }));
  for (const input of [
    service('regel', {
      routes: [{ name: 'api', paths: ['/api'], servers: [{ name: '', target: at(sparePort) }], check: false, backendTls: 'off', rewrite: { from: '/api', to: '/' } }],
      compression: true,
    }),
    // Der umgeschriebene Pfad ist `/admin`, der aufgerufene `/app/admin`.
    service('pfade', {
      rewrite: { from: '/app', to: '/' }, lockedDomains: ['pfade.example.org'], allowedIps: ['10.9.9.9'],
      openPaths: ['/app/*'], deniedPaths: ['/app/zu/*'],
    }),
    service('packt', { compression: true }),
    service('packt_nicht'),
    service('krank', { healthcheck: true, healthcheckPath: '/pruefung?krank=1', healthcheckHost: 'innen.example.org:8080', healthcheckStatus: '200-399' }),
    service('wach', { healthcheck: true, healthcheckPath: '/pruefung?krank=2' }),
    service('codes', { healthcheck: true, healthcheckPath: '/pruefung?krank=3', healthcheckStatus: '200-299,404' }),
    service('reserve', { healthcheck: true, servers: withReserve }),
    service('gebunden', {
      healthcheck: true, sticky: true, balance: 'source',
      servers: [{ name: 'a', target: at(mainPort), weight: 2 }, { name: 'b', target: at(mainPort), weight: 1 }, { name: 'r', target: at(sparePort), weight: null, backup: true }],
    }),
    service('nur_aa', { allowedCountries: ['AA'], routes: [{ name: 'api', paths: ['/api'], servers: [{ name: '', target: at(sparePort) }], check: false, backendTls: 'off' }] }),
    service('ohne_aa', { blockedCountries: ['AA'], compression: true, paused: true }),
    service('umleitung', { servers: [], redirect: { to: 'https://example.org', keepPath: false, permanent: false }, allowedCountries: ['AA'] }),
    service('ausnahme', { allowedCountries: ['AA'], lockedDomains: ['ausnahme.example.org'], allowedIps: ['203.0.113.0/24'], openPaths: ['/offen'], bypassIps: ['192.0.2.0/24'] }),
    // Die Regel einer Wildcard trifft nicht, was ein genaues Ziel darunter bekommt.
    service('stern', { domains: ['*.stern.example.org'], allowedCountries: ['BB'] }),
    service('genau', { domains: ['genau.stern.example.org'] }),
  ]) config = addService(config, input);
  config = addStream(config, stream('tcp_reserve', TCP.reserve, { servers: [{ name: '', target: at(mainTcpPort), weight: null }, { name: '', target: at(spareTcpPort), weight: null, backup: true }] }));
  config = addStream(config, stream('tcp_blocked', TCP.blocked, { blockedCountries: ['AA'] }));
  config = addStream(config, stream('tcp_elsewhere', TCP.elsewhere, { blockedCountries: ['BB'] }));
  config = addStream(config, stream('tcp_allowed', TCP.allowed, { allowedCountries: ['AA'] }));
  config = addStream(config, stream('tcp_refused', TCP.refused, { allowedCountries: ['BB'], allowedSources: [SUBNET] }));

  const start = async () => {
    writeFileSync(join(dir, 'haproxy.cfg'), config);
    remove();
    docker('network', 'create', '--subnet', SUBNET, NAME);
    docker('run', '-d', '--name', NAME, '--network', NAME, '--user', 'root', '--add-host', 'host.docker.internal:host-gateway',
      '-p', `127.0.0.1:${PORT}:8080`, ...Object.values(TCP).flatMap((port) => ['-p', `127.0.0.1:${port}:${port}`]),
      '-v', `${dir.replaceAll('\\', '/')}:/etc/haproxy:ro`, `haproxy:${version}`, 'haproxy', '-f', '/etc/haproxy/haproxy.cfg');
    const up = await until(() => get('packt-nicht.example.org', '/').then(() => true, () => false));
    const problems = spawnSync('docker', ['logs', NAME], { encoding: 'utf8' });
    if (!up) throw new Error(`HAProxy startet nicht: ${problems.stdout}${problems.stderr}`);
    return `${problems.stdout}${problems.stderr}`.split('\n').filter((line) => /^\[(WARNING|ALERT)\]/.test(line) && !/placed after a 'use_backend'|is DOWN|is UP|has no server available|HAProxy was started as/.test(line));
  };

  try {
    mkdirSync(join(dir, 'strix-geo'));
    mkdirSync(join(dir, 'strix-lock'));
    writeFileSync(join(dir, 'strix-lock', 'paused.html'), 'Wartung');
    for (const [code, network] of Object.entries(COUNTRIES)) writeFileSync(join(dir, 'strix-geo', `${code}.lst`), `# Test\n${network}\n`);
    const warnings = await start();
    check('HAProxy lädt die Datei ohne Warnung', warnings.length === 0, warnings.join(' '));

    /* Pfade */
    for (const { host, rewrite, paths } of REWRITES) {
      const wrong: string[] = [];
      for (const path of paths) {
        const [pure, query] = path.split('?');
        const expected = `haupt ${rewritePath(rewrite, pure)}${query ? `?${query}` : ''}`;
        const got = await text(`${host}.example.org`, path);
        // HAProxy schreibt die Ziffern einer Kodierung groß, am Pfad ändert das nichts.
        if (got.toLowerCase() !== expected.toLowerCase()) wrong.push(`${path} ist „${got}“ statt „${expected}“`);
      }
      check(`${rewrite.from} wird zu ${rewrite.to}: ${paths.length} Pfade`, wrong.length === 0, wrong.join(', '));
    }
    check('an einer Pfad-Regel nur dort', (await text('regel.example.org', '/api/x')) === 'reserve /x' && (await text('regel.example.org', '/apis')) === 'reserve /apis' && (await text('regel.example.org', '/web')) === 'haupt /web');
    const paths = await Promise.all(['/app/x', '/app/zu/x', '/x', '/zu/x'].map((path) => text('pfade.example.org', path)));
    check('Sperren und Ausnahmen prüfen den aufgerufenen Pfad', paths.join() === 'haupt /x,403,403,403', paths.join());
    const logged = spawnSync('docker', ['logs', NAME], { encoding: 'utf8' });
    check('das Log nennt den aufgerufenen Pfad', `${logged.stdout}${logged.stderr}`.includes('"GET /app/x?a=/app/b HTTP/1.1"'));
    check('WebSocket geht durch, umgeschrieben und neben der Komprimierung', (await upgrade('regel.example.org', '/api/ws')) === '/ws hallo');

    /* Komprimierung */
    const gzip = { 'accept-encoding': 'gzip' };
    const big = await get('packt.example.org', '/gross', gzip);
    check('Text kommt gepackt an', big.headers['content-encoding'] === 'gzip' && gunzipSync(big.body).toString().startsWith('haupt /gross text'), String(big.headers['content-encoding']));
    check('nur bei dem, der es kann', (await get('packt.example.org', '/gross')).headers['content-encoding'] === undefined);
    check('und nur, wo es eingeschaltet ist', (await get('packt-nicht.example.org', '/gross', gzip)).headers['content-encoding'] === undefined);
    const packed = await get('packt.example.org', '/gepackt', gzip);
    check('schon Gepacktes bleibt, wie es ist', gunzipSync(packed.body).toString().startsWith('schon gepackt'));
    for (const path of ['/bild', '/fertig']) check(`${path} bleibt, wie es ist`, (await get('packt.example.org', path, gzip)).headers['content-encoding'] === undefined);
    const live = await get('packt.example.org', '/strom', gzip);
    check('ein Live-Strom kommt sofort und ungepackt', live.headers['content-encoding'] === undefined && live.first < 1000 && live.body.toString() === 'data: eins\n\ndata: zwei\n\n', `${live.first} ms`);

    /* Länder */
    const status = async (host: string, path: string, from: string) => (await get(`${host}.example.org`, path, {}, from)).status;
    const around = async (host: string, path = '/') => (await Promise.all([FROM.aa, FROM.bb, FROM.nowhere, FROM.lan].map((from) => status(host, path, from)))).join();
    check('nur aus einem Land: sonst niemand, private Adressen immer', (await around('nur-aa')) === '200,403,403,200', await around('nur-aa'));
    check('an der Pfad-Regel genauso', (await around('nur-aa', '/api/x')) === '200,403,403,200');
    check('ein Land gesperrt: nur das, auch vor der Wartungsseite', (await around('ohne-aa')) === '403,503,503,503', await around('ohne-aa'));
    check('an einer Weiterleitung', (await around('umleitung')) === '302,403,403,302', await around('umleitung'));
    check('Ausnahmen von der Sperre heben es nicht auf', (await around('ausnahme', '/offen')) === '200,403,403,200', await around('ausnahme', '/offen'));
    check('und die Sperre gilt weiter', (await around('ausnahme')) === '403,403,403,403', await around('ausnahme'));
    check('die Regel einer Wildcard trifft kein anderes Ziel', (await get('genau.stern.example.org', '/', {}, FROM.aa)).status === 200 && (await get('x.stern.example.org', '/', {}, FROM.aa)).status === 403);
    const acme = '/.well-known/acme-challenge/aB_-9';
    check('die Prüfung für Zertifikate kommt aus jedem Land durch', (await around('nur-aa', acme)) === '200,200,200,200');
    for (const path of ['/.well-known/acme-challenge/../../login', '/.well-known/acme-challenge/%2e%2e/login', '/.well-known/acme-challenge/a/b', `${acme}/`, `//${acme}`]) {
      check(`aber nichts daneben: ${path}`, (await status('nur-aa', path, FROM.bb)) === 403);
    }
    // Jede private Adresse, auch IPv6, trifft die eine Liste.
    check('IPv6 ohne Land wird abgewiesen, eine private Adresse nicht', PRIVATE_NETWORKS.includes('fc00::/7') && (await ipv6('nur-aa', '2001:db8::7')) === 403 && (await ipv6('nur-aa', 'fd00::7')) === 200);

    check('TCP: gesperrtes Land', (await knock(TCP.blocked)) === '' && (await knock(TCP.elsewhere)) === 'haupt');
    check('TCP: nur zugelassene, auch wenn die Adresse freigegeben ist', (await knock(TCP.allowed)) === 'haupt' && (await knock(TCP.refused)) === '');

    /* Healthcheck */
    check('ein Ziel mit unerwartetem Code geht aus dem Betrieb', await until(async () => (await text('krank.example.org', '/')) === '503'));
    check('üblich zählt 404 als gesund', (await text('wach.example.org', '/')) === 'haupt /');
    check('ein eigener Code auch', (await text('codes.example.org', '/')) === 'haupt /');
    const asked = seen.find((entry) => entry.path.endsWith('krank=1'));
    check('gefragt wird mit eigenem Pfad und Host', asked?.host === 'innen.example.org:8080', JSON.stringify(asked));
    check('ohne Angabe mit der Hauptdomain', seen.some((entry) => entry.path.endsWith('krank=2') && entry.host === 'wach.example.org'));

    /* Reserve */
    const cookieOf = (reply: Reply) => reply.headers['set-cookie']?.join() ?? '';
    const answers = async (host: string, count = 12) => {
      const names = new Set<string>();
      for (let i = 0; i < count; i++) names.add((await text(host, '/')).split(' ')[0]);
      return [...names].join();
    };
    check('solange das Ziel antwortet, bekommt die Reserve nichts', (await answers('reserve.example.org')) === 'haupt' && (await answers('gebunden.example.org')) === 'haupt' && (await knock(TCP.reserve)) === 'haupt');
    const bound = cookieOf(await get('gebunden.example.org', '/')).split(';')[0];
    check('die Sitzungsbindung nennt ein gewöhnliches Ziel', /^STRIXSRV=[ab]$/.test(bound), bound);
    stop(main);
    mainTcp.close();
    check('fallen alle aus, springt sie ein', await until(async () => (await text('reserve.example.org', '/')) === 'reserve /' && (await text('gebunden.example.org', '/')) === 'reserve /'));
    const moved = await get('gebunden.example.org', '/', { cookie: bound });
    check('auch für gebundene Besucher, ohne sie an sich zu binden', moved.body.toString() === 'reserve /' && /^STRIXSRV=;/.test(cookieOf(moved)), cookieOf(moved));
    check('und bei TCP', await until(async () => (await knock(TCP.reserve)) === 'reserve'));
    await listen(main, mainPort);
    mainTcp = createTcpServer((socket) => socket.on('error', () => undefined).end('haupt'));
    await listen(mainTcp, mainTcpPort);
    check('antwortet das Ziel wieder, geht alles zurück', await until(async () => (await answers('reserve.example.org', 3)) === 'haupt' && (await answers('gebunden.example.org', 3)) === 'haupt' && (await knock(TCP.reserve)) === 'haupt'));

    /* Für alle Ziele */
    const current = parseGlobalSettings(config);
    const everywhere = (rule: { blockedCountries: string[]; allowedCountries: string[] }) => {
      config = applyGlobalSettings(config, { httpsLines: current.httpsLines!, protection: { blockedIps: [], ...rule, rateLimit: null } });
      return start();
    };
    await everywhere({ blockedCountries: [], allowedCountries: ['AA'] });
    check('für alle Ziele: nur aus einem Land', (await around('packt')) === '200,403,403,200', await around('packt'));
    check('die Prüfung für Zertifikate kommt auch dann durch', (await around('packt', acme)) === '200,200,200,200');
    check('der Abgleich zwischen Knoten auch', (await status('packt', '/api/sync/node', FROM.bb)) === 200 && (await status('packt', '/api/sync/node/x', FROM.bb)) === 403);
    await everywhere({ blockedCountries: ['AA'], allowedCountries: [] });
    check('für alle Ziele: ein Land gesperrt', (await around('packt')) === '403,200,200,200', await around('packt'));
  } finally {
    remove();
    stop(main);
    stop(spare);
    mainTcp.close();
    spareTcp.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Wie `get`, von einer IPv6-Adresse. */
function ipv6(host: string, from: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        path: '/',
        headers: { host: `${host}.example.org`, connection: 'close' },
        createConnection: () => {
          const socket = connect(PORT, '127.0.0.1');
          socket.write(`PROXY TCP6 ${from} ::1 40000 443\r\n`);
          return socket;
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function run() {
  for (const version of VERSIONS) await verify(version);
  console.log(failed === 0 ? '\nAlles in Ordnung.' : `\n${failed} Prüfungen gescheitert.`);
  process.exit(failed === 0 ? 0 : 1);
}

void run();
