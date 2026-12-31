/**
 * Die Anmeldung über einen fremden Anbieter gegen einen echten prüfen: Keycloak in Docker, mit einem
 * Zertifikat einer eigenen Stelle, wie es im eigenen Netz üblich ist.
 *
 *   pnpm oidc:verify
 *
 * Braucht Docker. Was Strix mit der Antwort macht (Zettel, Konten, Benutzergruppen), rechnet
 * `tests/auth/oidc-flow.test.ts` gegen einen nachgestellten Anbieter nach. Ob ein echter die Anfrage
 * versteht, wie seine Adressen, Schlüssel und Token wirklich aussehen und woran er ein falsches Secret
 * erkennt, zeigt nur er selbst.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { identityFrom } from '../lib/auth/oidc/rules';
import { authorizationUrl, checkClient, checkEndpoints, ProviderError, redeem, type Secrets } from '../lib/auth/oidc/protocol';
import { outbound } from '../lib/outbound';

const IMAGE = 'quay.io/keycloak/keycloak:26.4';
const NAME = 'strix-verify-oidc';
const PORT = 18444;
const BASE = `https://localhost:${PORT}`;
const ISSUER = `${BASE}/realms/strix`;
const RETURN = 'https://strix.example.org/.strix/rueckkehr';
const PASSWORD = 'Geheim-12345';
const CLIENT = { issuer: ISSUER, clientId: 'strix', clientSecret: 'ein Secret+mit/Zeichen%&' };

const REALM = {
  realm: 'strix',
  enabled: true,
  sslRequired: 'all',
  groups: [{ name: 'technik' }, { name: 'büro' }],
  clients: [
    {
      clientId: CLIENT.clientId,
      secret: CLIENT.clientSecret,
      protocol: 'openid-connect',
      publicClient: false,
      standardFlowEnabled: true,
      redirectUris: [RETURN],
      attributes: { 'pkce.code.challenge.method': 'S256' },
      protocolMappers: [
        {
          name: 'groups',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-group-membership-mapper',
          config: { 'claim.name': 'groups', 'full.path': 'false', 'id.token.claim': 'true', 'userinfo.token.claim': 'true' },
        },
      ],
    },
  ],
  users: [
    { username: 'ada', enabled: true, email: 'ada@example.org', emailVerified: true, firstName: 'Ada', lastName: 'Muster', groups: ['technik', 'büro'], credentials: [{ type: 'password', value: PASSWORD }] },
    { username: 'ben', enabled: true, email: 'ben@example.org', emailVerified: false, firstName: 'Ben', lastName: 'Muster', credentials: [{ type: 'password', value: PASSWORD }] },
  ],
};

let failed = 0;
function check(name: string, ok: boolean, detail: unknown = '') {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FEHL'} ${name}${ok || !detail ? '' : `: ${String(detail)}`}`);
}

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const remove = () => spawnSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });

/** Eine eigene Zertifizierungsstelle und ein Zertifikat von ihr, erzeugt in einem Container. */
function certificates(dir: string) {
  docker('run', '--rm', '-v', `${dir}:/out`, '--entrypoint', 'sh', 'alpine/openssl', '-c',
    'cd /out && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Strix Testing CA" -keyout ca.key -out ca.pem && ' +
      'openssl req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout tls.key -out tls.csr && ' +
      'printf "subjectAltName=DNS:localhost" > san && openssl x509 -req -in tls.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -extfile san -out tls.crt && chmod 644 *');
}

/** Ein Browser, soweit Keycloak ihn braucht: Cookies, die Seite, das Formular. */
class Browser {
  private cookies = new Map<string, string>();

  private async load(url: string, form?: Record<string, string>) {
    const res = await fetch(url, {
      method: form ? 'POST' : 'GET',
      redirect: 'manual',
      headers: { cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
      body: form && new URLSearchParams(form),
    });
    for (const line of res.headers.getSetCookie()) {
      const [name, ...value] = line.split(';')[0].split('=');
      this.cookies.set(name, value.join('='));
    }
    return res;
  }

  /** Anmelden, bis der Anbieter zurückschickt. `null`: er zeigt weiter seine Seite. */
  async signIn(url: string, username: string, password = PASSWORD): Promise<{ back: URL; asked: boolean } | null> {
    const page = await this.load(url);
    const straight = page.headers.get('location');
    if (straight) return { back: new URL(straight), asked: false };
    const action = /action="([^"]+)"/.exec(await page.text())?.[1].replaceAll('&amp;', '&');
    if (!action) return null;
    const location = (await this.load(action, { username, password })).headers.get('location');
    return location ? { back: new URL(location), asked: true } : null;
  }
}

const secrets = (): Secrets => ({ state: randomBytes(12).toString('hex'), nonce: randomBytes(16).toString('hex'), verifier: randomBytes(48).toString('base64url') });
const reason = (promise: Promise<unknown>) => promise.then(() => 'durch', (err: unknown) => (err instanceof ProviderError ? err.message : `Fehler: ${String(err)}`));

