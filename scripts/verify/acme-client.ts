/**
 * Läuft im Container von `scripts/verify-acme.ts`: dieselben Funktionen, mit denen Strix
 * Zertifikate ausstellt, gegen Pebble, BIND und acme-dns. Gibt je Prüfung eine Zeile JSON aus.
 */

import { X509Certificate, createPrivateKey } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configuredHooks, issueCertificate, listCertificates, registerAcmeAccount, forgetCertificate } from '../../lib/acme';
import { packAccess } from '../../lib/dns/access';
import { connectZone } from '../../lib/dns/connect';
import { createDelegation, listDelegations } from '../../lib/dns/delegation-actions';
import { ensureDatabase } from '../../lib/setup-db';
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
  const unknown = await failure(issueCertificate({ domains: ['a.example.test'], server: SERVER, hook: 'dns_gandi', wait: null }, log));
  report('ein unbekannter DNS-Anbieter wird beim Namen genannt', /gandi wird nicht mehr unterstützt/.test(unknown), unknown);

  forgetCertificate('rsa.example.test', '2048');
  report('ein vergessenes Zertifikat ist weg', certOf('rsa.example.test') === null);
  bridge.close();
}

const ACTOR = { userId: 'verify', userEmail: 'verify' };
const issueNames = (name: string) => leafOf(name).subjectAltName;

/** Ein CNAME in eine Zone, die Strix ändern darf, und die Anmeldung bei acme-dns. */
async function delegate() {
  await ensureDatabase();
  await connectZone({
    provider: 'rfc2136',
    domain: 'example.test',
    token: packAccess({ server: 'bind', port: 53, keyName: 'strix-key', algorithm: 'hmac-sha256', secret: keySecret }),
  });
  const zone = await createDelegation({ domain: 'fremd.test', zone: 'example.test' }, ACTOR, 'de');
  report('der CNAME in die angebundene Zone wird gefunden', zone.state === 'ok', zone.message);

  const lines: string[] = [];
  const issue = (domains: string[], hook = 'dns_delegation') =>
    failure(issueCertificate({ domains, server: SERVER, hook, wait: 2 }, (line) => lines.push(line)));
  const first = await issue(['*.fremd.test', 'fremd.test']);
  report('darüber entsteht ein Zertifikat für Domain und Wildcard', first === '' && issueNames('*.fremd.test') === 'DNS:*.fremd.test, DNS:fremd.test', first);
  report('die TXT-Einträge standen am Ziel des CNAMEs', lines.some((line) => line.endsWith('unter _acme-challenge.fremd.test.example.test')), lines.join(' | '));

  const { domains, server, hook, wait } = certOf('*.fremd.test')!;
  const again = await failure(issueCertificate({ domains, server, hook, wait }, () => undefined));
  report('die Erneuerung nimmt denselben Weg', again === '' && hook === 'dns_delegation', `${hook} ${again}`);

  const mixed = await issue(['fremd.test', 'rsa.example.test'], 'dns_nsupdate');
  report('in einem Zertifikat gehen CNAME und eigener Zugang nebeneinander', mixed === '', mixed);

  const none = await issue(['leer.test']);
  report('ohne CNAME-Weg nennt der Antrag die Domain', /^leer\.test: Dafür ist kein CNAME-Weg/.test(none), none);

  const acmeDns = await createDelegation({ domain: 'andere.test', server: 'http://acme-dns' }, ACTOR, 'de');
  report('acme-dns vergibt ein Ziel', acmeDns.record.value.endsWith('.auth.dienst.test'), acmeDns.record.value);
  report('und die Prüfung sagt, dass der Eintrag noch fehlt', acmeDns.state === 'missing', `${acmeDns.state}: ${acmeDns.message}`);
  const early = await issue(['andere.test']);
  report('vorher scheitert der Antrag mit demselben Satz', early === acmeDns.message, early);
  console.log(JSON.stringify({ target: acmeDns.record.value }));
}

/** Der CNAME zu acme-dns steht jetzt. */
async function delegated() {
  const view = (await listDelegations('de')).find((entry) => entry.domain === 'andere.test')!;
  report('der CNAME zu acme-dns wird gefunden', view.state === 'ok', `${view.state}: ${view.message}`);
  for (const step of ['stellt Domain und Wildcard zugleich aus', 'erneuert sie']) {
    const result = await failure(issueCertificate({ domains: ['andere.test', '*.andere.test'], server: SERVER, hook: 'dns_delegation', wait: null }, () => undefined));
    report(`über acme-dns ${step}`, result === '' && issueNames('andere.test') === 'DNS:andere.test, DNS:*.andere.test', result);
  }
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

const phases: Record<string, () => Promise<unknown>> = { first, delegate, delegated, second, binding };
writeFileSync('/tmp/phase', phase);
phases[phase]().then(() => process.exit(0), (err: unknown) => {
  report(`Durchlauf ${phase}`, false, err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
