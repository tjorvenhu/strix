/**
 * Was zu Zertifikaten auf der Platte liegt: Konten, Schlüssel, Zertifikate und wann sie
 * erneuert werden.
 *
 * ── Das Format ist das von acme.sh ──
 *
 * Bis 0.8 stellte acme.sh aus, und sein Ordner ist geblieben, wie er war: je Zertifikat ein
 * Ordner mit Schlüssel, Kette und einer Datei mit `Le_…`-Zeilen, je Zertifizierungsstelle ein
 * Konto, dazu die DNS-Zugangsdaten in `account.conf`. Strix liest und schreibt dasselbe. Eine
 * bestehende Installation braucht deshalb keinen Umzug, wer auf eine ältere Fassung
 * zurückgeht, findet alles vor, und Sicherung und Abgleich tragen dieselben Dateien wie vorher.
 * Das Programm selbst ruft niemand mehr auf.
 *
 * Unter `/root/.acme.sh` liegt es, weil ein Compose-File auf dem Server steht und nicht im
 * Abbild: dort ist das Volume eingehängt.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createPrivateKey, generateKeyPairSync, X509Certificate, type KeyObject } from 'node:crypto';

export const ACME_HOME = process.env.STRIX_ACME_HOME || '/root/.acme.sh';
const ACCOUNT_CONF = () => path.join(/*turbopackIgnore: true*/ ACME_HOME, 'account.conf');

/* ── Zeilen der Form NAME='wert' ── */

const B64 = /^__ACME_BASE64__START_(.*)__ACME_BASE64__END_$/;

export function parseConf(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.replace(/\r$/, ''));
    if (!match) continue;
    const quoted = /^'(.*)'$/.exec(match[2]) ?? /^"(.*)"$/.exec(match[2]);
    const value = (quoted ? quoted[1] : match[2]).replaceAll("'\\''", "'");
    const wrapped = B64.exec(value);
    values.set(match[1], wrapped ? Buffer.from(wrapped[1], 'base64').toString('utf8') : value);
  }
  return values;
}

/** Zeilen setzen und den Rest stehen lassen. `null` entfernt. */
export function patchConf(text: string, patch: Record<string, string | null>): string {
  const lines = text.split('\n').filter((line) => {
    const name = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];
    return !(name && name in patch);
  });
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) continue;
    if (/[\r\n]/.test(value)) throw new Error(`${name}: ein Zeilenumbruch passt nicht in die Datei.`);
    lines.push(`${name}='${value.replaceAll("'", "'\\''")}'`);
  }
  return `${lines.join('\n')}\n`;
}

function read(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    // ENOTDIR: neben den Ordnern liegen auch Dateien mit einem Punkt im Namen.
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return '';
    throw err;
  }
}

/** Nur für root lesbar, und nie halb geschrieben. */
export function writePrivate(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const staged = `${file}.strix-new`;
  fs.writeFileSync(staged, content, { mode: 0o600 });
  fs.renameSync(staged, file);
}

/* ── Die Zugangsdaten der DNS-Anbieter ── */

export function readAccountConf(): Map<string, string> {
  return parseConf(read(ACCOUNT_CONF()));
}

export function ensureHome(): void {
  fs.mkdirSync(ACME_HOME, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(ACCOUNT_CONF())) writePrivate(ACCOUNT_CONF(), '');
}

export function homeReady(): boolean {
  try {
    fs.accessSync(ACME_HOME, fs.constants.W_OK);
    return fs.existsSync(ACCOUNT_CONF());
  } catch {
    return false;
  }
}

/* ── Konten ── */

/** Namen statt Adressen, wie sie in `STRIX_ACME_SERVER` und bei älteren Zertifikaten stehen. */
const SERVERS: Record<string, string> = {
  letsencrypt: 'https://acme-v02.api.letsencrypt.org/directory',
  letsencrypt_test: 'https://acme-staging-v02.api.letsencrypt.org/directory',
  zerossl: 'https://acme.zerossl.com/v2/DV90',
  google: 'https://dv.acme-v02.api.pki.goog/directory',
  sslcom: 'https://acme.ssl.com/sslcom-dv-ecc',
};