async function verify() {
  await checkEndpoints(ISSUER);
  check('der Anbieter antwortet, sein Zertifikat ist von der eigenen Stelle', true);
  check('mit einer falschen Adresse sagt Strix, was nicht stimmt', (await reason(checkEndpoints(`${BASE}/realms/fehlt`))).includes('404'));
  check('Client-ID und Secret stimmen, auch mit Sonderzeichen', (await checkClient(CLIENT, RETURN)) === 'ok');
  check('ein falsches Secret fällt auf', (await checkClient({ ...CLIENT, clientSecret: 'falsch' }, RETURN)) === 'wrong');
  check('ein unbekannter Client auch', (await checkClient({ ...CLIENT, clientId: 'fehlt' }, RETURN)) === 'wrong');

  const all = () => true;
  const ada = new Browser();
  const first = secrets();
  const signed = (await ada.signIn(await authorizationUrl(CLIENT, first, RETURN), 'ada'))!;
  check('zurück geht es an die eine Adresse, mit Code und state', signed.back.toString().startsWith(`${RETURN}?`) && signed.back.searchParams.get('state') === first.state, signed.back);
  check('und mit dem Namen des Anbieters', signed.back.searchParams.get('iss') === ISSUER, signed.back.searchParams.get('iss'));
  const code = signed.back.searchParams.get('code')!;
  const claims = await redeem(CLIENT, code, first, RETURN, all);
  const identity = identityFrom(claims, 'groups');
  check('Name, Adresse und Gruppen kommen an',
    identity.name === 'Ada Muster' && identity.email === 'ada@example.org' && identity.emailVerified && identity.groups?.toSorted().join() === 'büro,technik', JSON.stringify(identity));
  check('derselbe Code geht kein zweites Mal', (await reason(redeem(CLIENT, code, first, RETURN, all))).includes('invalid_grant'));

  const again = async () => {
    const own = secrets();
    return { own, back: (await ada.signIn(await authorizationUrl(CLIENT, own, RETURN), 'ada'))! };
  };
  const second = await again();
  check('wer beim Anbieter angemeldet ist, wird nicht noch einmal gefragt', !second.back.asked);
  check('ohne den PKCE-Schlüssel ist der Code nichts wert',
    (await reason(redeem(CLIENT, second.back.back.searchParams.get('code')!, { ...second.own, verifier: secrets().verifier }, RETURN, all))).includes('invalid_grant'));
  const third = await again();
  check('mit einer fremden Nonce ist das Token nichts wert',
    (await reason(redeem(CLIENT, third.back.back.searchParams.get('code')!, { ...third.own, nonce: 'andere' }, RETURN, all))).includes('nicht gültig'));
  const fresh = secrets();
  check('auf Wunsch fragt der Anbieter doch', (await ada.signIn(await authorizationUrl(CLIENT, fresh, RETURN, { fresh: true }), 'ada'))?.asked === true);

  const own = secrets();
  const ben = (await new Browser().signIn(await authorizationUrl(CLIENT, own, RETURN), 'ben'))!;
  const unverified = identityFrom(await redeem(CLIENT, ben.back.searchParams.get('code')!, own, RETURN, () => false), 'groups');
  check('eine unbestätigte Adresse ist als solche zu erkennen, ohne Gruppe ist die Liste leer', !unverified.emailVerified && unverified.groups?.length === 0, JSON.stringify(unverified));
  check('ein falsches Passwort führt nicht zurück', (await new Browser().signIn(await authorizationUrl(CLIENT, secrets(), RETURN), 'ada', 'falsch')) === null);
}

async function main() {
  const dir = process.env.STRIX_VERIFY_OIDC_DIR ?? mkdtempSync(join(tmpdir(), 'strix-oidc-')).replaceAll('\\', '/');
  // Welchen Stellen Node traut, liest es beim Start: mit der eigenen Stelle noch einmal von vorn.
  if (!process.env.STRIX_VERIFY_OIDC_DIR) {
    try {
      certificates(dir);
      writeFileSync(join(dir, 'realm.json'), JSON.stringify(REALM));
      const run = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
        stdio: 'inherit',
        env: { ...process.env, STRIX_VERIFY_OIDC_DIR: dir, NODE_EXTRA_CA_CERTS: join(dir, 'ca.pem') },
      });
      process.exitCode = run.status ?? 1;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    return;
  }

  if (!readFileSync(join(dir, 'ca.pem'), 'utf8')) throw new Error('Die Zertifizierungsstelle fehlt.');
  console.log(IMAGE);
  try {
    remove();
    docker('run', '-d', '--name', NAME, '-p', `127.0.0.1:${PORT}:8443`, '-v', `${dir}:/certs:ro`, '-v', `${dir}/realm.json:/opt/keycloak/data/import/realm.json:ro`, IMAGE,
      'start-dev', '--import-realm', '--https-certificate-file=/certs/tls.crt', '--https-certificate-key-file=/certs/tls.key', `--hostname=${BASE}`);
    for (let i = 0; ; i++) {
      const ready = await outbound(`${ISSUER}/.well-known/openid-configuration`, { method: 'GET', trust: [], timeoutMs: 3000 }).catch(() => null);
      if (ready?.status === 200) break;
      if (i > 120) throw new Error(`Keycloak startet nicht: ${spawnSync('docker', ['logs', '--tail', '30', NAME], { encoding: 'utf8' }).stdout}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await verify();
  } finally {
    remove();
  }
  console.log(failed === 0 ? '\nAlles in Ordnung.' : `\n${failed} Prüfungen gescheitert.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
