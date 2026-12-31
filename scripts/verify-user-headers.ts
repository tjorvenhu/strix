/**
 * Den angemeldeten Benutzer als Kopfzeilen weitergeben (`lib/haproxy/user-headers.ts`), gegen ein echtes
 * HAProxy: bekommt das Ziel den richtigen Benutzer, und kommt keine Kopfzeile durch, die ein Besucher
 * selbst mitschickt, gleich in welcher Schreibweise und auf welchem Weg an der Sperre vorbei?
 *
 *   pnpm haproxy:verify-headers           # 2.8, 3.0 und die mitgelieferte Fassung
 *   pnpm haproxy:verify-headers 3.2       # eine bestimmte
 *
 * Braucht Docker. Was geschrieben und zurückgelesen wird, hält `tests/haproxy/user-headers.test.ts` fest.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect as connectHttp2 } from 'node:http2';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addService, replaceService, parseHaproxyConfig, toCreateInput, type CreateServiceInput } from '../lib/haproxy/config';
import { lockPages } from '../lib/haproxy/lock-page';
import { portalMapFile, renderPortalMap } from '../lib/haproxy/portal';
import { DEFAULT_USER_HEADERS, renderUserMap, USER_MAP_FILE, userMapUpdate, type Person } from '../lib/haproxy/user-headers';
import { ACCESS_COOKIE, forwardedPeople, sealedText, syncAccess } from '../lib/haproxy/user-lock';
import { bundledVersion } from '../lib/updates/bundle';

const VERSIONS = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['2.8', '3.0', bundledVersion('haproxy')];
const NAME = 'strix-verify-headers';
const PORT = 18486;
const PORT_H2 = 18487;
const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');

const BASE = `global
    log stdout format raw local0
    stats socket /tmp/admin.sock mode 600 level admin

defaults
    mode http
    timeout connect 5s
    timeout client 30s
    timeout server 30s

frontend https_in
    bind :8080
    bind :8081 proto h2

    # Globale HTTPS-Settings
    http-request set-header X-Test 1

# END AUTO TEST SERVICES

# Die Anwendung dahinter antwortet mit dem, was bei ihr ankommt.
frontend anwendung
    bind 127.0.0.1:9001
    http-request return status 200 content-type text/plain lf-string "%[req.hdrs,hex]"

frontend strix
    bind 127.0.0.1:7080
    http-request return status 200 content-type text/plain string "strix"

# END AUTO TEST BACKENDS
`;

const service = (id: string, patch: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
  scope: 'TEST', id, domains: [`${id}.test`], servers: [{ name: '', target: '127.0.0.1:9001', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [`${id}.test`], passwordLock: null, userLock: { users: ['ada', 'ben', 'neu'], groups: ['technik'], key: KEY },
  userHeaders: { ...DEFAULT_USER_HEADERS }, responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false, backendTls: 'off', ...patch,
});

/** Umlaute, Trennzeichen, Kodierungen und ein Zeilenumbruch, der eine eigene Kopfzeile begänne. */
const PEOPLE = new Map<string, Person>([
  ['ada', { name: 'Ada Müller | "Änne" 50% + 1, $HOME #x\\n €', email: 'ada@example.org', groups: ['Buchhaltung, Einkauf', 'Technik', 'Ärzte'] }],
  ['ben', { name: 'Ben\r\nRemote-User: chef@example.org', email: 'ben@example.org', groups: [] }],
  ['eva', { name: 'Eva', email: 'eva@example.org', groups: ['Technik'] }],
]);

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
}

type Headers = [name: string, value: string][];

/** Die Kopfzeilen, die beim Ziel ankamen, als `name: wert`. Keine Liste: es kam nichts an. */
const arrived = (body: string): string[] | null =>
  /^([0-9A-F]{2})+$/i.test(body) ? Buffer.from(body, 'hex').toString('utf8').split('\r\n').filter(Boolean) : null;

/** Roh über TCP: `node:http` nimmt weder doppelte Namen noch beliebige Zeichen darin. */
function raw(host: string, path: string, headers: Headers): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(PORT, '127.0.0.1');
    let answer = '';
    socket.on('error', reject);
    socket.on('data', (chunk) => (answer += chunk.toString('latin1')));
    socket.on('close', () => resolve(answer));
    socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n${headers.map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
  });
}

