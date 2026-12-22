/**
 * Läuft im Container von `scripts/verify-acme.ts`: dieselben Funktionen, mit denen Strix
 * Zertifikate ausstellt, gegen Pebble und BIND. Gibt je Prüfung eine Zeile JSON aus.
 */

import { X509Certificate, createPrivateKey } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configuredHooks, issueCertificate, listCertificates, registerAcmeAccount, forgetCertificate } from '../../lib/acme';
import { accountDir, certificateBundle, ensureHome, parseConf, patchConf, renewalDue, writePrivate, ACME_HOME } from '../../lib/acme/store';

const SERVER = 'https://pebble:14000/dir';
const [, , phase, keySecret] = process.argv;

const report = (name: string, ok: boolean, detail = '') => console.log(JSON.stringify({ name, ok, detail }));
const failure = async (work: Promise<unknown>) => work.then(() => '', (err: unknown) => (err instanceof Error ? err.message : String(err)));

function certOf(main: string) {
  return listCertificates().find((cert) => cert.mainDomain === main) ?? null;
}

function leafOf(main: string): X509Certificate {
  return new X509Certificate(readFileSync(join(certOf(main)!.dir, `${main}.cer`)));
}

async function first() {
  ensureHome();
  // HAProxy leitet Port 80 an 127.0.0.1:8888 weiter. Hier tut es diese Brücke.
  const bridge = createServer((socket) => {
    const upstream = connect(8888, '127.0.0.1');
    socket.pipe(upstream).pipe(socket);
    for (const end of [socket, upstream]) end.on('error', () => (socket.destroy(), upstream.destroy()));
  }).listen(5002, '0.0.0.0');

  const lines: string[] = [];
  const log = (line: string) => lines.push(line);

  const http = await failure(issueCertificate({ domains: ['web.example.test', 'www.example.test'], server: SERVER, hook: null, wait: null }, log));
  report('HTTP-01 stellt zwei Domains aus', http === '', http);
  if (http) return bridge.close();
  const leaf = leafOf('web.example.test');
  report('beide stehen im Zertifikat', leaf.subjectAltName === 'DNS:web.example.test, DNS:www.example.test', leaf.subjectAltName);
  const cert = certOf('web.example.test')!;
  const bundle = certificateBundle(cert);
  report('Schlüssel und Zertifikat passen zusammen', leaf.checkPrivateKey(createPrivateKey(bundle.slice(bundle.indexOf('-----BEGIN PRIVATE')))));
  report('die Kette hat mehr als ein Zertifikat', (bundle.match(/BEGIN CERTIFICATE/g) ?? []).length >= 2);
  report('es ist noch nicht fällig', !renewalDue(cert) && renewalDue(cert, Date.parse(leaf.validTo)));

  const conf = parseConf(readFileSync(join(accountDir(SERVER), 'ca.conf'), 'utf8'));
  report('das Konto ist gemerkt', Boolean(conf.get('ACCOUNT_URL')), [...conf.keys()].join());

  const rsa = await failure(issueCertificate({ domains: ['rsa.example.test'], server: SERVER, hook: null, wait: null, keyLength: '2048' }, log));
  report('ein RSA-Schlüssel bleibt beim Erneuern RSA', rsa === '' && leafOf('rsa.example.test').publicKey.asymmetricKeyType === 'rsa', rsa);

  const closed = await failure(issueCertificate({ domains: ['niemand.example.test'], server: SERVER, hook: null, wait: null }, log));
  report('eine Domain, die woanders hinzeigt, scheitert mit dem Grund', /niemand\.example\.test: urn:ietf:params:acme:error:/.test(closed), closed);

  report('der gescheiterte Antrag bleibt in der Liste, ohne Zertifikat', certOf('niemand.example.test')?.createdAt === null);

  writePrivate(join(ACME_HOME, 'strix-nsupdate.key'), `key "strix-key" {\n\talgorithm hmac-sha256;\n\tsecret "${keySecret}";\n};\n`);
  const account = join(ACME_HOME, 'account.conf');
  writePrivate(account, patchConf(readFileSync(account, 'utf8'), { SAVED_NSUPDATE_SERVER: 'bind', SAVED_NSUPDATE_SERVER_PORT: '53', SAVED_NSUPDATE_KEY: join(ACME_HOME, 'strix-nsupdate.key') }));
  report('der Nameserver gilt als hinterlegt', configuredHooks().join() === 'dns_nsupdate', configuredHooks().join());
  const dns = await failure(issueCertificate({ domains: ['*.example.test', 'example.test'], server: SERVER, hook: 'dns_nsupdate', wait: 2 }, log));
  report('DNS-01 stellt Wildcard und Domain zugleich aus', dns === '' && leafOf('*.example.test').subjectAltName === 'DNS:*.example.test, DNS:example.test', dns);
  report('Server, Anbieter und Wartezeit sind gemerkt', JSON.stringify([certOf('*.example.test')?.server, certOf('*.example.test')?.hook, certOf('*.example.test')?.wait]) === JSON.stringify([SERVER, 'dns_nsupdate', 2]));
  const unknown = await failure(issueCertificate({ domains: ['a.example.test'], server: SERVER, hook: 'dns_ovh', wait: null }, log));
  report('ein unbekannter DNS-Anbieter wird beim Namen genannt', /ovh wird nicht mehr unterstützt/.test(unknown), unknown);

  forgetCertificate('rsa.example.test', '2048');
  report('ein vergessenes Zertifikat ist weg', certOf('rsa.example.test') === null);
  bridge.close();
}

/** Pebble wurde neu gestartet und kennt das Konto nicht mehr. */
async function second() {
  const again = await failure(issueCertificate({ domains: ['*.example.test', 'example.test'], server: SERVER, hook: 'dns_nsupdate', wait: 2 }, () => undefined));
  report('ein vergessenes Konto wird neu angemeldet', again === '', again);
}

async function binding() {
  ensureHome();
  const without = await registerAcmeAccount(SERVER, 'ops@example.test', null);
  report('ohne External Account Binding lehnt der Server ab', !without.ok);
  const wrong = await registerAcmeAccount(SERVER, 'ops@example.test', { keyId: 'kid-1', hmacKey: Buffer.from('falsch-falsch-falsch-falsch-falsch').toString('base64url') });
  report('mit falschem Schlüssel auch', !wrong.ok);
  const right = await registerAcmeAccount(SERVER, 'ops@example.test', { keyId: 'kid-1', hmacKey: 'zWNDZM6eQGHWpSRTPal5eIUYFTu7EajVIoguysqZ9wG44nMEtx3MUAsUDkMTQ12W' });
  report('mit dem richtigen nimmt er das Konto an', right.ok, JSON.stringify(right));
}

const phases: Record<string, () => Promise<unknown>> = { first, second, binding };
writeFileSync('/tmp/phase', phase);
phases[phase]().then(() => process.exit(0), (err: unknown) => {
  report(`Durchlauf ${phase}`, false, err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