export function directoryUrl(server: string): string {
  return SERVERS[server] ?? server;
}

/** Der Ordner eines Kontos: Rechnername ohne Port, dann der Pfad. */
export function accountDir(directory: string): string {
  const { hostname, pathname } = new URL(directory);
  const parts = pathname.split('/').filter((part) => part !== '' && part !== '.' && part !== '..');
  return path.join(/*turbopackIgnore: true*/ ACME_HOME, 'ca', hostname, ...parts);
}

export interface AcmeAccount {
  key: KeyObject;
  url: string | null;
  email: string | null;
  save(patch: { url?: string | null; email?: string | null }): void;
}

/** Das Konto bei einem Server. Gibt es noch keines, entsteht sein Schlüssel. */
export function openAccount(directory: string): AcmeAccount {
  const dir = accountDir(directory);
  const keyFile = path.join(/*turbopackIgnore: true*/ dir, 'account.key');
  const confFile = path.join(/*turbopackIgnore: true*/ dir, 'ca.conf');
  let pem = read(keyFile);
  if (!pem.trim()) {
    pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    writePrivate(keyFile, pem);
  }
  const conf = parseConf(read(confFile));
  return {
    key: createPrivateKey(pem),
    url: conf.get('ACCOUNT_URL') || null,
    email: conf.get('CA_EMAIL') || null,
    save(patch) {
      writePrivate(
        confFile,
        patchConf(read(confFile), {
          ...(patch.url === undefined ? {} : { ACCOUNT_URL: patch.url }),
          ...(patch.email === undefined ? {} : { CA_EMAIL: patch.email }),
        })
      );
    },
  };
}

/** Eine Adresse, unter der irgendein Konto angemeldet ist. Für die Übersicht. */
export function anyAccountEmail(): string | null {
  const root = path.join(/*turbopackIgnore: true*/ ACME_HOME, 'ca');
  const search = (dir: string, depth: number): string | null => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      const full = path.join(/*turbopackIgnore: true*/ dir, entry.name);
      const found = entry.isDirectory()
        ? depth > 0
          ? search(full, depth - 1)
          : null
        : entry.name === 'ca.conf'
          ? parseConf(read(full)).get('CA_EMAIL') || null
          : null;
      if (found) return found;
    }
    return null;
  };
  return search(root, 6);
}

/* ── Zertifikate ── */

export interface StoredCertificate {
  mainDomain: string;
  domains: string[];
  /** `ec-384`, `ec-256`, `2048` … `null`: steht nicht da. */
  keyLength: string | null;
  /** `null`: der Antrag ist nie durchgegangen. */
  createdAt: string | null;
  renewAt: string | null;
  /** Der Server, als Name oder Adresse. */
  server: string;
  /** `null`: HTTP-01, sonst der DNS-Anbieter (`dns_cf` …). */
  hook: string | null;
  /** Feste Wartezeit nach dem DNS-Eintrag in Sekunden. */
  wait: number | null;
  dir: string;
}

