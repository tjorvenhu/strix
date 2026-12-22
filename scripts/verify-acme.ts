/**
 * Zertifikate ausstellen, gegen eine echte ACME-Stelle und einen echten Nameserver: Pebble,
 * die Teststelle von Let's Encrypt, und BIND.
 *
 *   pnpm acme:verify
 *
 * Braucht Docker. `tests/acme/` rechnet Antrag, Unterschriften und Dateien nach. Ob eine
 * Stelle sie annimmt, sagt nur die Stelle: HTTP-01, DNS-01 mit Wildcard, abgelehnte
 * Einmalzahlen, ein vergessenes Konto, External Account Binding.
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
const CLIENT_IMAGE = 'node:24-bookworm-slim';
const PREFIX = 'strix-verify-acme';
const NETWORK = `${PREFIX}-net`;
const NAMES = { bind: `${PREFIX}-bind`, pebble: `${PREFIX}-pebble`, client: `${PREFIX}-client` };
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

function phase(name: string) {
  const run = spawnSync('docker', ['exec', '-e', 'NODE_EXTRA_CA_CERTS=/minica.pem', '-e', 'STRIX_ACME_HOME=/acme', NAMES.client, 'node', '/client.cjs', name, KEY_SECRET], {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  let seen = 0;
  for (const line of run.stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    const { name: label, ok, detail } = JSON.parse(line) as { name: string; ok: boolean; detail: string };
    check(label, ok, detail);
    seen++;
  }
  if (seen === 0) check(`Durchlauf ${name}`, false, `${run.stdout}${run.stderr}`.slice(-600));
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
  const dir = mkdtempSync(join(tmpdir(), 'strix-acme-'));
  cleanup();
  try {
    // esbuild kommt mit tsx, eine eigene Abhängigkeit braucht es nicht.
    const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
      buildSync: (options: object) => void;
    };
    esbuild.buildSync({
      entryPoints: [join(__dirname, 'verify', 'acme-client.ts')], outfile: join(dir, 'client.cjs'),
      bundle: true, platform: 'node', format: 'cjs', target: 'node24', logLevel: 'error', external: ['postgres'],
    });

    docker('network', 'create', NETWORK);
    docker('run', '-d', '--name', NAMES.client, '--network', NETWORK, CLIENT_IMAGE, 'sleep', '600');
    const ipOf = (name: string) => docker('inspect', '-f', `{{(index .NetworkSettings.Networks "${NETWORK}").IPAddress}}`, name);
    const client = ipOf(NAMES.client);

    mkdirSync(join(dir, 'zones'));
    writeFileSync(join(dir, 'named.conf'), `options { directory "/var/cache/bind"; recursion no; listen-on { any; }; listen-on-v6 { none; }; allow-query { any; }; };
key "strix-key" { algorithm hmac-sha256; secret "${KEY_SECRET}"; };
zone "example.test" { type primary; file "/var/lib/bind/example.test.zone"; allow-update { key "strix-key"; }; };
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
    startPebble(config, dir, bind, 'pebble.json');
    docker('cp', `${NAMES.pebble}:/test/certs/pebble.minica.pem`, join(dir, 'minica.pem'));
    docker('cp', join(dir, 'minica.pem'), `${NAMES.client}:/minica.pem`);
    docker('cp', join(dir, 'client.cjs'), `${NAMES.client}:/client.cjs`);
    await settle(2_000);

    console.log('Ausstellen (Pebble, BIND)');
    phase('first');

    console.log('Nach einem Neustart der Stelle');
    startPebble(config, dir, bind, 'pebble.json');
    await settle(2_000);
    phase('second');

    console.log('External Account Binding');
    startPebble({
      pebble: { ...config.pebble, externalAccountBindingRequired: true, externalAccountMACKeys: { 'kid-1': 'zWNDZM6eQGHWpSRTPal5eIUYFTu7EajVIoguysqZ9wG44nMEtx3MUAsUDkMTQ12W' } },
    }, dir, bind, 'eab.json');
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
