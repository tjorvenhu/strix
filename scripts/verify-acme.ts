/**
 * Zertifikate ausstellen, gegen eine echte ACME-Stelle und echte Nameserver: Pebble, die
 * Teststelle von Let's Encrypt, BIND und acme-dns.
 *
 *   pnpm acme:verify
 *
 * Braucht Docker. `tests/acme/` rechnet Antrag, Unterschriften und Dateien nach. Ob eine
 * Stelle sie annimmt, sagt nur die Stelle: HTTP-01, DNS-01 mit Wildcard, abgelehnte
 * Einmalzahlen, ein vergessenes Konto, External Account Binding, und eine Domain, deren Prüfung
 * ein CNAME in eine andere Zone oder zu acme-dns umleitet.
 *
 * Strix läuft dabei in einem Container neben Pebble: die Stelle ruft die Domains auf, und ein
 * Rechner hinter Docker Desktop ist von dort nicht zu erreichen. Gebündelt wird nur
 * `scripts/verify/acme-client.ts` mit dem, was es aus `lib/` nimmt.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BIND_IMAGE = 'internetsystemsconsortium/bind9:9.20';
const PEBBLE_IMAGE = 'ghcr.io/letsencrypt/pebble:latest';
const ACME_DNS_IMAGE = 'joohoi/acme-dns:latest';
const DATABASE_IMAGE = 'postgres:17-alpine';
const CLIENT_IMAGE = 'node:24-bookworm-slim';
const PREFIX = 'strix-verify-acme';
const NETWORK = `${PREFIX}-net`;
const NAMES = { bind: `${PREFIX}-bind`, pebble: `${PREFIX}-pebble`, client: `${PREFIX}-client`, acmeDns: `${PREFIX}-acme-dns`, database: `${PREFIX}-database` };
const KEY_SECRET = 'c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LTEyMzQ=';

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const quiet = (...args: string[]) => void spawnSync('docker', args, { stdio: 'ignore' });

let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
}

function cleanup() {
  for (const name of Object.values(NAMES)) quiet('rm', '-f', name);
  quiet('network', 'rm', NETWORK);
}

/** Zurück kommt, wohin ein CNAME zeigen muss, falls der Durchlauf das erfahren hat. */
function phase(name: string): string {
  const environment = {
    NODE_EXTRA_CA_CERTS: '/minica.pem',
    STRIX_ACME_HOME: '/acme',
    DATABASE_URL: 'postgres://postgres@database/postgres',
    ENCRYPTION_KEY: 'ab'.repeat(32),
  };
  const variables = Object.entries(environment).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  const run = spawnSync('docker', ['exec', ...variables, NAMES.client, 'node', '/client.cjs', name, KEY_SECRET], {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  let seen = 0;
  let found = '';
  for (const line of run.stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    const { name: label, ok, detail, target } = JSON.parse(line) as { name: string; ok: boolean; detail: string; target?: string };
    if (target) found = target;
    else check(label, ok, detail);
    seen++;
  }
  if (seen === 0) check(`Durchlauf ${name}`, false, `${run.stdout}${run.stderr}`.slice(-600));
  return found;
}

function startPebble(config: object, dir: string, bindIp: string, file: string) {
  quiet('rm', '-f', NAMES.pebble);
  writeFileSync(join(dir, file), JSON.stringify(config));
  docker('create', '--name', NAMES.pebble, '--network', NETWORK, '--network-alias', 'pebble', '-e', 'PEBBLE_VA_NOSLEEP=1', '-e', 'PEBBLE_WFE_NONCEREJECT=30', '-e', 'PEBBLE_AUTHZREUSE=0',
    PEBBLE_IMAGE, '-config', '/strix.json', '-dnsserver', `${bindIp}:53`);
  docker('cp', join(dir, file), `${NAMES.pebble}:/strix.json`);
  docker('start', NAMES.pebble);
}

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  let serial = 0;
  const dir = mkdtempSync(join(tmpdir(), 'strix-acme-'));
  cleanup();
  try {
    // esbuild kommt mit tsx, eine eigene Abhängigkeit braucht es nicht.
    const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
      buildSync: (options: object) => void;
    };
    esbuild.buildSync({
      entryPoints: [join(__dirname, 'verify', 'acme-client.ts')], outfile: join(dir, 'client.cjs'),
      bundle: true, platform: 'node', format: 'cjs', target: 'node24', logLevel: 'error',
    });

    docker('network', 'create', NETWORK);
    docker('run', '-d', '--name', NAMES.client, '--network', NETWORK, CLIENT_IMAGE, 'sleep', '600');
    const ipOf = (name: string) => docker('inspect', '-f', `{{(index .NetworkSettings.Networks "${NETWORK}").IPAddress}}`, name);
    const client = ipOf(NAMES.client);

    mkdirSync(join(dir, 'zones'));
    // Rekursion, weil Pebble und Strix hier auch nach dem fragen, was acme-dns führt.
    writeFileSync(join(dir, 'named.conf'), `options { directory "/var/cache/bind"; recursion yes; allow-recursion { any; }; dnssec-validation no; listen-on { any; }; listen-on-v6 { none; }; allow-query { any; }; };
key "strix-key" { algorithm hmac-sha256; secret "${KEY_SECRET}"; };
zone "example.test" { type primary; file "/var/lib/bind/example.test.zone"; allow-update { key "strix-key"; }; };
zone "fremd.test" { type primary; file "/var/lib/bind/fremd.test.zone"; };
zone "andere.test" { type primary; file "/var/lib/bind/andere.test.zone"; };
zone "dienst.test" { type primary; file "/var/lib/bind/dienst.test.zone"; };
`);
    writeFileSync(join(dir, 'zones', 'example.test.zone'), `$TTL 5
@ IN SOA ns1.example.test. hostmaster.example.test. ( 1 3600 600 86400 5 )
@ IN NS ns1.example.test.
@ IN A ${client}
ns1 IN A ${client}
web IN A ${client}
www IN A ${client}
rsa IN A ${client}
niemand IN A 127.0.0.2
`);
    // Zwei Domains bei einem Anbieter, zu dem Strix keinen Zugang hat, und die Zone, in der acme-dns steht.
    const plainZone = (name: string, lines: string) =>
      writeFileSync(join(dir, 'zones', `${name}.zone`), `$TTL 5\n@ IN SOA ns1.example.test. hostmaster.example.test. ( ${++serial} 3600 600 86400 5 )\n@ IN NS ns1.example.test.\n${lines}\n`);
    plainZone('fremd.test', '_acme-challenge IN CNAME _acme-challenge.fremd.test.example.test.');
    plainZone('andere.test', '');
    docker('create', '--name', NAMES.acmeDns, '--network', NETWORK, ACME_DNS_IMAGE);
    writeFileSync(join(dir, 'config.cfg'), `[general]
listen = "0.0.0.0:53"
protocol = "both"
domain = "auth.dienst.test"
nsname = "auth.dienst.test"
nsadmin = "admin.dienst.test"
records = [ "auth.dienst.test. NS auth.dienst.test." ]
[database]
engine = "sqlite"
connection = "/var/lib/acme-dns/acme-dns.db"
[api]
ip = "0.0.0.0"
port = "80"
tls = "none"
[logconfig]
loglevel = "error"
logtype = "stdout"
logformat = "text"
`);
    docker('cp', join(dir, 'config.cfg'), `${NAMES.acmeDns}:/etc/acme-dns/config.cfg`);
    docker('start', NAMES.acmeDns);
    plainZone('dienst.test', `auth IN NS auth\nauth IN A ${ipOf(NAMES.acmeDns)}`);
    docker('run', '-d', '--name', NAMES.database, '--network', NETWORK, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', DATABASE_IMAGE);
    docker('create', '--name', NAMES.bind, '--network', NETWORK, '--network-alias', 'bind', BIND_IMAGE);
    docker('cp', join(dir, 'named.conf'), `${NAMES.bind}:/etc/bind/named.conf`);
    docker('cp', `${join(dir, 'zones')}/.`, `${NAMES.bind}:/var/lib/bind/`);
    docker('start', NAMES.bind);
    docker('exec', '-u', 'root', NAMES.bind, 'sh', '-c', 'chown -R bind:bind /var/lib/bind');
    const bind = ipOf(NAMES.bind);

    const config = {
      pebble: {
        listenAddress: '0.0.0.0:14000', managementListenAddress: '0.0.0.0:15000',
        certificate: 'test/certs/localhost/cert.pem', privateKey: 'test/certs/localhost/key.pem',
        httpPort: 5002, tlsPort: 5001, ocspResponderURL: '', externalAccountBindingRequired: false,
      },
    };
    // Strix fragt hier BIND, wie ein Server seinen Resolver. Die Namen der Container kennt BIND nicht.
    const meet = () => {
      const hosts = { pebble: NAMES.pebble, bind: NAMES.bind, database: NAMES.database, 'acme-dns': NAMES.acmeDns };
      const lines = Object.entries(hosts).map(([alias, container]) => `${ipOf(container)} ${alias}`).join('\\n');
      docker('exec', NAMES.client, 'sh', '-c', `printf 'nameserver ${bind}\\n' > /etc/resolv.conf; printf '127.0.0.1 localhost\\n${lines}\\n' > /etc/hosts`);
    };
    startPebble(config, dir, bind, 'pebble.json');
    meet();
    docker('cp', `${NAMES.pebble}:/test/certs/pebble.minica.pem`, join(dir, 'minica.pem'));
    docker('cp', join(dir, 'minica.pem'), `${NAMES.client}:/minica.pem`);
    docker('cp', join(dir, 'client.cjs'), `${NAMES.client}:/client.cjs`);
    await settle(2_000);

    console.log('Ausstellen (Pebble, BIND)');
    phase('first');

    console.log('Über einen CNAME (angebundene Zone, acme-dns)');
    const target = phase('delegate');
    if (target) {
      plainZone('andere.test', `_acme-challenge IN CNAME ${target}.`);
      docker('cp', join(dir, 'zones', 'andere.test.zone'), `${NAMES.bind}:/var/lib/bind/andere.test.zone`);
      docker('exec', '-u', 'root', NAMES.bind, 'sh', '-c', 'chown bind:bind /var/lib/bind/andere.test.zone');
      docker('exec', NAMES.bind, 'sh', '-c', 'kill -HUP 1');
      await settle(2_000);
      phase('delegated');
    }

    console.log('Nach einem Neustart der Stelle');
    startPebble(config, dir, bind, 'pebble.json');
    meet();
    await settle(2_000);
    phase('second');

    console.log('External Account Binding');
    startPebble({
      pebble: { ...config.pebble, externalAccountBindingRequired: true, externalAccountMACKeys: { 'kid-1': 'zWNDZM6eQGHWpSRTPal5eIUYFTu7EajVIoguysqZ9wG44nMEtx3MUAsUDkMTQ12W' } },
    }, dir, bind, 'eab.json');
    meet();
    await settle(2_000);
    phase('binding');
  } finally {
    cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed === 0 ? '\nAlles in Ordnung.' : `\n${failed} Prüfungen gescheitert.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
