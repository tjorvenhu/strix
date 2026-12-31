/**
 * Zertifikate beantragen, erneuern und vergessen. Ohne fremdes Programm: das Protokoll steht
 * in `client.ts`, die Beweise in `http-challenge.ts` und `dns-challenge.ts`, die Dateien in
 * `store.ts`. Wohin ein Zertifikat danach geht und wann HAProxy neu lädt, entscheidet
 * `lib/haproxy/provision.ts`, die tägliche Erneuerung steht in `renew.ts`.
 */

import fs from 'node:fs';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { DEFAULT_ACME_SERVER, type EabInput } from '../acme-server';
import { delegationRoute } from '../dns/delegation';
import { DELEGATION_HOOK } from '../dns/delegation-rules';
import { DNS_PROVIDERS, INFOBLOX_CA_FILE, TRUST_SYNC } from '../haproxy/dns-credentials';
import { msg, msgid, type Message } from '../i18n/translate';
import { buildCommand } from '../shell';
import { localExec } from '../ssh';
import { AcmeClient, AcmeError, type Solver } from './client';
import { createCsr } from './csr';
import { dnsAccess, dnsSolver, type DnsAccess } from './dns-challenge';
import { httpSolver } from './http-challenge';
import { sleep } from './nameserver-wait';
import { httpsTransport, type AcmeTransport } from './http';
import { anyAccountEmail, directoryUrl, ensureHome, homeReady, openAccount, readAccountConf, rememberRequest, saveCertificate } from './store';

export { certificateExpired, forgetCertificate, listCertificates, newestCertificates } from './store';

/**
 * Die Vorgabe für die Zertifizierungsstelle, wenn kein eigener ACME-Server eingestellt ist:
 * ein Name oder eine Adresse aus `STRIX_ACME_SERVER`, sonst Let's Encrypt. `letsencrypt_test`
 * ist der Weg, Strix auszuprobieren, ohne das Kontingent anzufassen.
 *
 * Für einen Antrag gilt nicht diese Funktion, sondern `challengeFor` in `lib/settings.ts`:
 * dort steht die Einstellung vor der Umgebung.
 */
function acmeServer(): string {
  return process.env.STRIX_ACME_SERVER?.trim() || DEFAULT_ACME_SERVER;
}

export interface AcmeStatus {
  ready: boolean;
  /** Die Adresse, unter der ein Konto angemeldet ist. */
  accountEmail: string | null;
}

/** Nur, ob beantragt werden kann. Für jede Runde an HAProxy: die Adresse des Kontos sucht einen ganzen Ordner ab. */
export function acmeReady(): boolean {
  return homeReady();
}

export function acmeStatus(): AcmeStatus {
  return { ready: homeReady(), accountEmail: anyAccountEmail() };
}

const text = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Angemeldet beim Server, mit dem gemerkten Konto oder einem neuen. */
async function connect(
  server: string,
  email: string | null,
  options: { eab?: EabInput | null; fresh?: boolean; transport?: AcmeTransport; log?: (line: string) => void } = {}
): Promise<AcmeClient> {
  const directory = directoryUrl(server);
  const account = openAccount(directory);
  const client = new AcmeClient(directory, account.key, options.transport ?? httpsTransport, options.log);
  const known = options.fresh ? null : account.url;
  const url = await client.login({ email: email ?? account.email, eab: options.eab, url: known });
  const isNew = url !== account.url;
  // Nur ein neues Konto bringt die Adresse mit. Gemerkt wird sie erst, wenn der Server sie hat:
  // sonst gälte sie hier als gemeldet, und niemand versuchte es noch einmal.
  let accepted = isNew ? email : null;
  if (!isNew && email && email !== account.email) {
    accepted = await client.updateContact(email).then(
      () => email,
      (err: unknown) => {
        console.warn('[zertifikate] E-Mail-Adresse beim ACME-Server nicht geändert:', text(err));
        return null;
      }
    );
  }
  if (isNew || accepted) account.save({ url, ...(accepted ? { email: accepted } : {}) });
  return client;
}

/**
 * Beim Start und wenn sich die Adresse ändert: der Ordner steht, das Konto bei Let's Encrypt
 * ist angemeldet, und den eigenen Zertifizierungsstellen wird vertraut. Ohne Netz ist das
 * Konto kein Fehler: der erste Antrag meldet es an. `server`: der eingestellte, siehe
 * `effectiveAcmeServer`.
 */
export async function ensureAcme(email: string | null, server = acmeServer()): Promise<{ ok: boolean; detail: string }> {
  try {
    ensureHome();
  } catch (err) {
    return { ok: false, detail: text(err) };
  }
  if (email && !process.env.STRIX_ACME_OFFLINE) {
    await connect(server, email).catch((err: unknown) => {
      console.warn('[zertifikate] Konto noch nicht angemeldet:', text(err));
    });
  }
  // Eine eigene Zertifizierungsstelle liegt im Volume, vertraut wird ihr im Container: ein
  // neuer Container kennt sie erst hiernach.
  const trust = await localExec(`${buildCommand(['sh', '-c', TRUST_SYNC])} 2>&1`, 60_000);
  if (trust.code !== 0) {
    return { ok: false, detail: `Die eigenen Zertifizierungsstellen ließen sich nicht hinterlegen: ${trust.stdout.trim().slice(-300)}` };
  }
  return { ok: true, detail: msgid('Zertifikate können beantragt werden.') };
}

