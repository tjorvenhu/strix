/**
 * Die Sperre auf bestimmte Benutzer gegen ein echtes HAProxy prüfen: lässt es den Cookie
 * durch, den Strix ausstellt, und jeden anderen nicht?
 *
 *   pnpm haproxy:verify-access           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-access 3.2       # eine bestimmte
 *
 * Braucht Docker. `tests/haproxy/user-lock.test.ts` hält fest, was geschrieben und
 * zurückgelesen wird. Ob `hmac` und `strcmp` in HAProxy dasselbe rechnen wie Node, und wohin
 * eine Anfrage ohne Cookie geht, zeigt nur HAProxy. Dasselbe gilt für die Ausnahmen
 * (`lock-exceptions.ts`): welche Pfade und Adressen vorbeikommen, an allen drei Sperren.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addService, type CreateServiceInput } from '../lib/haproxy/config';
import { ACCESS_COOKIE, ACCESS_PATHS, sealedText, syncAccess } from '../lib/haproxy/user-lock';
import { createPasswordLock } from '../lib/haproxy/password-lock';
import { lockPages } from '../lib/haproxy/lock-page';
import { PATH_CASES, PATH_EXCEPTIONS } from '../tests/helpers/lock-paths';
import { bundledVersion } from '../lib/updates/bundle';

const VERSIONS = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['2.8', '3.0', bundledVersion('haproxy')];
const NAME = 'strix-verify-access';
const PORT = 18483;
const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');

const BASE = `global
    log stdout format raw local0

defaults
    mode http
    timeout connect 5s
    timeout client 30s
    timeout server 30s

frontend https_in
    bind :8080

    # Globale HTTPS-Settings
    http-request set-header X-Test 1

# END AUTO TEST SERVICES

# Steht für die Anwendungen (9001) und für Strix (7080).
frontend anwendung
    bind 127.0.0.1:9001
    http-request return status 200 content-type text/plain string "drin"

frontend strix
    bind 127.0.0.1:7080
    http-request return status 200 content-type text/plain lf-string "strix %[path] %[query]"

# END AUTO TEST BACKENDS
`;

const service = (id: string, patch: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
  scope: 'TEST', id, domains: [`${id}.test`], servers: [{ name: '', target: '127.0.0.1:9001', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [`${id}.test`], passwordLock: null, userLock: { users: ['ada'], groups: [], key: KEY },
  responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false, backendTls: 'off', ...patch,
});

/** Ein Ziel, das auf WebSocket umstellt und danach zurückschickt, was kommt. HAProxy selbst kann kein 101 antworten. */
const WEBSOCKET = `use IO::Socket::INET;
$SIG{PIPE} = 'IGNORE';
my $server = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 9002, Listen => 5, ReuseAddr => 1) or die $!;
while (my $client = $server->accept) {
  while (my $line = <$client>) { last if $line =~ /^\\r?\\n$/ }
  print $client "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\\r\\n\\r\\n";
  $client->flush;
  sysread $client, my $data, 100;
  syswrite $client, $data;
  close $client;
}
`;

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
}

interface Reply {
  status: number;
  body: string;
  location: string;
}