/** Nur Namen, die Strix selbst vergibt: sie werden zu Pfaden. */
const CERT_NAME = /^(\*\.)?[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;

function assertName(mainDomain: string): void {
  if (!CERT_NAME.test(mainDomain) || mainDomain.includes('..')) throw new Error(`Kein Name für ein Zertifikat: ${mainDomain}`);
}

const confFile = (dir: string, mainDomain: string) => path.join(/*turbopackIgnore: true*/ dir, `${mainDomain}.conf`);

export function listCertificates(): StoredCertificate[] {
  let names: string[];
  try {
    names = fs.readdirSync(/*turbopackIgnore: true*/ ACME_HOME);
  } catch {
    return [];
  }
  const found: StoredCertificate[] = [];
  for (const name of names.sort()) {
    const mainDomain = name.replace(/_ecc$/, '');
    if (!CERT_NAME.test(mainDomain) || !mainDomain.includes('.')) continue;
    const dir = path.join(/*turbopackIgnore: true*/ ACME_HOME, name);
    const conf = parseConf(read(confFile(dir, mainDomain)));
    if (!conf.get('Le_Domain')) continue;
    const others = (conf.get('Le_Alt') ?? '').split(',').map((domain) => domain.trim()).filter((domain) => domain && domain !== 'no');
    const domains = [mainDomain];
    for (const domain of others) if (!domains.some((known) => known.toLowerCase() === domain.toLowerCase())) domains.push(domain);
    const root = (conf.get('Le_Webroot') ?? '').split(',')[0];
    const wait = Number(conf.get('Le_DNSSleep'));
    found.push({
      mainDomain,
      domains,
      // Ohne Vermerk sagt es der Ordner: acme.sh schrieb die Länge bei der Vorgabe (RSA 2048) leer.
      keyLength: conf.get('Le_Keylength') || (name.endsWith('_ecc') ? 'ec-256' : '2048'),
      createdAt: conf.get('Le_CertCreateTimeStr') || null,
      renewAt: conf.get('Le_NextRenewTimeStr') || null,
      server: conf.get('Le_API') || 'letsencrypt',
      hook: root.startsWith('dns_') ? root : null,
      wait: Number.isInteger(wait) && wait > 0 ? wait : null,
      dir,
    });
  }
  return found;
}

/**
 * Je Hauptdomain das zuletzt ausgestellte. Von acme.sh können zwei da sein, RSA und ECC, und
 * HAProxy lädt unter einem Namen nur eine Datei.
 */
export function newestCertificates(): Map<string, StoredCertificate> {
  const newest = new Map<string, StoredCertificate>();
  for (const cert of listCertificates()) {
    const name = cert.mainDomain.toLowerCase();
    const known = newest.get(name);
    if (!known || (Date.parse(cert.createdAt ?? '') || 0) >= (Date.parse(known.createdAt ?? '') || 0)) newest.set(name, cert);
  }
  return newest;
}

/** Was zu einem Antrag gehört und bei der Erneuerung wieder gebraucht wird. */
export interface CertificateRequest {
  mainDomain: string;
  domains: readonly string[];
  keyLength: string;
  server: string;
  hook: string | null;
  wait: number | null;
}

export interface NewCertificate extends CertificateRequest {
  key: KeyObject;
  /** Die Kette als PEM, das eigene Zertifikat zuerst. */
  chain: string;
}

/** Wann erneuert wird: nach zwei Dritteln der Laufzeit. Bei 90 Tagen also nach 60, bei sechs nach vier. */
export function renewalTime(certificate: Pick<X509Certificate, 'validFrom' | 'validTo'>): Date {
  const from = Date.parse(certificate.validFrom);
  const to = Date.parse(certificate.validTo);
  return new Date(from + ((to - from) * 2) / 3);
}

/** Auf die Sekunde, wie acme.sh es schrieb. */
const stamp = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');
const epoch = (date: Date) => String(Math.floor(date.getTime() / 1000));

export function certificateDir(mainDomain: string, keyLength: string | null): string {
  assertName(mainDomain);
  const ecc = keyLength === null || keyLength.toLowerCase().startsWith('ec');
  return path.join(/*turbopackIgnore: true*/ ACME_HOME, `${mainDomain}${ecc ? '_ecc' : ''}`);
}

function requestLines(input: CertificateRequest): Record<string, string | null> {
  return {
    Le_Domain: input.mainDomain,
    Le_Alt: input.domains.slice(1).join(',') || 'no',
    Le_Webroot: input.hook ?? 'no',
    Le_HTTPPort: input.hook ? null : '8888',
    Le_DNSSleep: input.wait === null ? null : String(input.wait),
    Le_API: directoryUrl(input.server),
    Le_Keylength: input.keyLength,
  };
}

/**
 * Den Antrag festhalten, bevor er gestellt wird: scheitert er, steht er ohne Zertifikat in der
 * Liste und lässt sich dort noch einmal stellen. Ein Zertifikat, das es schon gibt, bleibt.
 */
export function rememberRequest(input: CertificateRequest): void {
  const conf = confFile(certificateDir(input.mainDomain, input.keyLength), input.mainDomain);
  const text = read(conf);
  if (parseConf(text).get('Le_CertCreateTimeStr')) return;
  writePrivate(conf, patchConf(text, requestLines(input)));
}

export function saveCertificate(input: NewCertificate): void {
  const dir = certificateDir(input.mainDomain, input.keyLength);
  const blocks = input.chain.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length === 0) throw new Error('Die Antwort enthält kein Zertifikat.');
  const leaf = new X509Certificate(blocks[0]!);
  if (!leaf.checkPrivateKey(input.key)) throw new Error('Das Zertifikat passt nicht zum Schlüssel.');
  const file = (name: string) => path.join(/*turbopackIgnore: true*/ dir, name);
  // Die Zeilen zuletzt: erst mit ihnen gilt der Eintrag als ausgestellt.
  writePrivate(file(`${input.mainDomain}.key`), input.key.export({ type: 'pkcs8', format: 'pem' }) as string);
  writePrivate(file(`${input.mainDomain}.cer`), `${blocks[0]}\n`);
  writePrivate(file('ca.cer'), `${blocks.slice(1).join('\n')}\n`);
  writePrivate(file('fullchain.cer'), `${blocks.join('\n')}\n`);
  const now = new Date();
  const renew = renewalTime(leaf);
  const conf = confFile(dir, input.mainDomain);
  writePrivate(
    conf,
    patchConf(read(conf), {
      ...requestLines(input),
      Le_CertCreateTime: epoch(now),
      Le_CertCreateTimeStr: stamp(now),
      Le_NextRenewTime: epoch(renew),
      Le_NextRenewTimeStr: stamp(renew),
    })
  );
}

