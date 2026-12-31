/**
 * Die Schutzregeln gegen ein echtes HAProxy prüfen: Angriffsmuster, Sperren auf Zeit,
 * auffälliges Verhalten, Sperrlisten und die Bot-Prüfung, samt der Seite, die ein Browser bekommt.
 *
 *   pnpm haproxy:verify-shield           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-shield 3.2       # eine bestimmte
 *
 * Braucht Docker. `tests/haproxy/shield.test.ts` hält fest, was geschrieben und
 * zurückgelesen wird. Ob HAProxy dieselbe Aufgabe rechnet wie der Browser, ob ein
 * Muster in PCRE trifft und ob eine Sperre wirklich ausläuft, zeigt nur HAProxy.
 *
 * Wer `shieldLines`, `PROBE_PATTERNS` oder `bot-page.ts` ändert, lässt es laufen.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { BOT_LINE, CALM_LINE, DEFAULT_SHIELD, patternFile, type ShieldSettings } from '../lib/haproxy/shield';
import type { ExperimentalFeature } from '../lib/haproxy/experimental-features';
import { syncShield } from '../lib/haproxy/config';
import { renderBotPage } from '../lib/haproxy/bot-page';
import { parseBanTable } from '../lib/haproxy/bans';
import { bundledVersion } from '../lib/updates/bundle';

const VERSIONS = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['2.8', '3.0', bundledVersion('haproxy')];
const NAME = 'strix-verify-shield';
const PORT = 18482;
const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');

const base = (botTarget: boolean) => `global
    log stdout format raw local0
    stats socket /tmp/admin.sock mode 600 level admin

defaults
    mode http
    log global
    option httplog
    timeout connect 5s
    timeout client 30s
    timeout server 30s

frontend public_https
    bind :8080

    # Globale HTTPS-Settings
    http-request set-header X-Test 1

    use_backend shop if { hdr(host) -i shop.test }
    use_backend app if { hdr(host) -i app.test }
    use_backend ruhig if { hdr(host) -i ruhig.test }
    default_backend sonst

backend sonst
    http-request return status 200 content-type text/plain string "drin"

backend app
    server a 127.0.0.1:9001

backend ruhig
    ${CALM_LINE}
    server a 127.0.0.1:9001

# Die Anwendung dahinter: 401 auf /login, 404 auf /fehlt, sonst 200. Eigene Antworten von
# HAProxy zählen nicht, deshalb steht sie in einem eigenen Abschnitt.
frontend anwendung
    bind 127.0.0.1:9001
    http-request return status 401 content-type text/plain string "nein" if { path /login }
    http-request return status 404 content-type text/plain string "fehlt" if { path_beg /fehlt }
    http-request return status 200 content-type text/plain string "app"

backend shop
${botTarget ? `    ${BOT_LINE}\n` : ''}    http-request return status 200 content-type text/plain string "shop"
`;

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
}

interface Reply {
  status: number;
  body: string;
}

/** Roh über `node:http`: `fetch` räumt `..` aus dem Pfad, bevor HAProxy ihn sieht. */
function get(path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, path, method, headers: { host: 'a.test', ...headers } }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** Das Skript der Seite ausführen wie ein Browser, zurück kommt das Cookie. */
function solve(page: string): string {
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1];
  if (!script) throw new Error('Die Seite trägt kein Skript.');
  const document = { cookie: '', getElementById: () => ({}) };
  let clock = 0;
  const queue: (() => void)[] = [];
  runInNewContext(script, {
    document,
    navigator: { cookieEnabled: true },
    location: { protocol: 'http:', href: '/', replace: () => undefined },
    sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    setTimeout: (fn: () => void) => void queue.push(fn),
    Date: { now: () => (clock += 5) },
  });
  while (!document.cookie && queue.length > 0) queue.shift()!();
  return document.cookie.split(';')[0];
}

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const remove = () => spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });

async function withProxy(
  version: string,
  settings: ShieldSettings,
  botTarget: boolean,
  run: () => Promise<void>,
  /** Was auf der Sperrliste und auf der Liste der Bekannten steht, und ob Experimentelles ausgeschaltet ist. */
  extra: { listed?: string; known?: string; features?: ExperimentalFeature[] } = {}
) {
  const dir = mkdtempSync(join(tmpdir(), 'strix-shield-'));
  try {
    mkdirSync(join(dir, 'strix-shield'));
    writeFileSync(join(dir, 'haproxy.cfg'), syncShield(base(botTarget), { settings, newKey: KEY, freeHost: 'strix.test', features: extra.features }));
    for (const [file, content] of [
      ['paths.lst', patternFile('paths')],
      ['queries.lst', patternFile('queries')],
      ['agents.lst', patternFile('agents')],
      ['challenge.html', renderBotPage(settings.difficulty)],
      ...['spamhaus', 'vpn', 'hosting', 'tor'].map((id) => [`list-${id}.lst`, `# Kopf\n${extra.listed ?? '192.0.2.1'}\n2001:db8::/32\n`]),
      ['list-known.lst', `# Kopf\n${extra.known ?? '192.0.2.2'}\n`],
    ]) {
      writeFileSync(join(dir, 'strix-shield', file), content);
    }
    remove();
    // Als root wie im Stack: `mkdtemp` legt den Ordner unter Linux nur für den Besitzer lesbar an.
    docker('run', '-d', '--name', NAME, '--user', 'root', '-p', `127.0.0.1:${PORT}:8080`, '-v', `${dir.replaceAll('\\', '/')}:/etc/haproxy:ro`,
      `haproxy:${version}`, 'haproxy', '-f', '/etc/haproxy/haproxy.cfg');
    for (let i = 0; ; i++) {
      try {
        await get('/.well-known/bereit');
        break;
      } catch (err) {
        if (i > 40) throw new Error(`HAProxy startet nicht: ${logs()} ${String(err)}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await run();
  } finally {
    remove();
    rmSync(dir, { recursive: true, force: true });
  }
}

const logs = () => {
  const out = spawnSync('docker', ['logs', NAME], { encoding: 'utf8' });
  return out.stdout + out.stderr;
};
const socket = (command: string) => docker('exec', NAME, 'sh', '-c', `echo "${command}" | socat - /tmp/admin.sock`);
const table = (name = 'strix_bans') => parseBanTable(socket(`show table ${name}`));
const clear = () => ['strix_watch', 'strix_caught'].forEach((name) => socket(`clear table ${name}`));

async function verify(version: string) {
  console.log(`HAProxy ${version}`);

  await withProxy(version, { ...DEFAULT_SHIELD, probes: 'log' }, false, async () => {
    check('meldet nur: die Anfrage geht durch', (await get('/.env')).status === 200);
    check('meldet nur: der Vermerk steht im Log', /\{muster\}/.test(logs()), logs().slice(-300));
  });

  await withProxy(version, { ...DEFAULT_SHIELD, probes: 'block', freePaths: ['/frei/'] }, false, async () => {
    for (const path of ['/.env', '/%2eenv', '/.GIT/config', '/a/..%2f..%2fetc/passwd', '/a/../../b', '/?x=$%7Bjndi:ldap', "/?id=1'+UNION+SELECT+1", '/shell.php']) {
      const { status } = await get(path);
      check(`lehnt ab: ${path}`, status === 403, String(status));
    }
    check('lehnt Scanner ab', (await get('/', { 'user-agent': 'sqlmap/1.8' })).status === 403);
    for (const path of ['/', '/index.php?q=union+select', '/team/repo.git/info/refs', '/frei/.env', '/.well-known/x']) {
      const { status } = await get(path);
      check(`lässt durch: ${path}`, status === 200, String(status));
    }
    // Die Anwendung dahinter löst den Pfad oft selbst auf: frei ist er dann keiner mehr.
    for (const path of ['/.well-known/../.env', '/.well-known/%2e%2e/.env', '/.well-known/%252e%252e/.env', '/.well-known/..;/.env', '/.well-known/..%5c.env', '/frei/../.env']) {
      const { status } = await get(path);
      check(`ein freier Pfad führt nicht hinaus: ${path}`, status === 403 || status === 400, String(status));
    }
  });

  await withProxy(version, { ...DEFAULT_SHIELD, probes: 'block', ban: { hits: 3, duration: '10m' } }, false, async () => {
    await get('/.env');
    await get('/.env');
    check('sperrt nicht vor dem dritten Treffer', (await get('/')).status === 200);
    await get('/.env');
    check('sperrt danach jede Anfrage', (await get('/')).status === 403);
    const before = table();
    check('nennt Adresse und Treffer', before.length === 1 && before[0].hits === 3, JSON.stringify(before));
    await new Promise((resolve) => setTimeout(resolve, 2100));
    await get('/');
    const after = table();
    check('eine gewöhnliche Anfrage verlängert die Sperre nicht', after[0].expiresIn < before[0].expiresIn, JSON.stringify([before, after]));
    docker('exec', NAME, 'sh', '-c', `echo "clear table strix_bans key ::ffff:${before[0].address}" | socat - /tmp/admin.sock`);
    check('gibt nach dem Leeren wieder frei', (await get('/')).status === 200);
  });

  const guard = { logins: 4, scans: 12, duration: '10m' } as const;
  await withProxy(version, { ...DEFAULT_SHIELD, guard }, false, async () => {
    const app = { host: 'app.test' };
    const calm = { host: 'ruhig.test' };
    for (let i = 0; i < 6; i++) await get('/login', app);
    check('ein 401 ohne Anmeldeversuch zählt nicht', (await get('/', app)).body === 'app');
    for (let i = 0; i < 6; i++) await get('/login', calm, 'POST');
    for (let i = 0; i < 15; i++) await get('/fehlt', calm);
    check('ein ausgenommenes Ziel zählt nicht', (await get('/', app)).body === 'app');
    for (let i = 0; i < 6; i++) await get('/login', { host: 'strix.test' }, 'POST');
    for (let i = 0; i < 3; i++) await get('/login', app, 'POST');
    check('drei Fehlversuche sperren noch nicht', (await get('/', app)).body === 'app');
    await get('/login', { ...app, authorization: 'Basic eDp5' });
    check('der vierte sperrt, auch an anderen Zielen', (await get('/')).status === 403);
    const caught = table('strix_caught');
    check('nennt die Adresse', caught.length === 1 && caught[0].hits === 1, JSON.stringify(caught));
    await new Promise((resolve) => setTimeout(resolve, 2100));
    await get('/');
    const later = table('strix_caught');
    check('die Sperre läuft ab, auch wenn weiter Anfragen kommen', later[0].expiresIn < caught[0].expiresIn, JSON.stringify([caught, later]));
    check('der Vermerk steht im Log', /\{sperre\}/.test(logs()));
    clear();
    check('gibt nach dem Leeren wieder frei', (await get('/', app)).body === 'app');
    for (let i = 0; i < 12; i++) await get(`/fehlt/${i}`, app);
    check('wer Seiten absucht, wird gesperrt', (await get('/')).status === 403);
  });

  // Der Rechner steht für HAProxy unter der Adresse des Docker-Netzes, meist 172.17.0.1.
  await withProxy(version, { ...DEFAULT_SHIELD, lists: ['spamhaus'], freePaths: ['/frei/'] }, false, async () => {
    check('wer auf der Liste steht, bekommt 403', (await get('/')).status === 403);
    check('freie Pfade bleiben frei', (await get('/frei/x')).status === 200);
    check('der Vermerk steht im Log', /\{liste\}/.test(logs()));
  }, { listed: '0.0.0.0/0' });
  await withProxy(version, { ...DEFAULT_SHIELD, lists: ['spamhaus'] }, false, async () => {
    check('wer nicht darauf steht, kommt durch', (await get('/')).status === 200);
  });

  const everyone = '0.0.0.0/0';
  await withProxy(version, { ...DEFAULT_SHIELD, lists: ['hosting'], freePaths: ['/frei/'] }, false, async () => {
    check('sperrt, wer aus einem Rechenzentrum kommt', (await get('/')).status === 403);
    check('der Vermerk steht im Log', /\{netz\}/.test(logs()));
    check('die Oberfläche von Strix bleibt erreichbar', (await get('/', { host: 'strix.test' })).status === 200);
    check('der Abgleich zwischen Knoten bleibt erreichbar', (await get('/api/sync/apply', { host: 'knoten.test' })).status === 200);
    check('aber nicht über einen Umweg im Pfad', (await get('/api/sync/../../x')).status === 403);
    check('freie Pfade bleiben frei', (await get('/frei/x')).status === 200);
  }, { listed: everyone });
  await withProxy(version, { ...DEFAULT_SHIELD, lists: ['hosting'], checks: ['vpn'] }, false, async () => {
    check('Suchmaschinen und iCloud Privat-Relay kommen durch', (await get('/')).body === 'drin');
  }, { listed: everyone, known: everyone });
  await withProxy(version, { ...DEFAULT_SHIELD, checks: ['vpn'] }, false, async () => {
    const page = await get('/');
    check('wer über ein VPN kommt, löst die Aufgabe', page.status === 403 && page.body.includes('<script>'), String(page.status));
    check('und kommt danach durch', (await get('/', { cookie: solve(page.body) })).body === 'drin');
    check('die Oberfläche von Strix fragt nicht', (await get('/', { host: 'strix.test' })).status === 200);
  }, { listed: everyone });
  await withProxy(version, { ...DEFAULT_SHIELD, checks: ['vpn'] }, false, async () => {
    check('wer nicht darüber kommt, merkt nichts', (await get('/')).body === 'drin');
  });

  await withProxy(version, { ...DEFAULT_SHIELD, probes: 'block', bot: 'always' }, true, async () => {
    check('ausgeschaltet greift kein Muster', (await get('/.env')).status === 200);
    check('ausgeschaltet kommt am Ziel mit Bot-Prüfung jeder durch', (await get('/', { host: 'shop.test' })).body === 'shop');
  }, { features: [] });

  await withProxy(version, { ...DEFAULT_SHIELD, bot: 'always', difficulty: 'normal', freePaths: ['/api/'] }, false, async () => {
    const page = await get('/');
    check('zeigt die Aufgabe', page.status === 403 && page.body.includes('<script>'), String(page.status));
    check('setzt Aufgabe und Fenster ein', /task="[0-9a-f]{64}",slot="\d+"/.test(page.body) && !page.body.includes('%%'));
    const cookie = solve(page.body);
    check('nimmt die Lösung des Browsers an', (await get('/', { cookie })).body === 'drin', cookie);
    const [name, value] = cookie.split('=');
    const [slot, nonce] = value.split('.');
    check('lehnt eine falsche Zahl ab', (await get('/', { cookie: `${name}=${slot}.${Number(nonce) + 1}` })).status === 403);
    check('lehnt ein fremdes Fenster ab', (await get('/', { cookie: `${name}=${Number(slot) + 1}.${nonce}` })).status === 403);
    check('lehnt Unsinn ab', (await get('/', { cookie: `${name}=x.y.z` })).status === 403);
    check('nimmt freie Pfade aus', (await get('/api/x')).status === 200 && (await get('/api/gruppe%2Fprojekt')).status === 200);
    for (const path of ['/api/../x', '/api/%2e%2e/x', '/.well-known/../x', '/api/sync/../../x', '/api/sync/%2e%2e/%2e%2e/x', '/api/%zz/../x']) {
      const { status } = await get(path);
      check(`löst die Aufgabe auch, wer über einen freien Pfad kommt: ${path}`, status === 403, String(status));
    }
    check('nimmt den Abgleich zwischen Knoten aus', (await get('/api/sync/apply', { host: 'knoten.test' })).status === 200);
    check('nimmt die Oberfläche aus', (await get('/', { host: 'strix.test' })).status === 200);
  });

  await withProxy(version, DEFAULT_SHIELD, true, async () => {
    const page = await get('/', { host: 'shop.test' });
    check('prüft nur am Ziel mit Schalter', page.status === 403 && (await get('/')).status === 200, String(page.status));
    const reply = await get('/', { host: 'shop.test', cookie: solve(page.body) });
    check('lässt dort nach der Aufgabe durch', reply.body === 'shop', String(reply.status));
  });

  await withProxy(version, { ...DEFAULT_SHIELD, bot: 'surge', surgeRate: 10 }, false, async () => {
    check('ohne Andrang kommt jeder durch', (await get('/')).status === 200);
    const replies = await Promise.all(Array.from({ length: 60 }, () => get('/')));
    check('bei Andrang erscheint die Aufgabe', replies.some((reply) => reply.status === 403));
  });
}

async function main() {
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    console.error('Docker ist nicht erreichbar.');
    process.exit(1);
  }
  for (const version of VERSIONS) await verify(version);
  console.log(failed === 0 ? 'Alles in Ordnung.' : `${failed} Prüfungen gescheitert.`);
  process.exit(failed === 0 ? 0 : 1);
}

void main().catch((err) => {
  remove();
  console.error(err);
  process.exit(1);
});
