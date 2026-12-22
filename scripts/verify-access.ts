/**
 * Die Sperre auf bestimmte Benutzer gegen ein echtes HAProxy prüfen: lässt es den Cookie
 * durch, den Strix ausstellt, und jeden anderen nicht?
 *
 *   pnpm haproxy:verify-access           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-access 3.2       # eine bestimmte
 *
 * Braucht Docker. `tests/haproxy/user-lock.test.ts` hält fest, was geschrieben und
 * zurückgelesen wird. Ob `hmac` und `strcmp` in HAProxy dasselbe rechnen wie Node, und wohin
 * eine Anfrage ohne Cookie geht, zeigt nur HAProxy.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addService, type CreateServiceInput } from '../lib/haproxy/config';
import { ACCESS_COOKIE, ACCESS_PATHS, sealedText, syncAccess } from '../lib/haproxy/user-lock';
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
  balance: null, sticky: false, lockedDomains: [`${id}.test`], passwordLock: null, userLock: { users: ['ada'], key: KEY },
  responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false, backendTls: 'off', ...patch,
});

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
  text = addService(text, service('wiki', { userLock: { users: ['ada', 'ben'], key: KEY } }));
  text = addService(text, service('offen', { lockedDomains: [], userLock: null }));
  text = addService(text, service('leer', { userLock: { users: ['weg'], key: KEY } }));
  try {
    writeFileSync(join(dir, 'haproxy.cfg'), syncAccess(text, { port: 7080, generations }));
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