/**
 * Ein Konto bei einem eigenen ACME-Server anmelden, wahlweise mit External Account Binding.
 * Beim Speichern und nicht beim ersten Ziel: eine falsche Adresse oder ein abgelehnter
 * Schlüssel soll dort auffallen. Der HMAC-Schlüssel wird nirgends abgelegt.
 */
export async function registerAcmeAccount(
  server: string,
  email: string | null,
  eab: EabInput | null
): Promise<{ ok: true } | { ok: false; message: Message }> {
  try {
    ensureHome();
    await connect(server, email, { eab, fresh: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, message: msg('Der ACME-Server hat das Konto nicht angenommen: {detail}', { detail: text(err).slice(0, 500) }) };
  }
}

/* ── DNS-Zugänge ── */

function readCredentialFile(path: string): string | null {
  try {
    return fs.readFileSync(path === 'infoblox-ca' ? INFOBLOX_CA_FILE : path, 'utf8');
  } catch {
    return null;
  }
}

function accessFor(hook: string): DnsAccess | null {
  return dnsAccess(hook, readAccountConf(), readCredentialFile);
}

/** Welche DNS-Anbieter mit vollständigen Zugangsdaten hinterlegt sind. */
export function configuredHooks(): string[] {
  const conf = readAccountConf();
  return DNS_PROVIDERS.map((provider) => provider.hook)
    .filter((hook) => dnsAccess(hook, conf, readCredentialFile) !== null)
    .sort();
}

/* ── Ausstellen ── */

export interface IssueRequest {
  domains: readonly string[];
  server: string;
  hook: string | null;
  wait: number | null;
  /** `ec-384` oder die Länge eines RSA-Schlüssels. Beim Erneuern bleibt die Art. */
  keyLength?: string;
}

function newKey(keyLength: string): { publicKey: KeyObject; privateKey: KeyObject } {
  return /^\d+$/.test(keyLength)
    ? generateKeyPairSync('rsa', { modulusLength: Math.max(2048, Number(keyLength)) })
    : generateKeyPairSync('ec', { namedCurve: 'P-384' });
}

// Ein Antrag nach dem anderen, über alle Bündel von Next hinweg: zwei für dieselbe Domain
// nähmen sich gegenseitig den TXT-Eintrag weg.
const g = globalThis as typeof globalThis & { __strixAcmeQueue?: Promise<unknown> };

/** Wirft mit dem Grund. `transport` und `solver` setzen nur die Tests. */
export function issueCertificate(
  request: IssueRequest,
  log: (line: string) => void,
  overrides: { transport?: AcmeTransport; solver?: Solver } = {}
): Promise<void> {
  const run = async () => {
    const domains = request.domains.map((domain) => domain.toLowerCase());
    const keyLength = /^\d+$/.test(request.keyLength ?? '') ? request.keyLength! : 'ec-384';
    ensureHome();
    rememberRequest({ ...request, domains, mainDomain: domains[0], keyLength });
    const { hook, wait } = request;
    const http = hook || overrides.solver ? null : httpSolver(log);
    const solver =
      overrides.solver ??
      http ??
      dnsSolver({ access: accessFor(hook!), wait, log, delegation: (domain) => delegationRoute(domain, log), missing: missingAccess(hook!) });
    const { privateKey, publicKey } = newKey(keyLength);
    const csr = createCsr(domains, privateKey, publicKey);
    const attempt = async (fresh: boolean) =>
      (await connect(request.server, null, { fresh, log, transport: overrides.transport })).issue(domains, csr, solver);
    const chain = await attempt(false).catch(async (err: unknown) => {
      // Der Eintrag ist eben erst entstanden, und die Stelle fragte einen Ort, an dem er noch fehlt.
      if (err instanceof AcmeError && err.type === 'urn:ietf:params:acme:error:dns' && http?.fresh()) {
        log('Die Zertifizierungsstelle sieht den DNS-Eintrag noch nicht. Zweiter Versuch in 60 Sekunden');
        await sleep(60_000);
        return attempt(false);
      }
      // Das gemerkte Konto gibt es dort nicht mehr. Ein neues meldet sich mit demselben Schlüssel an.
      if (err instanceof AcmeError && err.type === 'urn:ietf:params:acme:error:accountDoesNotExist') return attempt(true);
      throw err;
    });
    saveCertificate({ ...request, domains, mainDomain: domains[0], keyLength, key: privateKey, chain });
  };
  const next = (g.__strixAcmeQueue ?? Promise.resolve()).then(run, run);
  g.__strixAcmeQueue = next.catch(() => undefined);
  return next;
}

function missingAccess(hook: string): string {
  if (hook === DELEGATION_HOOK) return 'Dafür ist kein CNAME-Weg eingerichtet. Er entsteht unter Zertifikate, Ausstellung.';
  const provider = DNS_PROVIDERS.find((entry) => entry.hook === hook);
  return provider
    ? `Für ${provider.label} sind keine vollständigen Zugangsdaten hinterlegt.`
    : `Der DNS-Anbieter ${hook.replace(/^dns_/, '')} wird nicht mehr unterstützt. Möglich sind ${DNS_PROVIDERS.map((entry) => entry.label).join(', ')}.`;
}