async function http1(host: string, path = '/', headers: Headers = []): Promise<string[] | null> {
  const answer = await raw(host, path, headers);
  return arrived(answer.slice(answer.indexOf('\r\n\r\n') + 4).trim());
}

function http2(host: string, path = '/', headers: Headers = []): Promise<string[] | null> {
  return new Promise((resolve, reject) => {
    const session = connectHttp2(`http://127.0.0.1:${PORT_H2}`);
    session.on('error', reject);
    const grouped: Record<string, string[]> = {};
    for (const [name, value] of headers) (grouped[name.toLowerCase()] ??= []).push(value);
    const stream = session.request({ ':path': path, ':authority': host, ...grouped });
    let body = '';
    stream.on('data', (chunk) => (body += chunk));
    stream.on('end', () => (session.close(), resolve(arrived(body.trim()))));
    stream.on('error', reject);
    stream.end();
  });
}

/** Nur die Kopfzeilen, um die es geht, in jeder Schreibweise. */
const identity = (lines: string[] | null) =>
  lines?.filter((line) => /^(remote.(user|email|name|groups)|x.wer|x.gruppen):/i.test(line)) ?? null;

const now = () => Math.floor(Date.now() / 1000);
function cookie(id: string, account = 'ada', until = now() + 600): [string, string] {
  const subject = `${account}.${account.repeat(4).slice(0, 10).replace(/[^a-f]/g, 'a')}`;
  const seal = createHmac('sha256', Buffer.from(KEY, 'base64')).update(sealedText(subject, until, id)).digest('hex');
  return ['Cookie', `${ACCESS_COOKIE}=${subject}|${until}|${seal}`];
}

const FORGED: Headers = [
  ['Remote-User', 'chef@example.org'], ['remote-user', 'chef@example.org'], ['REMOTE_USER', 'chef@example.org'], ['Remote_User', 'chef@example.org'],
  ['remote.user', 'chef@example.org'], ['Remote-User', 'zweiter@example.org'], ['Remote-Email', 'chef@example.org'], ['remote_email', 'chef@example.org'],
  ['Remote-Name', 'Chef'], ['Remote_Name', 'Chef'], ['Remote-Groups', 'admins'], ['remote_groups', 'admins'], ['REMOTE~GROUPS', 'admins'],
];
const FORGED_OWN: Headers = [['X-Wer', 'chef@example.org'], ['x_wer', 'chef@example.org'], ['X_Gruppen', 'admins'], ['X-GRUPPEN', 'admins']];

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const remove = () => spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });

/** Ein Kommando an den Stats-Socket, wie `askStatsSocket` es schickt. */
const ask = (command: string) =>
  spawnSync('docker', ['exec', '-i', NAME, 'socat', '-t', '5', 'STDIO', 'UNIX-CONNECT:/tmp/admin.sock'], { input: `${command}\n`, encoding: 'utf8' }).stdout;