function get(host: string, path: string, cookie = '', method = 'GET'): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, path, method, headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, location: res.headers.location ?? '' }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** Was über eine auf WebSocket umgestellte Verbindung zurückkommt, sonst der Status. */
function upgrade(host: string, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: PORT, path,
      headers: { host, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' },
    });
    req.on('upgrade', (_res, socket) => {
      socket.on('error', reject);
      socket.once('data', (data) => {
        socket.destroy();
        resolve(data.toString());
      });
      socket.write('hallo');
    });
    req.on('response', (res) => {
      res.resume();
      resolve(String(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

const now = () => Math.floor(Date.now() / 1000);
/** Wie `issueAccess` in `lib/auth/site-access.ts`. */
function cookie(subject: string, id: string, until = now() + 600, key = KEY): string {
  const seal = createHmac('sha256', Buffer.from(key, 'base64')).update(sealedText(subject, until, id)).digest('hex');
  return `${ACCESS_COOKIE}=${subject}|${until}|${seal}`;
}

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const remove = () => spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });

async function verify(version: string) {
  console.log(`HAProxy ${version}`);
  const dir = mkdtempSync(join(tmpdir(), 'strix-access-'));
  const generations = new Map([['ada', 'aaaaaaaaaa'], ['ben', 'bbbbbbbbbb']]);
  let text = addService(BASE, service('fotos'));
  text = addService(text, service('wiki', { userLock: { users: ['ada', 'ben'], groups: [], key: KEY } }));
  text = addService(text, service('offen', { lockedDomains: [], userLock: null }));
  // Dieselben Ausnahmen an beiden Sperren. `netz` und `netz-passwort` lassen dazu jede Adresse durch.
  const password = { userLock: null, passwordLock: createPasswordLock('Geheim-12345') };
  const everyone = { bypassIps: ['0.0.0.0/1', '128.0.0.0/1', '::/1', '8000::/1'] };
  text = addService(text, service('pfade', PATH_EXCEPTIONS));
  text = addService(text, service('pfade2', { ...password, ...PATH_EXCEPTIONS }));
  const websocket = { ...PATH_EXCEPTIONS, servers: [{ name: '', target: '127.0.0.1:9002', weight: null }] };
  text = addService(text, service('ws', websocket));
  text = addService(text, service('ws2', { ...password, ...websocket }));
  text = addService(text, service('netz', { ...PATH_EXCEPTIONS, ...everyone }));
  text = addService(text, service('netz2', { ...password, ...PATH_EXCEPTIONS, ...everyone }));
  // Die Sperre auf Adressen: einmal von außen, einmal von einer erlaubten Adresse, einmal mit vollem Zugriff.
  const addresses = { userLock: null, allowedIps: ['192.0.2.0/24'], ...PATH_EXCEPTIONS };
  text = addService(text, service('ip', addresses));
  text = addService(text, service('ip2', { ...addresses, allowedIps: everyone.bypassIps }));
  text = addService(text, service('ip3', { ...addresses, ...everyone }));
  text = addService(text, service('ip4', { ...addresses, servers: websocket.servers }));
  text = addService(text, service('fremd', { bypassIps: ['192.0.2.0/24', '2001:db8::/32'] }));
  text = addService(text, service('lang', {
    openPaths: Array.from({ length: 50 }, (_, i) => `/offen/abschnitt/${i}/*`),
    deniedPaths: Array.from({ length: 50 }, (_, i) => `/zu/abschnitt/unterabschnitt/${i}/*`),
  }));
  // Zwei Benutzergruppen, eine größer als eine Zeile von HAProxy, eine ohne Mitglied.
  const crowd = Array.from({ length: 90 }, (_, i) => `u${i}`);
  for (const id of crowd) generations.set(id, 'cccccccccc');
  const groups = new Map([['viele', crowd], ['niemand', []]]);
  text = addService(text, service('team', { userLock: { users: ['ada'], groups: ['viele', 'niemand'], key: KEY } }));
  text = addService(text, service('leer', { userLock: { users: ['weg'], groups: [], key: KEY } }));
  try {
    mkdirSync(join(dir, 'strix-lock'));
    for (const page of lockPages()) writeFileSync(join(dir, 'strix-lock', page.file), page.html);
    writeFileSync(join(dir, 'websocket.pl'), WEBSOCKET);
    writeFileSync(join(dir, 'haproxy.cfg'), syncAccess(text, { port: 7080, generations, groups, returnTo: { host: 'ip.test', needed: true } }));
    remove();
    // Als root wie im Stack: `mkdtemp` legt den Ordner unter Linux nur für den Besitzer lesbar an.
    docker('run', '-d', '--name', NAME, '--user', 'root', '-p', `127.0.0.1:${PORT}:8080`, '-v', `${dir.replaceAll('\\', '/')}:/etc/haproxy:ro`,
      `haproxy:${version}`, 'haproxy', '-f', '/etc/haproxy/haproxy.cfg');
    for (let i = 0; ; i++) {
      try {
        await get('offen.test', '/');
        break;
      } catch (err) {
        if (i > 20) throw new Error(`HAProxy startet nicht: ${spawnSync('docker', ['logs', NAME], { encoding: 'utf8' }).stderr}`, { cause: err });
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    docker('exec', '-d', NAME, 'perl', '/etc/haproxy/websocket.pl');

    check('eine offene Website bleibt offen', (await get('offen.test', '/')).body === 'drin');
    const first = await get('fotos.test', '/alben/1?a=b&c=d e'.replace(' ', '%20'));
    check('ohne Cookie zur Anmeldung', first.status === 302, String(first.status));
    const back = new URL(first.location, 'http://fotos.test');
    check('die Adresse kommt vollständig mit', back.pathname === ACCESS_PATHS.login && back.searchParams.get('weiter') === '/alben/1?a=b&c=d%20e', first.location);
    check('ein Formular ohne Cookie bekommt 401', (await get('fotos.test', '/', '', 'POST')).status === 401);

    const login = await get('fotos.test', `${ACCESS_PATHS.login}?weiter=%2Fx`);
    check('die Anmeldung landet bei Strix', login.body === 'strix /api/access/login weiter=%2Fx', login.body);
    check('das Formular der Anmeldung auch', (await get('fotos.test', ACCESS_PATHS.login, '', 'POST')).status === 200);
    check('das Abmelden landet bei Strix', (await get('fotos.test', ACCESS_PATHS.logout)).body.startsWith('strix /api/access/logout'));
    for (const path of ['/.strix/', '/.strix/anmelden/../../api/users', '/.strix/anmelden/', '/api/users', '/.strix/anmelden%2f..%2fapi']) {
      const reply = await get('fotos.test', path);
      check(`nichts anderes von Strix: ${path}`, !reply.body.startsWith('strix') && reply.status === 302, `${reply.status} ${reply.body}`);
    }
    const outside = await get('offen.test', ACCESS_PATHS.login);
    check('auf einer offenen Website gehört der Pfad ihr', outside.body === 'drin', outside.body);

    const ada = cookie('ada.aaaaaaaaaa', 'fotos');
    check('mit Cookie hinein', (await get('fotos.test', '/', ada)).body === 'drin');
    check('auch mit einem Formular', (await get('fotos.test', '/', ada, 'POST')).body === 'drin');
    check('neben anderen Cookies', (await get('fotos.test', '/', `a=1; ${ada}; b=2`)).body === 'drin');
    check('der Cookie öffnet keine andere Website', (await get('wiki.test', '/', ada)).status === 302);
    check('der zweite Benutzer dort, wo er darf', (await get('wiki.test', '/', cookie('ben.bbbbbbbbbb', 'wiki'))).body === 'drin');
    check('und sonst nicht', (await get('fotos.test', '/', cookie('ben.bbbbbbbbbb', 'fotos'))).status === 302);
    check('ein alter Stand gilt nicht', (await get('fotos.test', '/', cookie('ada.0000000000', 'fotos'))).status === 302);
    check('ein abgelaufener gilt nicht', (await get('fotos.test', '/', cookie('ada.aaaaaaaaaa', 'fotos', now() - 5))).status === 302);
    const longer = ada.replace(/\|(\d+)\|/, (_, until: string) => `|${Number(until) + 9999}|`);
    check('die Frist lässt sich nicht verlängern', (await get('fotos.test', '/', longer)).status === 302);
    const foreign = Buffer.from('x'.repeat(32)).toString('base64');
    check('ein fremder Schlüssel gilt nicht', (await get('fotos.test', '/', cookie('ada.aaaaaaaaaa', 'fotos', now() + 600, foreign))).status === 302);
    for (const [name, value] of [
      ['ohne Siegel', `${ACCESS_COOKIE}=ada.aaaaaaaaaa|${now() + 600}`],
      ['mit leerem Siegel', `${ACCESS_COOKIE}=ada.aaaaaaaaaa|${now() + 600}|`],
      ['leer', `${ACCESS_COOKIE}=`],
      ['mit zwei Cookies', `${ACCESS_COOKIE}=x|1|y; ${cookie('ben.bbbbbbbbbb', 'fotos')}`],
    ]) {
      check(`Cookie ${name} gilt nicht`, (await get('fotos.test', '/', value)).status === 302);
    }
    // 429: die Passwortabfrage zählt jede Eingabe, nach zehn ist Schluss.
    const outcome = ({ status, body }: Reply) => (body === 'drin' ? 'open' : status === 403 ? 'denied' : [302, 401, 429].includes(status) ? 'login' : String(status));
    for (const [name, host] of [['Benutzer', 'pfade.test'], ['Passwort', 'pfade2.test']]) {
      for (const method of ['GET', 'POST']) {
        const wrong: string[] = [];
        for (const { path, expected } of PATH_CASES) {
          const got = outcome(await get(host, path, '', method));
          if (got !== expected) wrong.push(`${path} ist ${got} statt ${expected}`);
        }
        check(`${name}, ${method}: ${PATH_CASES.length} Pfade offen, gesperrt oder mit Anmeldung`, wrong.length === 0, wrong.join(', '));
      }
      check(`${name}: der Parameter zählt nicht zum Pfad`, outcome(await get(host, '/health?a=/../b')) === 'open' && outcome(await get(host, '/x?/api/')) === 'login');
    }
    for (const host of ['ws.test', 'ws2.test']) {
      const [open, locked] = [await upgrade(host, '/api/live'), await upgrade(host, '/live')];
      check(`${host}: ein offener Pfad gilt auch für WebSocket, ein anderer nicht`, open === 'hallo' && (locked === '302' || locked === '401'), `${open}, ${locked}`);
    }
    for (const method of ['GET', 'POST']) {
      const wrong: string[] = [];
      for (const { path, expected } of PATH_CASES) {
        const [outside, inside] = [outcome(await get('ip.test', path, '', method)), outcome(await get('ip2.test', path, '', method))];
        // Von außen ist zu, was nicht offen ist. Von innen ist offen, was nicht gesperrt ist.
        if (outside !== (expected === 'open' ? 'open' : 'denied')) wrong.push(`${path} ist von außen ${outside}`);
        if (inside !== (expected === 'denied' ? 'denied' : 'open')) wrong.push(`${path} ist von innen ${inside}`);
      }
      check(`Adressen, ${method}: ${PATH_CASES.length} Pfade von außen und von innen`, wrong.length === 0, wrong.join(', '));
    }
    const full = await Promise.all(['/', '/admin/x', '/api/../admin'].map((path) => get('ip3.test', path)));
    check('Adressen: mit vollem Zugriff überall hin', full.every((reply) => reply.body === 'drin'));
    const [openSocket, lockedSocket] = [await upgrade('ip4.test', '/api/live'), await upgrade('ip4.test', '/live')];
    check('Adressen: ein offener Pfad gilt auch für WebSocket, ein anderer nicht', openSocket === 'hallo' && lockedSocket === '403', `${openSocket}, ${lockedSocket}`);
    const signedIn = cookie('ada.aaaaaaaaaa', 'pfade');
    check('angemeldet kommt man auf jeden übrigen Pfad', (await get('pfade.test', '/apifoo', signedIn)).body === 'drin');
    check('auf einen gesperrten auch dann nicht', outcome(await get('pfade.test', '/admin/x', signedIn)) === 'denied');
    check('die Anmeldung bleibt daneben erreichbar', (await get('pfade.test', ACCESS_PATHS.login)).body.startsWith('strix /api/access/login'));
    for (const host of ['netz.test', 'netz2.test']) {
      const replies = await Promise.all(['/', '/admin/x', '/api/../admin', '/apifoo'].map((path) => get(host, path)));
      check(`${host}: von einer genannten Adresse ohne Anmeldung, auch auf gesperrte Pfade`, replies.every((reply) => reply.body === 'drin'));
    }
    check('von jeder anderen Adresse zur Anmeldung', (await get('fremd.test', '/')).status === 302);
    check('lange Listen gelten bis zum Ende',
      outcome(await get('lang.test', '/offen/abschnitt/49/x')) === 'open' && outcome(await get('lang.test', '/zu/abschnitt/unterabschnitt/49/x')) === 'denied');

    const member = (id: string) => cookie(`${id}.cccccccccc`, 'team');
    const inside = await Promise.all([cookie('ada.aaaaaaaaaa', 'team'), member('u0'), member('u45'), member('u89')].map((value) => get('team.test', '/', value)));
    check('Mitglieder einer Benutzergruppe kommen hinein, auch die in der dritten Zeile', inside.every((reply) => reply.body === 'drin'));
    for (const subject of ['ben.bbbbbbbbbb', '', '|', '|viele', '|niemand', 'u90.cccccccccc']) {
      check(`und ${subject} nicht`, (await get('team.test', '/', cookie(subject, 'team'))).status === 302);
    }

    // Die Domain der Rückkehradresse ist hier von außen gesperrt, wie es die der Oberfläche oft ist.
    const returned = await get('ip.test', '/.strix/rueckkehr?code=a&state=b');
    check('die Rückkehr vom Anbieter kommt trotz Sperre durch', returned.body === 'strix /api/access/return code=a&state=b', `${returned.status} ${returned.body}`);
    for (const path of ['/.strix/rueckkehr/', '/.strix/rueckkehr/../../api/users', '/.strix/anmelden', '/.strix/', '/api/access/return', '/.STRIX/rueckkehr']) {
      const reply = await get('ip.test', path);
      check(`und sonst nichts von Strix: ${path}`, !reply.body.startsWith('strix'), `${reply.status} ${reply.body}`);
    }
    check('auf keiner anderen Domain', (await get('offen.test', '/.strix/rueckkehr')).body === 'drin' && (await get('fotos.test', '/.strix/rueckkehr')).status === 302);

    check('ohne übriges Konto kommt niemand durch', (await get('leer.test', '/', cookie('', 'leer'))).status === 302);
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