/** Schlüssel und Kette in einer Datei, wie HAProxy sie lädt. */
export function certificateBundle(cert: Pick<StoredCertificate, 'mainDomain' | 'dir'>): string {
  const chain = read(path.join(/*turbopackIgnore: true*/ cert.dir, 'fullchain.cer'));
  const key = read(path.join(/*turbopackIgnore: true*/ cert.dir, `${cert.mainDomain}.key`));
  if (!chain.trim() || !key.trim()) throw new Error(`Zu ${cert.mainDomain} fehlen Zertifikat oder Schlüssel.`);
  return `${chain.trim()}\n${key.trim()}\n`;
}

const leafOf = (cert: Pick<StoredCertificate, 'mainDomain' | 'dir'>) =>
  new X509Certificate(read(path.join(/*turbopackIgnore: true*/ cert.dir, `${cert.mainDomain}.cer`)));

/** Ob es Zeit ist. Ohne lesbares Zertifikat entscheidet der Vermerk. */
export function renewalDue(cert: StoredCertificate, now = Date.now()): boolean {
  if (cert.createdAt === null) return false;
  try {
    return now >= renewalTime(leafOf(cert)).getTime();
  } catch {
    const planned = Date.parse(cert.renewAt ?? '');
    return Number.isNaN(planned) || now >= planned;
  }
}

/** Nicht lesbar heißt unbekannt, nicht abgelaufen. */
export function certificateExpired(cert: Pick<StoredCertificate, 'mainDomain' | 'dir'>, now = Date.now()): boolean {
  try {
    return Date.parse(leafOf(cert).validTo) <= now;
  } catch {
    return false;
  }
}

/** Wie lange ein Zertifikat insgesamt gilt. `null`: nicht lesbar. */
export function certificateLifetime(cert: Pick<StoredCertificate, 'mainDomain' | 'dir'>): number | null {
  try {
    const leaf = leafOf(cert);
    return Date.parse(leaf.validTo) - Date.parse(leaf.validFrom);
  } catch {
    return null;
  }
}

/** Zertifikat, Schlüssel und Erneuerung vergessen. */
export function forgetCertificate(mainDomain: string, keyLength: string | null): void {
  fs.rmSync(certificateDir(mainDomain, keyLength), { recursive: true, force: true });
}