async function verify(version: string) {
  console.log(`HAProxy ${version}`);
  const dir = mkdtempSync(join(tmpdir(), 'strix-headers-'));
  const everyone = ['0.0.0.0/1', '128.0.0.0/1', '::/1', '8000::/1'];
  const generations = new Map(['ada', 'ben', 'eva', 'neu'].map((id) => [id, id.repeat(4).slice(0, 10).replace(/[^a-f]/g, 'a')]));

  let text = addService(BASE, service('app', {
    openPaths: ['/offen/*'],
    routes: [{ name: 'ws', paths: ['/ws', '/offen/ws'], servers: [{ name: '', target: '127.0.0.1:9001' }], check: false, backendTls: 'off' }],
  }));
  text = addService(text, service('eigene', { openPaths: ['/offen'], userHeaders: { user: 'X-Wer', email: null, name: null, groups: 'X-Gruppen' } }));
  text = addService(text, service('netz', { bypassIps: everyone }));
  text = addService(text, service('portal', { portal: { users: ['ada'], groups: [] } }));
  text = addService(text, service('zwei', { domains: ['zwei.test', 'frei.test'], lockedDomains: ['zwei.test'] }));
  text = addService(text, service('ohne', { userHeaders: null }));
  text = addService(text, service('wild', { domains: ['*.wild.test'], lockedDomains: ['*.wild.test'], userHeaders: null }));
  // Früher mit Benutzern, heute offen und heute mit einer Sperre auf Adressen.
  const changes: [string, Partial<CreateServiceInput>][] = [['offen', { lockedDomains: [], userLock: null }], ['adressen', { userLock: null, allowedIps: everyone }]];
  for (const [id, next] of changes) {
    text = addService(text, service(id));
    text = replaceService(text, id, { ...toCreateInput(parseHaproxyConfig(text).find((entry) => entry.id === id)!), ...next });
  }
  text = syncAccess(text, { port: 7080, generations, groups: new Map([['technik', ['eva']]]), returnTo: null });

  try {
    for (const folder of ['strix-lock', 'strix-identity', 'strix-portal']) mkdirSync(join(dir, folder));
    for (const page of lockPages()) writeFileSync(join(dir, 'strix-lock', page.file), page.html);
    const local = (path: string) => join(dir, path.replace('/etc/haproxy/', ''));
    writeFileSync(local(USER_MAP_FILE), renderUserMap(forwardedPeople(text, PEOPLE)));
    writeFileSync(local(portalMapFile('portal')), renderPortalMap(new Map(everyone.map((network) => [network, now() + 3600]))));
    writeFileSync(join(dir, 'haproxy.cfg'), text);
    remove();
    docker('run', '-d', '--name', NAME, '--user', 'root', '-p', `127.0.0.1:${PORT}:8080`, '-p', `127.0.0.1:${PORT_H2}:8081`,
      '-v', `${dir.replaceAll('\\', '/')}:/etc/haproxy:ro`, `haproxy:${version}`, 'haproxy', '-f', '/etc/haproxy/haproxy.cfg');
    for (let i = 0; ; i++) {
      if ((await http1('frei.test').catch(() => null)) !== null) break;
      if (i > 20) throw new Error(`HAProxy startet nicht: ${spawnSync('docker', ['logs', NAME], { encoding: 'utf8' }).stderr}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const ada = [
      'remote-user: ada@example.org', 'remote-email: ada@example.org', 'remote-name: Ada Müller | "Änne" 50% + 1, $HOME #x\\n €',
      'remote-groups: Buchhaltung Einkauf,Technik,Ärzte',
    ];
    const same = (got: string[] | null, wanted: string[]) => JSON.stringify([...(got ?? ['nichts'])].sort()) === JSON.stringify([...wanted].sort());
    for (const [proto, send] of [['HTTP/1.1', http1], ['HTTP/2', http2]] as const) {
      const expectHeaders = async (name: string, host: string, path: string, headers: Headers, wanted: string[]) => {
        const got = await send(host, path, headers);
        check(`${proto}: ${name}`, got !== null && same(identity(got), wanted), JSON.stringify(got && identity(got)));
      };
      await expectHeaders('angemeldet kommt der Benutzer an, samt Umlauten und Sonderzeichen', 'app.test', '/', [cookie('app')], ada);
      await expectHeaders('mitgeschickte Kopfzeilen fallen dabei weg', 'app.test', '/', [cookie('app'), ...FORGED], ada);
      await expectHeaders('auch an einer Pfad-Regel', 'app.test', '/ws/x', [...FORGED, cookie('app')], ada);
      await expectHeaders('ein Zeilenumbruch im Namen beginnt keine Kopfzeile', 'app.test', '/', [cookie('app', 'ben')],
        ['remote-user: ben@example.org', 'remote-email: ben@example.org', 'remote-name: Ben Remote-User: chef@example.org']);
      await expectHeaders('ein Mitglied einer Benutzergruppe', 'app.test', '/', [cookie('app', 'eva')],
        ['remote-user: eva@example.org', 'remote-email: eva@example.org', 'remote-name: Eva', 'remote-groups: Technik']);
      await expectHeaders('ein Konto, das noch nicht in der Liste steht, kommt ohne Benutzer an', 'app.test', '/', [cookie('app', 'neu'), ...FORGED], []);
      await expectHeaders('eigene Namen, und die üblichen fallen trotzdem weg', 'eigene.test', '/', [cookie('eigene'), ...FORGED, ...FORGED_OWN],
        ['x-wer: ada@example.org', 'x-gruppen: Buchhaltung Einkauf,Technik,Ärzte']);
      for (const [name, host, path] of [
        ['ein offener Pfad', 'app.test', '/offen/x'], ['ein offener Pfad an einer Pfad-Regel', 'app.test', '/offen/ws'], ['ein genauer offener Pfad', 'eigene.test', '/offen'],
        ['eine ausgenommene Adresse', 'netz.test', '/'], ['eine am Portal angemeldete Adresse', 'portal.test', '/'], ['eine offene Domain daneben', 'frei.test', '/'],
        ['ein inzwischen offenes Ziel', 'offen.test', '/'], ['ein Ziel, das inzwischen Adressen prüft', 'adressen.test', '/'],
      ]) {
        await expectHeaders(`${name}: kein Benutzer, auch kein mitgeschickter`, host, path, [...FORGED, ...FORGED_OWN.slice(host === 'eigene.test' ? 0 : 4)], []);
      }
      const old: [string, string] = cookie('app', 'ada', now() - 5);
      await expectHeaders('ein abgelaufener Cookie an einem offenen Pfad', 'app.test', '/offen/x', [old, ...FORGED], []);
      await expectHeaders('der Cookie einer anderen Website an einem offenen Pfad', 'app.test', '/offen/x', [cookie('netz')], []);
      await expectHeaders('ein gefälschter Cookie an einem offenen Pfad', 'app.test', '/offen/x', [['Cookie', `${ACCESS_COOKIE}=ada.adaadaadaa|${now() + 600}|${'0'.repeat(64)}`]], []);
      const untouched = await send('ohne.test', '/', [cookie('ohne'), ['Remote-User', 'x']]);
      check(`${proto}: ohne den Zusatz geht die Anfrage unverändert durch`, untouched?.includes('remote-user: x') === true, JSON.stringify(untouched));
    }

    const upgrade = await http1('app.test', '/offen/x', [['Upgrade', 'h2c'], ['HTTP2-Settings', 'AAMAAABkAAQCAAAAAAIAAAAA'], ['Connection', 'Upgrade, HTTP2-Settings']]);
    check('kein Umschalten auf HTTP/2 im Klartext, an dem vorbei Kopfzeilen durchkämen', upgrade !== null && !upgrade.some((line) => /^upgrade:/i.test(line)), JSON.stringify(upgrade));
    const missing = await raw('app.test', '/', FORGED);
    check('ohne Cookie zur Anmeldung', missing.startsWith('HTTP/1.1 302'), missing.slice(0, 40));

    // Ein neuer Name ohne Neuladen, mit so vielen Konten, dass sie nicht in ein Kommando passen.
    const crowd = new Map<string, Person>([...PEOPLE, ['ada', { name: 'Ada Neu', email: 'neu@example.org', groups: [] }]]);
    for (let i = 0; i < 400; i++) crowd.set(`konto${i}`, { name: `Jürgen Größe ${i}`, email: `konto${i}@example.org`, groups: ['Ärzte', 'Technik'] });
    const content = renderUserMap(crowd);
    const next = Number(/version created: (\d+)/.exec(ask(`prepare map ${USER_MAP_FILE}`))?.[1]);
    const answers = userMapUpdate(next, content).map((command) => ask(command).trim());
    check('HAProxy nimmt die neue Liste an', answers.every((answer) => answer === ''), answers.join(' | '));
    const loaded = ask(`show map ${USER_MAP_FILE}`).split('\n').filter((line) => line.startsWith('0x')).map((line) => `${line.slice(line.indexOf(' ') + 1)}\n`).sort().join('');
    check('und führt danach genau diese', loaded === content, `${loaded.length} statt ${content.length}`);
    check('der neue Name gilt sofort', same(identity(await http1('app.test', '/', [cookie('app')])), ['remote-user: neu@example.org', 'remote-email: neu@example.org', 'remote-name: Ada Neu']));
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
