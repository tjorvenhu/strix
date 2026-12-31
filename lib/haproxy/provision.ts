/**
 * Der Vorgang um `lib/haproxy/config.ts` herum: Zertifikat, Prüfen, Reload,
 * Rollback — als Kommandos gegen das HAProxy im selben Stack.
 *
 * ── Die Reihenfolge ist der Inhalt ──
 *
 * Ein Reverse-Proxy-Eintrag besteht aus mehr als der Konfigurationszeile: ohne
 * Zertifikat scheitert `haproxy -c`, ohne Prüfung vor dem Einsetzen steht eine
 * kaputte Datei auf der Maschine, und ohne Reload gilt weiter die alte. Deshalb
 * in dieser Reihenfolge:
 *
 *   1. lesen und rechnen (die neue Datei entsteht hier im Prozess, nicht dort)
 *   2. Zertifikat ausstellen und nach `/etc/haproxy/certs` ausrollen
 *   3. die neue Datei **neben** die alte legen und mit `haproxy -c` prüfen
 *   4. erst dann Backup ziehen und einsetzen
 *   5. reloaden, und bei einem Fehlschlag das Backup zurückspielen
 *
 * Schritt 3 vor Schritt 4 ist der Kern: wer erst schreibt und danach prüft, hat
 * ein Zeitfenster mit einer ungültigen Konfiguration und einen Rollback-Pfad,
 * der selbst scheitern kann. Geprüft wird hier, solange die gültige Datei noch
 * unangetastet ist.
 *
 * ── Zwei Schreiber auf dieselbe Datei ──
 *
 * Strix liest die Konfiguration, rechnet, schreibt sie zurück. Wer in
 * dieser Zeitspanne von Hand editiert, verlöre seine Änderung. Dagegen zwei
 * Riegel: ein Lock im Prozess (Strix läuft als genau eine Instanz)
 * gegen Strix selbst, und ein Prüfsummenvergleich unmittelbar vor dem
 * Einsetzen gegen alle anderen. Der zweite ist der wichtigere — er kann einen
 * Mensch mit einem `vim` nicht verhindern, aber er weigert sich, ihn zu
 * überschreiben.
 */

import { createHash, randomBytes } from 'node:crypto';
import { sshExec, type SSHExecResult } from '../ssh';
import { containerState, haproxyContainerName } from '../docker';
import { getSSHConfig, localServer } from '../helpers';
import { buildCommand, withStdin, batchCommands, splitSections, shellEscape } from '../shell';
import { ApiError } from '../api';
import { germanText, msg, msgid, type Message } from '../i18n/translate';
import {
  HAPROXY_CFG,
  HAPROXY_CERT_DIR,
  addService,
  removeService,
  replaceService,
  certificateChanged,
  parseHaproxyConfig,
  parseHaproxyVersion,
  parseGlobalSettings,
  applyGlobalSettings,
  addScope,
  removeScope,
  parseStatsSocket,
  parseStatsCsv,
  type CreateServiceInput,
  type HaproxyService,
  type BackendServerState,
  isValidDomain,
  isWildcardDomain,
  usesLockPages,
  supportsPasswordLock,
  supportsSystemCa,
  usesSystemCa,
  usedBackendCas,
  backendCaFile,
  BACKEND_CA_DIR,
  LOCK_PAGE_DIR,
  INHERIT_LOCK,
  HaproxyConfigError,
  assignServiceId,
  type GlobalSettings,
  type GlobalSettingsInput,
  syncShield,
  type ShieldContext,
  readGlobalSettingsPatch,
  validateGlobalSettings,
} from './config';
import { FORMER_ADMIN_ACL, settleAdminIps } from './config';
import { countriesOf, GEO_BLOCK_DIR, geoBlockCountries, geoBlockFile, type CountryRule } from './countries';
import { countryLockout } from './protection-guard';
import { forwardedPeople, INHERIT_USERS, syncAccess, usesAccess } from './user-lock';
import { renderUserMap, USER_HEADERS_DIR, USER_MAP_FILE, usesUserHeaders } from './user-headers';
import { accessContext } from '../auth/site-access';
import { ensurePortalFiles } from '../portal/sync';
import { guessShield, parseShield, patternFile, SHIELD_DIR, SHIELD_FILES, shieldListFiles, shieldOutdated, usesShieldFiles } from './shield';
import { ensureBlocklists, fetchBlocklist } from './blocklist-fetch';
import { renderBotPage } from './bot-page';
import { getSettings } from '../settings';
import { lockPages, lockPageDigestCommand, lockPageWriteCommand } from './lock-page';
import { geoipTable } from '../geoip/store';
import { geoBlockFileContent, knownCountries } from '../geoip/networks';
import {
  parseErrorFiles,
  isManageableErrorFile,
  planErrorPages,
  writableErrorPages,
  renderErrorFile,
  parseFirstLines,
  parseDigests,
  errorPageFirstLinesCommand,
  errorPageDigestCommand,
  errorPageWriteCommand,
  errorPageRestoreCommand,
  followableErrorPages,
  errorPageStatuses,
  type ErrorPageEntry,
} from './error-pages';
import { rememberWrittenPages, writtenPageDigests } from './page-files';
import { applyBaseConfigDrifts, detectIpv6, diffBaseConfig, type BaseConfigDiff } from './base-config-diff';
import type { BaseConfigOptions } from './base-config';
import { readBaseSettings, writeBaseSettings, type BaseSetting, type BaseSettingsInput } from './base-settings';
import {
  addStream,
  removeStream,
  replaceStream,
  parseStreams,
  parseBindPorts,
  parseListeningPorts,
  bindConflict,
  assignStreamId,
  type CreateStreamInput,
  type HaproxyStream,
} from './streams';
import {
  findCertificateFor,
  certCovers,
  certificateRequest,
  certificateKeepers,
  certificateUsers,
  pemFileName,
  type AcmeCertificate,
} from './certs';
import {
  certListingCommand,
  parsePemListing,
  describePem,
  servedFiles,
  uploadedCertificates,
  uploadedCoverage,
  type InspectedUpload,
  type UploadedCertificate,
} from './cert-upload';
import {
  caListingCommand,
  caCrlFile,
  caReferenced,
  caUsers,
  inspectCaCrl,
  listedCas,
  type BackendCa,
  type InspectedCa,
} from './backend-ca';
import {
  findDnsProvider,
  credentialFiles,
  credentialLines,
  credentialNamesToClear,
  plainNamesToClear,
  removeCredentialFileCommand,
  writeCredentialFileCommand,
  writeCredentialsCommand,
  validateDnsCredentials,
  TRUST_SYNC,
  type CredentialFile,
  type DnsCredentialInput,
  hookLabel,
} from './dns-credentials';
import { delegatedDomains } from '../dns/delegation';
import { DELEGATION_HOOK } from '../dns/delegation-rules';
import {
  planChallenge,
  type ChallengeChoice,
} from './challenge';
import {
  surfaceHost,
  surfaceTarget,
  refuseSurfaceDelete,
  refuseSurfaceLockout,
  withOpenApi,
  refuseSurfaceLoss,
  refuseSurfacePassthrough,
  refuseSurfaceOptions,
  refuseSurfaceUpdate,
  refuseSurfaceScopeRemoval,
  refuseSurfaceScopeEntry,
  type SurfaceProtection,
} from './protected';
import { fromTrialPorts, inRealPorts, livePort, trialPorts, type TrialPort } from './trial-ports';
import { CLIENT_CERT_DIR, CLIENT_CERT_LIST, clientCertAuthorities, isolatesSessions, renderClientCertList, usesClientCerts } from './client-cert';
import { syncEdge } from './edge';
import type { Server, HaproxyPhase } from '../types';
import { assertProxyWritable, isReplica } from '../sync/role';
import { explainAcmeFailure } from './acme-errors';
import {
  acmeReady,
  certificateExpired,
  configuredHooks,
  forgetCertificate,
  issueCertificate as requestCertificate,
  listCertificates,
  newestCertificates,
} from '../acme';
import { certificateBundle } from '../acme/store';
import { askStatsSocket } from './stats-socket';
import { captureConfig } from './config-version-store';
import { domainsWithoutCertificate, missingFilesMessage, referencedFiles } from './config-version-check';

/**
 * HAProxy neu laden. Das Kommando kommt aus `bin/strix-ctl.mjs`: es lädt über
 * den Master-Socket neu und meldet, ob der neue Prozess steht.
 */
const RELOAD_ARGV = ['strix-reload'];

/**
 * Die neue Konfiguration liegt bis zur Prüfung daneben, nicht in `/tmp`:
 * `/etc/haproxy` gehört root, und eine vorhersagbare Datei in einem Verzeichnis,
 * in das sonst niemand schreiben darf, ist kein Angriffsweg. In `/tmp` wäre
 * derselbe feste Name einer.
 */
const STAGING_CFG = `${HAPROXY_CFG}.strix-new`;

/**
 * Wie viele `haproxy.cfg.backup-*` auf der Maschine stehen bleiben.
 *
 * Jeder Schreibvorgang legt eins an, und sonst räumt sie niemand weg:
 * ein Proxy mit vierzig Diensten sammelt über die Jahre Dutzende Kopien
 * derselben Datei in `/etc/haproxy` — kein Platzproblem (ein paar Kilobyte),
 * aber ein Verzeichnis, in dem man die eine gültige Datei suchen muss. Zehn
 * decken jeden Fall ab, in dem man ein Backup wirklich braucht: der ist immer
 * „der Vorgang gerade eben", und dafür gibt es das Rollback ohnehin schon.
 *
 * Aufgeräumt wird NACH dem erfolgreichen Reload und best effort. Vorher wäre es
 * eine Handlung an Dateien, die man im selben Vorgang noch zurückspielen können
 * muss.
 */
const BACKUP_KEEP = 10;

const SHORT_MS = 30_000;
const STATS_MS = 3_000;
/** Für `haproxy -c` und den Reload. HAProxy schlägt dabei jeden Zielnamen nach, und sind mehrere
 *  gerade nicht zu finden, dauert das. Mit kurzer Frist ließe sich dann gar nichts mehr ändern. */
const CHECK_MS = 180_000;
/** Eine Länderliste hat bis zu sechs Megabyte. */
const LISTS_MS = 60_000;

/**
 * Wie `sshExec`, aber eine Zeitüberschreitung ist ein Fehlschlag und kein Wurf. Für jeden Schritt,
 * nach dem etwas zurückzustellen ist: ein Wurf überspränge den Rückweg.
 */
async function tryExec(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  command: string,
  timeoutMs: number
): Promise<SSHExecResult> {
  try {
    return await sshExec(ssh, command, timeoutMs);
  } catch (err) {
    return { code: 1, stdout: '', stderr: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Ob Listen auf der Platte neuer sind als das, was HAProxy geladen hat: geschrieben, und danach
 * scheiterte Prüfung oder Neuladen. Der nächste Abgleich fände die Dateien schon in der neuen
 * Fassung vor und lüde sie sonst nie. Am `globalThis`, weil Next dieses Modul je Bündel lädt.
 */
const lists = globalThis as typeof globalThis & { __strix_lists_unloaded?: boolean };

/**
 * Die Dateien, die Strix aus `haproxy.cfg` ableitet, gehören zu genau einer Fassung davon: bei welchen Domains HAProxy
 * nach einem Client-Zertifikat fragt, welche Benutzer es weitergibt, wie schwer die Rechnung der Bot-Prüfung ist. Geprüft
 * werden kann nur, wenn sie schon zur neuen Fassung passen. Wird die dann nicht eingesetzt (eine Vorschau, eine Absage,
 * ein Fehler, ein Rückweg), lüde der Abgleich oder der nächste Start die falschen, und nennt die Liste eine gelöschte
 * Datei, startet HAProxy gar nicht. Deshalb merkt sich der Prozess, ob sie zur gültigen Fassung passen, und
 * `lockChain` gleicht sie an, bevor der nächste Vorgang dran ist. Nur wer die Sperre hält, ändert daran etwas.
 */
const derived = {
  /** Sie passen zu der Datei, die gilt. */
  settled: true,
  /** `prepareConfig` hat in diesem Vorgang auch die geschrieben, die nur an `haproxy.cfg` und den Konten hängen. */
  prepared: false,
};

/** `aligned`: direkt davor geprüft oder eingesetzt. Die Zertifikate dafür noch einmal zu lesen brächte nichts Neues. */
export async function reloadProxy(ssh: Awaited<ReturnType<typeof getSSHConfig>>, aligned = false): Promise<SSHExecResult> {
  if (!aligned) await alignDerivedFiles(ssh);
  const reload = await tryExec(ssh, buildCommand(RELOAD_ARGV), CHECK_MS);
  if (reload.code === 0) {
    lists.__strix_lists_unloaded = false;
    derived.settled = true;
  }
  return reload;
}

/** Ob HAProxy die Datei annimmt, die gerade gilt. */
async function checkProxy(ssh: Awaited<ReturnType<typeof getSSHConfig>>, file = HAPROXY_CFG): Promise<SSHExecResult> {
  // Neben der neuen Datei hat `prepareConfig` die Liste schon geschrieben.
  // Eine alte Liste nähme HAProxy klaglos: dann fehlte die Sperrliste, und niemand erführe es.
  if (file === HAPROXY_CFG) {
    // Lehnt HAProxy ab, stellt der Aufrufer die Dateien davor zurück.
    derived.settled = false;
    const files = await alignDerivedFiles(ssh);
    if (!files.ok) return { code: 1, stdout: '', stderr: files.detail };
  }
  return tryExec(ssh, buildCommand(['haproxy', '-c', '-f', file]), CHECK_MS);
}

/* ── Ein Schreiber zur selben Zeit ──
 *
 * Eine Promise-Kette je Schlüssel im Prozess. Zwei gleichzeitige
 * Anlegevorgänge lesen sonst dieselbe Datei und schreiben nacheinander zurück —
 * der zweite Dienst wäre angelegt, der erste spurlos weg. */

interface LockState {
  chains: Map<string, Promise<void>>;
  /** Wie viele Vorgänge je Schlüssel am Lock stehen, der laufende mitgezählt. */
  queued: Map<string, number>;
}

const g = globalThis as typeof globalThis & { __strix_haproxy_locks?: LockState };
if (!g.__strix_haproxy_locks) g.__strix_haproxy_locks = { chains: new Map(), queued: new Map() };
const locks = g.__strix_haproxy_locks;
// Ein Zustand aus einem älteren Stand des Moduls (Hot Reload) kennt die Zählung nicht.
locks.queued ??= new Map();

/**
 * Den Vorgang hinter alle anderen am selben Proxy stellen.
 *
 * Steht schon einer davor, meldet der Lauf die Phase `queued`, bis er dran ist.
 * Ohne das sah ein wartender Vorgang aus wie einer, der gerade die
 * Konfiguration liest: dieselbe Phase, keine Schritte, minutenlang, solange
 * der vor ihm sein Zertifikat holt. Den nächsten Stand meldet `fn` selbst
 * (`steps.phase('preflight')` als erste Zeile).
 *
 * Zwei Dinge hängen für den Abgleich zwischen Knoten daran
 * (docs/hochverfuegbarkeit.md), und beide an dieser einen Stelle, weil jeder
 * Schreibweg sie nimmt:
 *
 *  - **Ein Folgeknoten ändert nichts** an dem, was der Abgleich überschreibt.
 *    Geprüft wird unter der Sperre: zwischen Anfrage und Lauf kann die Rolle
 *    gewechselt haben.
 *  - **Nach jedem Vorgang ein Anstoß** (`onProxyChange`). Ob sich der Stand
 *    geändert hat, entscheidet dort der Fingerabdruck, nicht der Aufrufer.
 *
 * Was ein Folgeknoten selbst tun darf, nimmt `withProxyLockLocal`.
 *
 * Am Ende jedes Vorgangs passen die abgeleiteten Dateien wieder zur gültigen Fassung (`derived`).
 */
export function withProxyLock<T>(serverId: string, fn: () => Promise<T>): Promise<T>;
export function withProxyLock<T>(
  serverId: string,
  reporter: ProvisionReporter | undefined,
  fn: () => Promise<T>
): Promise<T>;
export async function withProxyLock<T>(
  serverId: string,
  ...args: [() => Promise<T>] | [ProvisionReporter | undefined, () => Promise<T>]
): Promise<T> {
  const [reporter, fn] = args.length === 1 ? [undefined, args[0]] : args;
  try {
    return await lockChain(serverId, reporter, async () => {
      await assertProxyWritable();
      return fn();
    });
  } finally {
    try {
      changeHook.__strix_proxy_change?.();
    } catch {
      // Der Anstoß darf den Vorgang nicht scheitern lassen.
    }
  }
}

/**
 * Dieselbe Sperre ohne die Regel für Folgeknoten und ohne Anstoß. Für das, was
 * jeder Knoten an sich selbst tut: den Stand des Hauptknotens einsetzen
 * (`lib/sync/apply.ts`), ihn zum Senden lesen (`lib/sync/send.ts`).
 */
export function withProxyLockLocal<T>(serverId: string, fn: () => Promise<T>, reporter?: ProvisionReporter): Promise<T> {
  return lockChain(serverId, reporter, fn);
}

const changeHook = globalThis as typeof globalThis & { __strix_proxy_change?: (() => void) | null };

/**
 * Wer nach jedem Vorgang am Proxy Bescheid bekommen will (der Abgleich, über
 * den Scheduler). Von außen gesetzt, damit diese Datei `lib/sync/send.ts`
 * nicht kennen muss: das importiert sie selbst.
 */
export function onProxyChange(hook: (() => void) | null): void {
  changeHook.__strix_proxy_change = hook;
}

async function lockChain<T>(
  serverId: string,
  reporter: ProvisionReporter | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const previous = locks.chains.get(serverId) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.chains.set(serverId, previous.then(() => held));
  const ahead = locks.queued.get(serverId) ?? 0;
  locks.queued.set(serverId, ahead + 1);
  try {
    if (ahead > 0) await Promise.resolve(reporter?.onPhase?.('queued')).catch(() => {});
    await previous;
    try {
      return await fn();
    } finally {
      if (!derived.settled) await alignDerivedFiles(await getSSHConfig(localServer()));
      derived.settled = true;
      derived.prepared = false;
    }
  } finally {
    const left = (locks.queued.get(serverId) ?? 1) - 1;
    if (left > 0) locks.queued.set(serverId, left);
    else locks.queued.delete(serverId);
    release();
  }
}

/* ── Vergebene, noch nicht geschriebene IDs ──
 *
 * Die ID eines neuen Eintrags ergibt sich aus seiner Domain und wird in der
 * Vorabprüfung vergeben (`assignServiceId`): die Antwort der Route nennt sie,
 * und die Zeile der Historie trägt sie. Geschrieben wird sie erst im Lauf, und
 * dazwischen liegt die Zertifikatsausstellung. Zwei Dialoge in dieser Zeit
 * läsen dieselbe Datei und bekämen dieselbe ID. Deshalb merkt sich der Prozess,
 * was er vergeben hat, bis der Lauf durch ist.
 *
 * Im Prozess und nicht in der Datenbank, aus demselben Grund wie der Lock: es
 * läuft genau eine Instanz. Mit Ablaufzeit, weil ein Lauf, der gar nicht erst
 * startet (die Zeile der Historie ließ sich nicht anlegen), sonst eine ID für
 * immer belegte. Nach der Frist steht entweder der Eintrag in der Datei, oder
 * es gab ihn nie. */

const RESERVATION_MS = 30 * 60_000;

const reservedGlobal = globalThis as typeof globalThis & {
  __strix_haproxy_reserved_ids?: Map<string, number>;
};
if (!reservedGlobal.__strix_haproxy_reserved_ids) {
  reservedGlobal.__strix_haproxy_reserved_ids = new Map();
}
const reservedIds = reservedGlobal.__strix_haproxy_reserved_ids;

function currentlyReserved(): string[] {
  const now = Date.now();
  for (const [id, until] of reservedIds) {
    if (until <= now) reservedIds.delete(id);
  }
  return [...reservedIds.keys()];
}

function reserveId(id: string): void {
  reservedIds.set(id, Date.now() + RESERVATION_MS);
}

/** Eine mitgegebene ID, die ein laufendes Anlegen gerade bekommen hat: sie
 *  steht noch nicht in der Datei, ist aber vergeben. */
function assertNotReserved(id: string): void {
  if (id !== '' && currentlyReserved().includes(id)) {
    throw new HaproxyConfigError(
      msg('Der Name "{id}" wird gerade von einem laufenden Vorgang angelegt. Die Dienst-ID ist vergeben.', { id })
    );
  }
}

/* ── Lesen ── */

export interface ProxyProbe {
  /** Die Version aus `haproxy -v`, nicht die ganze Zeile. `null` heißt unbekannt,
   *  nicht „nicht installiert". */
  version: string | null;
  /** SHA-256 der Konfiguration, für den Vergleich unmittelbar vor dem Schreiben. */
  digest: string | null;
  services: HaproxyService[];
  /** Die TCP-Weiterleitungen derselben Datei. Aus demselben `cat` gelesen wie
   *  die Dienste: eine zweite Runde für eine Frage, die die erste schon
   *  bezahlt hat, wäre verschenkt. */
  streams: HaproxyStream[];
  /** Was HAProxy über seine Backend-Server weiß. Leer heißt: kein Stats-Socket
   *  in der Konfiguration, keine Antwort oder kein Server mit Healthcheck. In
   *  allen drei Fällen ist der Zustand unbekannt. */
  serverStates: BackendServerState[];
  /** Ob sich Zertifikate ausstellen und ablegen lassen. Sonst gibt es kein Anlegen. */
  acmeReady: boolean;
  /** Die DNS-Anbieter mit hinterlegten Zugangsdaten. Leer heißt: keine Wildcard
   *  ausstellbar, denn HTTP-01 kann sie nicht. Siehe `configuredHooks`. Dazu
   *  `DELEGATION_HOOK`, sobald für eine Domain ein CNAME eingerichtet ist. */
  dnsHooks: string[];
  /** Die Domains, die über einen CNAME geprüft werden (`lib/dns/delegation.ts`). */
  delegated: string[];
  configReadable: boolean;
  raw: string;
}

const VERSION_COMMAND = 'haproxy -v 2>/dev/null | head -1';

const PROBE = [
  VERSION_COMMAND,
  `test -d ${shellEscape(HAPROXY_CERT_DIR)} && echo ja`,
  `sha256sum ${shellEscape(HAPROXY_CFG)} 2>/dev/null | cut -d' ' -f1`,
  // Zuletzt, weil es das längste ist: die Trennmarke steht danach, nicht mittendrin.
  `cat ${shellEscape(HAPROXY_CFG)} 2>/dev/null`,
];

/** Was Strix ausgestellt hat und erneuert (`lib/acme/store.ts`), auch nie durchgegangene Anträge. */
export function readCertificates(): AcmeCertificate[] {
  return listCertificates().map(({ mainDomain, domains, keyLength, createdAt, renewAt }) => ({
    mainDomain,
    domains,
    keyLength,
    createdAt,
    renewAt,
  }));
}

/**
 * Die PEM-Dateien in `/etc/haproxy/certs`, die Strix nicht ausgestellt hat
 * (`cert-upload.ts`). Gelesen wird je Datei nur das erste Zertifikat, nie der
 * Schlüssel. Ein Fehlschlag heißt: keine bekannt, nicht „keine da".
 */
async function probeUploaded(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  acme: AcmeCertificate[]
): Promise<UploadedCertificate[]> {
  const listing = await probeListing(ssh);
  return listing ? uploadedCertificates(listing, acme) : [];
}

/** Jede PEM-Datei im Zertifikatsverzeichnis mit ihrem ersten Zertifikat. `null`: nicht lesbar. */
async function probeListing(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>
): Promise<{ file: string; pem: string }[] | null> {
  const res = await sshExec(ssh, certListingCommand(HAPROXY_CERT_DIR), SHORT_MS).catch(() => null);
  return res ? parsePemListing(res.stdout) : null;
}

/**
 * Was Strix ausgestellt hat und was hochgeladen ist, für die Zertifikatsseite und die
 * Prüfungen. `deployed` sind die Dateinamen im Zertifikatsverzeichnis, also
 * das, was HAProxy tatsächlich lädt; `null` heißt unbekannt, nicht „keine".
 */
export async function readCertificateInventory(
  server: Server
): Promise<{ acme: AcmeCertificate[]; uploaded: UploadedCertificate[]; deployed: string[] | null }> {
  const ssh = await getSSHConfig(server);
  const acme = readCertificates();
  const listing = await probeListing(ssh);
  return {
    acme,
    uploaded: listing ? uploadedCertificates(listing, acme) : [],
    deployed: listing ? listing.map((entry) => entry.file) : null,
  };
}

/**
 * Die Domains jeder gültigen PEM-Datei im Zertifikatsverzeichnis: für das Formular eines Ziels, das wissen will, ob für
 * seine Domains schon ein Zertifikat daliegt. Ob es ausgestellt oder
 * hochgeladen ist, spielt dafür keine Rolle, und die Übersicht pollt im
 * Minutentakt.
 */
export async function readPemCoverage(server: Server): Promise<string[][]> {
  const listing = await probeListing(await getSSHConfig(server));
  if (!listing) return [];
  const now = Date.now();
  return uploadedCertificates(listing, [])
    .filter((cert) => cert.notAfter !== null && Date.parse(cert.notAfter) > now && cert.domains.length > 0)
    .map((cert) => cert.domains);
}

/** Was eine Domain jetzt schon abdeckt, für eine Vorschau ohne Lock (Import). */
export async function readCoverage(server: Server): Promise<AcmeCertificate[]> {
  return (await probeCoverage(await getSSHConfig(server))).certs;
}

/**
 * Alles, was eine Domain abdecken kann: was Strix ausgestellt hat und was
 * hochgeladen und noch gültig ist. Danach richtet sich `findCertificateFor`,
 * damit für eine Domain mit hochgeladenem Zertifikat nichts beantragt wird.
 */
async function probeCoverage(ssh: Awaited<ReturnType<typeof getSSHConfig>>): Promise<Coverage> {
  const acme = readCertificates();
  const listing = await probeListing(ssh);
  const uploaded = listing ? uploadedCertificates(listing, acme) : [];
  const now = Date.now();
  // Ein abgelaufenes deckt nichts ab, auch wenn Strix es ausgestellt hat: seine Erneuerung scheitert
  // seit Wochen, und ein neues Ziel darunter stünde mit „schon vorhanden“ ohne gültiges Zertifikat da.
  const expired = new Set(listCertificates().filter((cert) => certificateExpired(cert, now)).map((cert) => cert.mainDomain));
  return {
    certs: [...acme.filter((cert) => !expired.has(cert.mainDomain)), ...uploadedCoverage(uploaded, now)],
    acme,
    uploaded,
    deployed: listing
      ? listing.filter(({ file, pem }) => !pemExpired(describePem(file, pem), now)).map((entry) => entry.file)
      : null,
  };
}

const pemExpired = (cert: UploadedCertificate, now: number) => cert.notAfter !== null && Date.parse(cert.notAfter) <= now;

interface Coverage {
  /** Alles, was abdecken kann: ausgestellt oder hochgeladen, und nicht abgelaufen. */
  certs: AcmeCertificate[];
  /** Was Strix ausgestellt hat, auch Abgelaufenes (dieselben Objekte wie in `certs`). */
  acme: AcmeCertificate[];
  uploaded: UploadedCertificate[];
  /** Die Dateien im Zertifikatsverzeichnis, ohne die mit abgelaufenem Zertifikat. `null`: nicht lesbar. */
  deployed: string[] | null;
}

/**
 * Worauf die Maschine gerade lauscht.
 *
 * Eine eigene Runde und nicht im Standard-Probe: gebraucht wird sie allein für
 * die TCP-Weiterleitungen, und die Übersicht pollt im Minutentakt.
 *
 * Der Grund, warum es sie überhaupt gibt: `haproxy -c` bindet keine Sockets.
 * Ein Port, den auf der Maschine schon ein anderer Dienst oder ein
 * Docker-Mapping hält, kommt deshalb durch die Prüfung und scheitert erst beim
 * Reload — also in dem Moment, in dem die Konfiguration bereits eingesetzt ist.
 *
 * `null` heißt unbekannt: fehlt `ss`, wird nichts behauptet, und der Vorgang
 * läuft mit der Prüfung weiter, die die Datei allein hergibt.
 */
async function probeListeningPorts(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>
): Promise<number[] | null> {
  const res = await sshExec(ssh, `${buildCommand(['ss', '-Hltn'])} 2>/dev/null || true`, SHORT_MS)
    .catch(() => null);
  return res ? parseListeningPorts(res.stdout) : null;
}

/**
 * Ob der Port auf der Maschine von etwas gehalten wird, das nicht HAProxy ist.
 *
 * Die eigenen `bind`-Zeilen werden abgezogen: HAProxy lauscht selbst auf 443,
 * und beim Ändern einer Weiterleitung, die ihren Port behält, wäre er sonst
 * ein Konflikt mit sich selbst.
 */
async function assertPortFree(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  config: string,
  port: number,
  serverName: string
): Promise<void> {
  const listening = await probeListeningPorts(ssh);
  if (listening === null || !listening.includes(port)) return;
  if (parseBindPorts(config).some((b) => b.port === port)) return;
  // Während einer Probe hält den gemeinten Port meist das HAProxy, das abgelöst wird.
  if (livePort(config, port) !== port) return;

  throw new ApiError(
    msg(
      'Auf diesem Server ("{server}") lauscht bereits ein anderer Dienst auf Port {port}. HAProxy könnte ihn beim Neuladen nicht binden, und das fällt der Konfigurationsprüfung nicht auf.',
      { server: serverName, port }
    )
  );
}

/**
 * Die DNS-Zugangsdaten auf der Maschine setzen oder entfernen.
 *
 * Synchron und ohne Lauf-Zeile, anders als jeder Vorgang an `haproxy.cfg`: das
 * hier fasst HAProxy nicht an, es gibt keinen Reload, kein Backup und nichts
 * zurückzurollen — ein Kommando, das in einer Sekunde durch ist. Ein
 * abgekoppelter Lauf dafür wäre eine Pille unten rechts für einen Vorgang, der
 * schon fertig ist, bevor sie erscheint.
 *
 * Der Lock läuft trotzdem mit. Nicht wegen HAProxy, sondern wegen der Datei:
 * zwei gleichzeitige Speichervorgänge auf dieselbe `account.conf` lesen beide
 * den alten Stand.
 *
 * ── Der Rückabgleich ist nicht optional ──
 *
 * Zurückgegeben wird, was die Maschine danach über ihre Hooks sagt, und nicht,
 * was gerade geschickt wurde. Ein Token, der ankommt, aber unter einem Namen
 * steht, den kein Hook liest, wäre sonst ein grüner Haken ohne Deckung — und
 * auffallen würde er erst beim ersten Wildcard-Antrag. Dieselbe Regel wie bei
 * `ensureDatabase()`.
 *
 * ── Dateien neben `account.conf` ──
 *
 * RFC 2136 braucht den TSIG-Schlüssel als Datei, Infoblox wahlweise eine
 * Zertifizierungsstelle (`credentialFiles`). Beim Setzen entstehen sie VOR der
 * Zeile, die auf sie zeigt, beim Entfernen gehen sie nach ihr: eine Zeile ohne
 * ihre Datei wäre ein Hook, der als eingerichtet gilt und nicht arbeiten kann.
 * Ihr Inhalt geht über stdin, wie der Token.
 */
export async function writeDnsCredentials(
  server: Server,
  input: DnsCredentialInput
): Promise<string[]> {
  const invalid = validateDnsCredentials(input);
  if (invalid) throw new ApiError(invalid);

  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const provider = findDnsProvider(input.hook)!;

    const putFile = async (file: CredentialFile) => {
      const done =
        file.content === null
          ? await sshExec(ssh, buildCommand(['sh', '-c', removeCredentialFileCommand(file.path)]), SHORT_MS)
          : await sshExec(ssh, withStdin(['sh', '-c', writeCredentialFileCommand(file.path)], file.content), SHORT_MS);
      if (done.code !== 0) {
        throw new ApiError(
          msg('Die Zugangsdaten ließen sich nicht ablegen: {detail}', { detail: tail(done.stderr || done.stdout) })
        );
      }
    };
    const files = credentialFiles(input);
    if (!input.remove) for (const file of files) await putFile(file);

    const res = await sshExec(
      ssh,
      withStdin(
        [
          'sh',
          '-c',
          writeCredentialsCommand(credentialNamesToClear(provider, input.remove), plainNamesToClear(provider)),
        ],
        // Ohne abschließenden Zeilenumbruch klebte die erste neue Zeile an der
        // letzten der Datei, falls die keinen hatte.
        `${credentialLines(input).join('\n')}\n`
      ),
      SHORT_MS
    );

    if (res.code !== 0) {
      throw new ApiError(
        res.code === 3
          ? msg(
              'Der Ordner für Zertifikate ist nicht eingerichtet. Strix legt ihn beim Start an. Ob das geklappt hat, steht in der Übersicht.'
            )
          : msg('Die Zugangsdaten ließen sich nicht ablegen: {detail}', { detail: tail(res.stderr || res.stdout) })
      );
    }

    if (input.remove) for (const file of files) await putFile(file);
    if (provider.trust) {
      const trusted = await sshExec(ssh, buildCommand(['sh', '-c', TRUST_SYNC]), SHORT_MS);
      if (trusted.code !== 0) {
        throw new ApiError(
          msg(
            'Die Zugangsdaten sind abgelegt, die Zertifizierungsstelle ließ sich im Container aber nicht hinterlegen: {detail}',
            { detail: tail(trusted.stderr || trusted.stdout) }
          )
        );
      }
    }

    return configuredHooks();
  });
}

/**
 * Der Zustand der Backend-Server, über den Stats-Socket. Leer heißt unbekannt. Der Pfad steht in
 * der Konfiguration, die die Runde davor geholt hat, und wird nicht geraten.
 */
async function probeServerStates(socket: string): Promise<BackendServerState[]> {
  return parseStatsCsv(await askStatsSocket(socket, 'show stat', STATS_MS).catch(() => ''));
}

/**
 * Die Fassung von HAProxy, gemerkt je gestartetem Container.
 *
 * `haproxy -v` läuft im HAProxy-Container und startet dafür hier ein eigenes Programm: rund
 * 110 ms, mehr als alles andere dieser Runde zusammen, bei jedem Öffnen einer Seite. Ändern
 * kann sie sich nur mit einem neuen Container. Ist er nicht zu bestimmen, wird jedes Mal
 * gefragt.
 */
let knownVersion: { container: string; line: string } | null = null;

async function runningContainer(): Promise<string | null> {
  const info = await containerState(haproxyContainerName()).catch(() => null);
  return info?.startedAt ? `${info.id} ${info.startedAt}` : null;
}

export async function probeProxy(server: Server): Promise<ProxyProbe> {
  const ssh = await getSSHConfig(server);
  const container = await runningContainer();
  const known = container !== null && knownVersion?.container === container ? knownVersion.line : null;
  const commands = known === null ? PROBE : ['true', ...PROBE.slice(1)];
  const res = await sshExec(ssh, batchCommands(commands), SHORT_MS);
  const [asked, certDir, digest, raw] = splitSections(res.stdout, PROBE.length);
  const version = known ?? asked;
  // Nur eine lesbare Antwort: „unbekannt“ wird nicht gemerkt.
  if (container !== null && known === null && parseHaproxyVersion(asked)) knownVersion = { container, line: asked };

  // Eine Datenbank, die gerade nicht antwortet, ist kein Grund, HAProxy als unlesbar zu melden.
  const delegated = await delegatedDomains().catch(() => []);
  const configReadable = digest.length > 0;
  const socket = configReadable ? parseStatsSocket(raw) : null;

  return {
    version: parseHaproxyVersion(version),
    digest: digest || null,
    services: configReadable ? parseHaproxyConfig(raw) : [],
    // Mit den gemeinten Ports, auch während einer Probe (`trial-ports.ts`).
    streams: configReadable ? parseStreams(fromTrialPorts(raw)) : [],
    serverStates: socket ? await probeServerStates(socket) : [],
    acmeReady: certDir.trim() === 'ja' && acmeReady(),
    dnsHooks: [...configuredHooks(), ...(delegated.length > 0 ? [DELEGATION_HOOK] : [])],
    delegated,
    configReadable,
    raw,
  };
}

/* ── Schreiben ── */

export interface ProvisionStep {
  label: string;
  ok: boolean;
  detail?: string;
  /** Der Schritt läuft noch. Steht nur in Zwischenständen, nie im Ergebnis. */
  running?: boolean;
}

export interface ProvisionResult {
  steps: ProvisionStep[];
  /** Domains, die dieser Vorgang aus der Konfiguration nahm und die kein anderes Ziel trägt. Gerechnet unter dem Lock. */
  released?: string[];
}

/**
 * Wohin der Fortschritt gemeldet wird, während der Vorgang läuft.
 *
 * Er läuft abgekoppelt von der Anfrage (lib/haproxy/runner.ts): der Dialog
 * schließt sich, und was passiert, steht in der Pille unten rechts. Ohne diese
 * Rückmeldung stünde dort für Minuten „läuft" und danach das fertige Ergebnis —
 * ein Fortschritt, der erst am Ende erscheint, ist keiner. Optional, damit ein
 * Aufrufer ohne Zeile (Test, künftiger Skript-Weg) dieselben Funktionen nimmt.
 */
export interface ProvisionReporter {
  onStep?: (steps: ProvisionStep[]) => void | Promise<void>;
  onPhase?: (phase: HaproxyPhase) => void | Promise<void>;
}

/** Wie oft die Ausgabe eines laufenden Schritts höchstens in die Zeile geht. */
const LIVE_REPORT_MS = 1000;

/**
 * Sammelt die Schritte und meldet jeden einzelnen weiter, sobald er feststeht.
 *
 * Dazu ein laufender Schritt mit der Ausgabe, die bisher kam (`live`). Ohne ihn
 * stand während der Ausstellung eines Zertifikats minutenlang nichts Neues da,
 * und die Oberfläche sah aus, als hinge sie. Die Meldungen laufen über eine
 * Kette: ein später ankommender Zwischenstand darf das Ergebnis nicht
 * überschreiben.
 */
export class StepLog {
  readonly steps: ProvisionStep[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly reporter?: ProvisionReporter) {}

  private report(steps: ProvisionStep[]): Promise<void> {
    // Ein Fehlschlag beim Melden darf den Vorgang nicht anhalten: die Datenbank
    // ist für das, was auf der Maschine passiert, nicht zuständig.
    this.queue = this.queue.then(() =>
      Promise.resolve(this.reporter?.onStep?.(steps)).catch(() => {})
    );
    return this.queue;
  }

  async push(step: ProvisionStep): Promise<void> {
    this.steps.push(step);
    await this.report([...this.steps]);
  }

  async phase(phase: HaproxyPhase): Promise<void> {
    await Promise.resolve(this.reporter?.onPhase?.(phase)).catch(() => {});
  }

  /**
   * Einen laufenden Schritt zeigen und seine Ausgabe mitschreiben, höchstens
   * einmal je Sekunde. `stop` vor dem `push` des Ergebnisses rufen.
   */
  live(label: string): { onOutput: (chunk: string) => void; stop: () => void } {
    let output = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const flush = () => {
      timer = null;
      if (stopped) return;
      void this.report([...this.steps, { label, ok: true, running: true, detail: tail(output) || undefined }]);
    };
    flush();
    return {
      onOutput: (chunk) => {
        output += chunk;
        if (output.length > 8192) output = output.slice(-8192);
        if (!timer && !stopped) timer = setTimeout(flush, LIVE_REPORT_MS);
      },
      stop: () => {
        stopped = true;
        if (timer) clearTimeout(timer);
        timer = null;
      },
    };
  }
}

/** Kürzt Werkzeugausgabe auf das, was in eine Meldung passt. */
export function tail(text: string, max = 600): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `…${trimmed.slice(-max)}` : trimmed;
}

function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
}

/** Eine Datei, die `haproxy.cfg` nennt und die Strix aus seinem eigenen Stand erzeugt. */
export interface OwnFile {
  path: string;
  content: string;
}

/** Welche dieser Dateien anders daliegen, als Strix sie heute schriebe, oder fehlen. */
export async function staleFiles<T extends OwnFile>(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  files: readonly T[]
): Promise<{ stale: T[]; present: Map<string, string> }> {
  const sums = await sshExec(ssh, lockPageDigestCommand(files.map((file) => file.path)), SHORT_MS);
  const present = parseDigests(sums.stdout);
  return { stale: files.filter((file) => present.get(file.path) !== digestOf(file.content)), present };
}

/** Die Seiten der Passwortsperre und die Wartungsseite, im gespeicherten Design. */
export function lockPageFiles(): OwnFile[] {
  return lockPages().map((page) => ({ path: `${LOCK_PAGE_DIR}/${page.file}`, content: page.html }));
}

/**
 * Die Dateien, die HAProxy beim Laden liest, auf die Maschine legen.
 *
 * Fehlt eine, lehnt HAProxy die ganze Konfiguration ab. Sie müssen also liegen,
 * BEVOR `haproxy -c` läuft, und das vor jeder Prüfung, nicht nur beim Anlegen
 * einer Sperre: sonst scheiterte ein Jahr später das Ändern einer fremden
 * Backend-Adresse daran, dass jemand das Verzeichnis aufgeräumt hat.
 *
 * Geschrieben wird nur bei einer Abweichung. So kommt auch eine geänderte
 * Fassung mit dem nächsten Vorgang an. Aufgeräumt wird nicht: eine von Hand
 * geschriebene Regel könnte eine der Dateien noch brauchen.
 */
export async function ensureFiles(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  dir: string,
  files: readonly OwnFile[]
): Promise<{ ok: boolean; detail: string }> {
  const { stale } = await staleFiles(ssh, files);
  for (const file of stale) {
    const write = await sshExec(ssh, lockPageWriteCommand(dir, file.path, file.content), SHORT_MS);
    if (write.code !== 0) {
      return { ok: false, detail: `${file.path} ließ sich nicht schreiben: ${tail(write.stderr)}` };
    }
  }
  return { ok: true, detail: '' };
}

/**
 * Bei welchen Domains HAProxy nach einem Client-Zertifikat fragt (`client-cert.ts`). Hängt an den Zielen, an den
 * Dateien im Ordner der Zertifikate und an den Sperrlisten, gilt also nur für den Moment.
 */
async function ensureClientCertList(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  text: string
): Promise<{ ok: boolean; detail: string }> {
  if (!usesClientCerts(text)) return { ok: true, detail: '' };
  const [listing, authorities] = await Promise.all([probeListing(ssh), probeCas(ssh)]);
  if (!listing || !authorities) return { ok: false, detail: 'Die Zertifikate für die Prüfung der Besucher ließen sich nicht lesen.' };
  const files = listing
    .map(({ file, pem }) => ({ path: `${HAPROXY_CERT_DIR}/${file}`, domains: describePem(file, pem).domains }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const crls = new Map(authorities.map((ca) => [ca.name, ca.crl?.file ?? null]));
  const content = renderClientCertList(parseHaproxyConfig(text), files, (name) => ({ file: backendCaFile(name), crl: crls.get(name) ?? null }), certCovers);
  return ensureFiles(ssh, CLIENT_CERT_DIR, [{ path: CLIENT_CERT_LIST, content }]);
}

/** Die Liste der weitergegebenen Benutzer. */
async function ensureUserMap(ssh: Awaited<ReturnType<typeof getSSHConfig>>, text: string, people: Parameters<typeof forwardedPeople>[1]): Promise<{ ok: boolean; detail: string }> {
  return ensureFiles(ssh, USER_HEADERS_DIR, [{ path: USER_MAP_FILE, content: renderUserMap(forwardedPeople(text, people)) }]);
}

/**
 * Die abgeleiteten Dateien an die Fassung angleichen, die gerade gilt. Vor jeder Prüfung und jedem Neuladen die Liste der
 * Client-Zertifikate: ein erneuertes, hochgeladenes oder entferntes Zertifikat ändert sie auch, ohne dass jemand
 * `haproxy.cfg` anfasst. Die übrigen nur, wenn `prepareConfig` sie für eine andere Fassung geschrieben hat.
 *
 * Listen der Länder und der Sperrlisten hängen an keiner Fassung: eine Datei je Land und Liste, der Inhalt ist derselbe.
 */
export async function alignDerivedFiles(ssh: Awaited<ReturnType<typeof getSSHConfig>>): Promise<{ ok: boolean; detail: string }> {
  const marks = [CLIENT_CERT_LIST, ...(derived.prepared ? [USER_MAP_FILE, SHIELD_DIR] : [])];
  const current = await tryExec(
    ssh,
    `grep -qsF ${marks.map((mark) => `-e ${shellEscape(mark)}`).join(' ')} ${shellEscape(HAPROXY_CFG)} && cat ${shellEscape(HAPROXY_CFG)}`,
    SHORT_MS
  );
  if (current.code !== 0) return { ok: true, detail: '' };
  const text = current.stdout;
  const steps = [
    () => ensureClientCertList(ssh, text),
    ...(derived.prepared && usesUserHeaders(text) ? [async () => ensureUserMap(ssh, text, (await accessContext()).people)] : []),
    ...(derived.prepared && usesShieldFiles(text) ? [() => ensureShieldFiles(ssh, text)] : []),
  ];
  // Jede für sich: scheitert eine, stimmen wenigstens die anderen.
  let result = { ok: true, detail: '' };
  for (const step of steps) {
    const done = await step().catch((err: unknown) => ({ ok: false, detail: err instanceof Error ? err.message : String(err) }));
    if (done.ok) continue;
    console.error(`[haproxy] Datei passt nicht zu haproxy.cfg: ${done.detail}`);
    if (result.ok) result = done;
  }
  return result;
}

/** Was die Schutzregeln außer ihren Einstellungen brauchen, siehe `syncShield`. */
async function shieldContext(): Promise<ShieldContext> {
  const settings = await getSettings();
  return {
    newKey: randomBytes(32).toString('base64'),
    freeHost: surfaceHost(settings.publicUrl),
    paused: !settings.experimental,
  };
}

/** Die Listen der Angriffsmuster, die Seite der Bot-Prüfung und die eingeschalteten Sperrlisten. */
async function ensureShieldFiles(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  text: string
): Promise<{ ok: boolean; detail: string }> {
  const shield = parseShield(text, FORMER_ADMIN_ACL) ?? guessShield(text);
  try {
    await ensureBlocklists(shieldListFiles(shield));
  } catch (err) {
    return { ok: false, detail: `Die Sperrliste ließ sich nicht holen: ${err instanceof Error ? err.message : String(err)}` };
  }
  return ensureFiles(ssh, SHIELD_DIR, [
    { path: SHIELD_FILES.paths, content: patternFile('paths') },
    { path: SHIELD_FILES.queries, content: patternFile('queries') },
    { path: SHIELD_FILES.agents, content: patternFile('agents') },
    { path: SHIELD_FILES.challenge, content: renderBotPage(shield.difficulty) },
  ]);
}

/**
 * Die Länderlisten der Ländersperre, erzeugt aus der GeoIP-Tabelle von Strix
 * (`lib/geoip/networks.ts`). Dieselbe Regel wie `ensureFiles`. Sofort kommt eine
 * neue Tabelle über `refreshGeoBlockFiles` an.
 */
async function ensureGeoBlockFiles(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  countries: string[]
): Promise<{ ok: boolean; detail: string }> {
  const table = await geoipTable();
  if (!table) {
    return {
      ok: false,
      detail: 'Für Regeln nach Land fehlt die GeoIP-Tabelle. Sie lässt sich unter „Besucher“, Reiter „Listen und Tabellen“ holen.',
    };
  }

  const { stale } = await staleFiles(
    ssh,
    countries.map((country) => ({ path: geoBlockFile(country), content: geoBlockFileContent(table, country) }))
  );
  for (const file of stale) {
    // `cat` über `sh -c` mit dem Pfad als Argument: der Inhalt kommt über
    // stdin wie bei der Konfiguration, und anders als `tee` gibt `cat > …` die
    // Megabytes einer großen Liste nicht noch einmal auf stdout aus.
    const write = await sshExec(
      ssh,
      `${buildCommand(['mkdir', '-p', GEO_BLOCK_DIR])} && ${withStdin(['sh', '-c', 'cat > "$1"', 'sh', file.path], file.content)}`,
      LISTS_MS
    );
    if (write.code !== 0) {
      return { ok: false, detail: `Die Länderliste ${file.path} ließ sich nicht schreiben: ${tail(write.stderr)}` };
    }
    lists.__strix_lists_unloaded = true;
  }
  return { ok: true, detail: '' };
}

/**
 * Die Länderlisten nach einer neuen GeoIP-Tabelle nachziehen und HAProxy neu
 * laden, wenn sich eine geändert hat. Aufgerufen nach jedem Abruf, Upload und
 * Zurücksetzen der Tabelle (`lib/geoip/import.ts`, `app/api/geoip`).
 *
 * Kein abgekoppelter Lauf: an `haproxy.cfg` ändert sich nichts, und ohne
 * diesen Schritt sperrte HAProxy bis zum nächsten Vorgang nach dem alten Stand.
 * Geprüft wird trotzdem vor dem Neuladen.
 */
export async function refreshGeoBlockFiles(server: Server): Promise<'none' | 'unchanged' | 'reloaded'> {
  // Auf einem Folgeknoten kommen die Länderlisten mit dem Abgleich.
  if (await isReplica()) return 'none';
  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    if (!probe.configReadable) return 'none';
    const countries = geoBlockCountries(probe.raw);
    if (countries.length === 0) return 'none';

    const files = await ensureGeoBlockFiles(ssh, countries);
    if (!files.ok) throw new ApiError(files.detail, 502);
    if (!lists.__strix_lists_unloaded) return 'unchanged';
    await loadLists(ssh);
    return 'reloaded';
  });
}

/** Zurückgestellt wird nach einem Fehlschlag nichts: die neue Liste ist auch dann die richtige. */
export async function loadLists(ssh: Awaited<ReturnType<typeof getSSHConfig>>): Promise<void> {
  const check = await checkProxy(ssh);
  if (check.code !== 0) throw new ApiError(tail(check.stderr || check.stdout), 409);
  const reload = await reloadProxy(ssh, true);
  if (reload.code !== 0) throw new ApiError(tail(reload.stderr || reload.stdout), 502);
}

/**
 * Die eingeschalteten Sperrlisten neu holen und HAProxy laden lassen, wenn sich eine
 * geändert hat. Täglich vom Scheduler und auf Knopfdruck. Kein abgekoppelter Lauf, aus
 * demselben Grund wie bei den Länderlisten. Scheitert eine, kommen die übrigen trotzdem.
 */
export async function refreshBlocklists(server: Server): Promise<'none' | 'unchanged' | 'reloaded'> {
  // Auf einem Folgeknoten kommen die Listen mit dem Abgleich.
  if (await isReplica()) return 'none';
  const before = await probeProxy(server);
  if (!before.configReadable) return 'none';
  const enabled = shieldListFiles(parseShield(before.raw, FORMER_ADMIN_ACL) ?? guessShield(before.raw));
  // Auch ohne Sperrliste: ausstehen kann eine Länderliste.
  if (enabled.length === 0 && !lists.__strix_lists_unloaded) return 'none';
  // Geholt wird vor der Sperre: eine langsame Quelle hält sonst jeden Vorgang auf.
  const results = await Promise.allSettled(enabled.map((id) => fetchBlocklist(id)));
  const failed = results.find((result) => result.status === 'rejected');
  if (results.some((result) => result.status === 'fulfilled' && result.value)) lists.__strix_lists_unloaded = true;
  const changed = lists.__strix_lists_unloaded === true;
  if (changed) await withProxyLock(server.$id, async () => loadLists(await getSSHConfig(server)));
  if (failed?.status === 'rejected') {
    throw new ApiError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason), 502);
  }
  return changed ? 'reloaded' : 'unchanged';
}

/**
 * Ein Vorgang, nach dem ein Ziel keine Anfrage mehr bekäme.
 *
 * Innerhalb einer Gruppe ordnet `insertServiceBlock` genaue Domains vor die
 * Wildcards. Über Gruppen hinweg nicht: eine Wildcard in einer Gruppe weiter
 * oben nimmt einem Ziel weiter unten alle Anfragen ab, `haproxy -c` sieht daran
 * nichts Falsches, der Lauf endet erfolgreich, und nur die Karte sagt es
 * danach. Das wird abgelehnt, bevor ein Zertifikat beantragt ist. Was in der
 * Datei schon verdeckt war, bleibt, wie es ist: repariert wird nichts.
 * `renamedFrom`: die alte Kennung des geänderten Ziels.
 */
export function assertNothingShadowed(before: string, after: string, id: string, renamedFrom: string | null = null): void {
  const was = new Map(parseHaproxyConfig(before).map((service) => [service.id, service.shadowedBy]));
  for (const service of parseHaproxyConfig(after)) {
    if (!service.shadowedBy) continue;
    if (was.get(service.id === id && renamedFrom ? renamedFrom : service.id)) continue;
    throw new ApiError(
      service.id === id
        ? msg(
            'Das Ziel bekäme keine Anfrage: {other} steht in der Konfiguration weiter oben und bedient {domains} schon mit einer Wildcard. Legen Sie es in dieselbe Gruppe wie {other}, dort stehen genaue Domains vor der Wildcard.',
            { other: service.shadowedBy, domains: service.domains.join(', ') }
          )
        : msg(
            'Die Wildcard nähme dem Ziel {other} alle Anfragen ab: seine Gruppe steht in der Konfiguration weiter unten. Legen Sie das Ziel in die Gruppe von {other}, dort stehen genaue Domains vor der Wildcard.',
            { other: service.id }
          ),
      409
    );
  }
}

/**
 * Ziele, die nach diesem Vorgang neu unter der Sperre einer Wildcard liegen (`HaproxyService.lockedBy`).
 * Kein Grund abzulehnen: oft ist es so gemeint. Gesagt wird es, denn am Ziel selbst ist nichts gesperrt.
 */
async function noteWildcardLocks(before: string, after: string, steps: StepLog, renamed: { from: string; to: string } | null = null): Promise<void> {
  const was = new Map(parseHaproxyConfig(before).map((service) => [service.id, service.lockedBy]));
  const now = parseHaproxyConfig(after);
  for (const service of now) {
    const known = was.get(renamed?.to === service.id ? renamed.from : service.id) ?? [];
    for (const id of service.lockedBy) {
      if (known.includes(renamed?.to === id ? renamed.from : id)) continue;
      const wildcard = now.find((other) => other.id === id)!.lockedDomains.filter(isWildcardDomain).join(', ');
      await steps.push({
        label: msgid('Sperre einer Wildcard gilt auch hier'),
        ok: true,
        detail: `Die Sperre von ${wildcard} hält auch Besucher von ${service.domains.join(', ')} auf. Soll das Ziel ohne sie erreichbar sein, sperren Sie statt der Wildcard einzelne Domains.`,
      });
    }
  }
}

/**
 * Eine Passwortsperre auf einer Maschine, deren HAProxy sie nicht kann.
 *
 * `haproxy -c` lehnte die Datei ohnehin ab, aber mit einer Meldung über ein
 * unbekanntes Schlüsselwort und erst im Vorgang. Hier steht der Grund, und er
 * kommt ins Formular zurück. Ist die Version unbekannt, entscheidet die Prüfung.
 */
function assertLockSupported(server: Server, probe: ProxyProbe, input: CreateServiceInput): void {
  // `INHERIT_LOCK` verlangt nichts: steht dort schon eine Passwortsperre, läuft
  // sie auf dieser Maschine bereits, und sonst bleibt es bei den Adressen.
  const users = Boolean(input.userLock) && input.userLock !== INHERIT_USERS;
  if (users && supportsPasswordLock(probe.version) === false) {
    throw new ApiError(
      msg('Die Anmeldung vor einer Website braucht HAProxy 2.4 oder neuer. Hier läuft {version}.', { version: String(probe.version) })
    );
  }
  if (input.passwordLock === null || input.passwordLock === INHERIT_LOCK) return;
  if (supportsPasswordLock(probe.version) === false) {
    throw new ApiError(
      msg(
        'Die Passwortsperre braucht HAProxy 2.4 oder neuer. Hier läuft {version}. Die Sperre auf Adressen geht dort weiterhin.',
        { version: String(probe.version) }
      )
    );
  }
}

/** Ein Konto, das es nicht gibt, fiele beim Schreiben still heraus, und niemand käme durch. */
async function assertUsersExist(input: CreateServiceInput): Promise<void> {
  if (!input.userLock || input.userLock === INHERIT_USERS) return;
  const { generations, groups } = await accessContext();
  if (input.userLock.users.some((id) => !generations.has(id))) {
    throw new ApiError(msg('Einen der ausgewählten Benutzer gibt es nicht mehr, oder er ist gesperrt. Bitte die Auswahl prüfen.'), 409);
  }
  if (input.userLock.groups.some((id) => !groups.has(id))) {
    throw new ApiError(msg('Eine der ausgewählten Benutzergruppen gibt es nicht mehr. Bitte die Auswahl prüfen.'), 409);
  }
}

/**
 * Ein Ziel, dessen Zertifikat gegen die CAs des Systems geprüft werden soll,
 * auf einem HAProxy, das `@system-ca` nicht kennt. Wie bei der Passwortsperre:
 * `haproxy -c` lehnte es ohnehin ab, aber erst im Vorgang und ohne den Grund.
 */
function assertTlsSupported(probe: ProxyProbe, input: CreateServiceInput): void {
  if (usesSystemCa(input) && supportsSystemCa(probe.version) === false) {
    throw new ApiError(
      msg(
        'Das Zertifikat des Ziels gegen die CAs des Systems zu prüfen braucht HAProxy 2.6 oder neuer. Hier läuft {version}. HTTPS ohne Prüfung geht dort.',
        { version: String(probe.version) }
      )
    );
  }
}

/** Eine weitere Stelle für Client-Zertifikate auf einem HAProxy, das Sitzungen zwischen ihnen nicht trennt (`isolatesSessions`). */
function assertSessionsIsolated(probe: ProxyProbe, next: string): void {
  const before = clientCertAuthorities(probe.raw);
  const after = clientCertAuthorities(next);
  if (after.length < 2 || after.every((name) => before.includes(name)) || isolatesSessions(probe.version) !== false) return;
  throw new ApiError(
    msg(
      'Client-Zertifikate von mehreren Zertifizierungsstellen ({list}) gehen mit HAProxy {version} nicht: wer ein Zertifikat der einen hat, käme damit auch an Ziele, die eine andere verlangen. Aktualisieren Sie HAProxy, mindestens auf 3.4.4, 3.2.23, 3.0.27 oder 2.8.28, oder nehmen Sie für alle Ziele dieselbe Stelle.',
      { list: after.join(', '), version: String(probe.version) }
    ),
    409
  );
}

/**
 * Ein Ziel, das gegen eine Zertifizierungsstelle prüfen soll, die nicht
 * hinterlegt ist. `haproxy -c` lehnte die Datei ab („unable to load CA file"),
 * aber erst im Vorgang und ohne zu sagen, wo sie hinterlegt wird. Geprüft wird
 * vor dem Lauf und noch einmal im Lauf unter dem Lock: dazwischen kann sie
 * jemand entfernt haben.
 */
async function assertCasPresent(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  input: Pick<CreateServiceInput, 'backendTls' | 'routes' | 'clientCert'>
): Promise<void> {
  const wanted = usedBackendCas(input);
  if (wanted.length === 0) return;
  const res = await sshExec(
    ssh,
    wanted.map((name) => `test -f ${shellEscape(backendCaFile(name))} && echo ja || echo nein`).join('; '),
    SHORT_MS
  );
  const present = res.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const missing = wanted.filter((_, index) => present[index] !== 'ja');
  if (missing.length > 0) {
    throw new ApiError(
      msg(
        'Die Zertifizierungsstelle {name} ist nicht hinterlegt. Hinterlegen Sie sie unter Zertifikate, Reiter Zertifizierungsstellen, oder wählen Sie eine andere.',
        { name: missing.join(', ') }
      ),
      409
    );
  }
}

/**
 * Ein Land, das die Tabelle nicht kennt, ergäbe eine leere Liste: eine Sperre, die nichts sperrt, oder eine
 * Zulassung, mit der niemand durchkommt. Das soll vorher auffallen.
 */
async function assertCountriesKnown(input: Partial<CountryRule>): Promise<void> {
  const { blockedCountries, allowedCountries } = countriesOf(input);
  const countries = [...blockedCountries, ...allowedCountries];
  if (countries.length === 0) return;
  const table = await geoipTable();
  if (!table) {
    throw new ApiError(msg('Für Regeln nach Land fehlt die GeoIP-Tabelle. Sie lässt sich unter „Besucher“, Reiter „Listen und Tabellen“ holen.'), 409);
  }
  const known = new Set(knownCountries(table));
  const unknown = countries.filter((code) => !known.has(code));
  if (unknown.length > 0) {
    throw new ApiError(msg('Die GeoIP-Tabelle kennt diese Länder nicht: {codes}.', { codes: unknown.join(', ') }));
  }
}

/**
 * Was Strix vor jeder Prüfung an der Datei nachzieht, und die Dateien daneben, die sie nennt.
 * `text` ist die Fassung, die geschrieben wird.
 */
export async function prepareConfig(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  given: string
): Promise<{ ok: true; text: string } | { ok: false; detail: string }> {
  derived.settled = false;
  derived.prepared = true;
  let text = given;
  if (usesLockPages(text)) {
    const pages = await ensureFiles(ssh, LOCK_PAGE_DIR, lockPageFiles());
    if (!pages.ok) return { ok: false, detail: pages.detail };
  }
  // Die Bot-Prüfung eines Ziels braucht die Rechnung im Frontend, und die Listen
  // und die Seite müssen vor der Prüfung liegen: `haproxy -c` lädt sie.
  text = syncShield(text, await shieldContext());
  // Danach: die Schutzregeln lesen aus der alten Liste noch, wen sie ausnahmen.
  text = settleAdminIps(text);
  if (usesShieldFiles(text)) {
    const shield = await ensureShieldFiles(ssh, text);
    if (!shield.ok) return { ok: false, detail: shield.detail };
  }
  // Wer durch darf, hängt am heutigen Stand seines Kontos: ein neues Passwort meldet ab.
  if (usesAccess(text) || usesUserHeaders(text)) {
    const accounts = await accessContext();
    text = syncAccess(text, accounts);
    if (usesUserHeaders(text)) {
      const people = await ensureUserMap(ssh, text, accounts.people);
      if (!people.ok) return { ok: false, detail: people.detail };
    }
  }
  text = syncEdge(text);
  const clientCerts = await ensureClientCertList(ssh, text);
  if (!clientCerts.ok) return { ok: false, detail: clientCerts.detail };
  await ensurePortalFiles(text);
  const countries = geoBlockCountries(text);
  if (countries.length > 0) {
    const lists = await ensureGeoBlockFiles(ssh, countries);
    if (!lists.ok) return { ok: false, detail: lists.detail };
  }
  return { ok: true, text };
}

/**
 * Die neue Datei ablegen und prüfen, ohne die gültige anzufassen.
 *
 * Der Inhalt geht über stdin und nie als Argument: eine Konfiguration auf der
 * Kommandozeile stünde in `ps`, für jeden Benutzer sichtbar.
 * Siehe `withStdin` in lib/shell.ts.
 *
 * Wirft nicht: wer vorher etwas beiseitegelegt hat, stellt es bei `ok: false` zurück.
 */
async function stageAndCheck(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  given: string
): Promise<{ ok: boolean; detail: string; output?: string; text?: string }> {
  let prepared: Awaited<ReturnType<typeof prepareConfig>>;
  try {
    prepared = await prepareConfig(ssh, given);
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
  if (!prepared.ok) return prepared;

  // `tee` gibt den Inhalt auf stdout wieder aus; das wird verworfen. Eine
  // haproxy.cfg ist ein paar Kilobyte groß, der doppelte Weg fällt nicht ins
  // Gewicht und spart eine Umleitung, die es in `buildCommand` nicht gibt.
  const write = await tryExec(ssh, withStdin(['tee', STAGING_CFG], prepared.text), SHORT_MS);
  if (write.code !== 0) {
    return { ok: false, detail: tail(write.stderr || write.stdout) };
  }
  const check = await checkProxy(ssh, STAGING_CFG);
  const output = check.stderr || check.stdout;
  return { ok: check.code === 0, detail: tail(output), output, text: prepared.text };
}

/**
 * Die geprüfte Datei einsetzen und HAProxy neu laden. Scheitert der Reload,
 * kommt das Backup zurück und wird selbst wieder geladen.
 *
 * `cp` und nicht `mv`: der Zielinode bleibt derselbe, also auch Besitzer, Rechte
 * und Kontext der Datei. `mv` schöbe die Datei aus dem Arbeitsverzeichnis mit
 * ihren Rechten darüber.
 */
async function installAndReload(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  expectedDigest: string | null,
  steps: StepLog
): Promise<boolean> {
  // Letzte Gelegenheit, einen fremden Schreiber zu bemerken: gelesen wurde vor
  // Sekunden bis Minuten (das Zertifikat liegt dazwischen). Wer inzwischen von
  // Hand editiert hat, soll seine Änderung behalten.
  if (expectedDigest) {
    const now = await tryExec(
      ssh,
      `sha256sum ${shellEscape(HAPROXY_CFG)} | cut -d' ' -f1`,
      SHORT_MS
    );
    if (now.stdout.trim() !== expectedDigest) {
      await steps.push({
        label: msgid('Konfiguration einsetzen'),
        ok: false,
        detail: msgid(
          'Die Konfiguration hat sich geändert, seit sie gelesen wurde. Es wurde nichts überschrieben. Bitte erneut versuchen.'
        ),
      });
      return false;
    }
  }

  // Fassungen (docs/reverse-proxy.md): erst der Stand, der gleich ersetzt wird,
  // falls ihn jemand von Hand geändert hat, nach dem Reload der neue.
  const versions = async (moment: 'before' | 'after') => {
    if (await captureConfig(ssh, moment)) return;
    await steps.push({
      label: msgid('Fassung nicht gespeichert'),
      ok: true,
      detail: msgid('Der Stand fehlt unter HAProxy, Fassungen. Der Grund steht im Log von Strix.'),
    });
  };
  await versions('before');

  const backup = `${HAPROXY_CFG}.backup-${stamp()}`;
  const copy = await tryExec(ssh, buildCommand(['cp', '-a', HAPROXY_CFG, backup]), SHORT_MS);
  if (copy.code !== 0) {
    await steps.push({ label: msgid('Backup anlegen'), ok: false, detail: tail(copy.stderr) });
    return false;
  }
  await steps.push({ label: msgid('Backup angelegt'), ok: true, detail: backup });

  const install = await tryExec(ssh, buildCommand(['cp', STAGING_CFG, HAPROXY_CFG]), SHORT_MS);
  if (install.code !== 0) {
    // `cp` leert die Datei, bevor es schreibt: bei voller Platte stünde sonst eine halbe da.
    await sshExec(ssh, buildCommand(['cp', '-a', backup, HAPROXY_CFG]), SHORT_MS).catch(() => null);
    await steps.push({ label: msgid('Konfiguration einsetzen'), ok: false, detail: tail(install.stderr) });
    return false;
  }

  // `prepareConfig` hat die abgeleiteten Dateien für genau diese Fassung geschrieben.
  const reload = await reloadProxy(ssh, true);
  if (reload.code !== 0) {
    await sshExec(ssh, buildCommand(['cp', '-a', backup, HAPROXY_CFG]), SHORT_MS).catch(() => null);
    await reloadProxy(ssh);
    await steps.push({
      label: msgid('HAProxy neu laden'),
      ok: false,
      detail: `${tail(reload.stderr || reload.stdout)}. Rollback auf ${backup} durchgeführt.`,
    });
    return false;
  }

  await steps.push({ label: msgid('Konfiguration eingesetzt und HAProxy neu geladen'), ok: true });
  await sshExec(ssh, buildCommand(['rm', '-f', STAGING_CFG]), SHORT_MS).catch(() => null);
  await versions('after');
  await pruneBackups(ssh, steps);
  return true;
}

/**
 * Das Muster, unter dem die Sicherungen liegen — Pfad in Anführungszeichen,
 * Stern DAVOR nicht.
 *
 * Der ganze Ausdruck durch `shellEscape` wäre der stille Fehlschlag: aus einem
 * Muster würde ein Dateiname mit einem Sternchen darin, `ls` fände nichts, und
 * das Aufräumen liefe für immer erfolgreich über null Dateien. Deshalb wird nur
 * der feste Teil zitiert; die Shell hängt den unzitierten Rest an und expandiert
 * ihn. Der feste Teil ist eine Konstante ohne Sonderzeichen, das Zitat also
 * Vorsorge und keine Notwendigkeit.
 *
 * Rein, damit `tests/haproxy/prune.test.ts` es mit einer echten Bash nachprüfen
 * kann statt mit einer zweiten Meinung darüber, was Quoting tut.
 */
function backupGlob(cfg: string = HAPROXY_CFG): string {
  return `${shellEscape(cfg)}.backup-*`;
}

/**
 * Der Befehl, der die ältesten Sicherungen entfernt und die Zahl der übrigen
 * ausgibt. Rein, weil an ihm ein `rm -f` über ein Muster hängt: der Test lässt
 * ihn von einer echten Bash über ein Temp-Verzeichnis laufen, und dafür ist der
 * Pfad ein Parameter — im Betrieb ist er die Konstante.
 */
export function pruneBackupsCommand(
  keep: number = BACKUP_KEEP,
  cfg: string = HAPROXY_CFG
): string {
  const glob = backupGlob(cfg);
  // `tr` und `xargs -0`, nicht `xargs` allein: das trennt sonst an Leerzeichen,
  // und ein Pfad mit einem Leerzeichen darin käme als zwei Namen an, die es
  // beide nicht gibt. `rm -f` schweigt dazu, und das Aufräumen täte still
  // nichts — derselbe Ausgang wie beim falsch zitierten Muster.
  return (
    `ls -1 ${glob} 2>/dev/null | sort | head -n -${keep} | tr '\\n' '\\0' | ` +
    `xargs -0 -r rm -f -- && ls -1 ${glob} 2>/dev/null | wc -l`
  );
}

/**
 * Die ältesten Konfigurations-Backups wegräumen, die neuesten `BACKUP_KEEP`
 * behalten.
 *
 * Sortiert wird nach dem Zeitstempel im Dateinamen und nicht nach mtime: der
 * Name ist der Zeitpunkt des Vorgangs, die mtime die der Datei — und `cp -a`
 * behält die der Vorlage, alle Backups tragen also die mtime der jeweils
 * gesicherten Fassung. Nach der falschen von beiden sortiert würde
 * ausgerechnet das jüngste Backup einer alten Datei zuerst gelöscht.
 *
 * `sort` reicht dafür, weil `stamp()` ein festbreites `YYYYMMDD-HHMMSS`
 * schreibt. Best effort: liegengebliebene Backups sind ein unordentliches
 * Verzeichnis, kein Ausfall — der Vorgang gilt hier bereits als gelungen.
 */
async function pruneBackups(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  steps: StepLog
): Promise<void> {
  // `ls -1` auf ein Muster ohne Treffer meldet einen Fehler; das Ergebnis ist
  // dann leer, `head -n -N` gibt nichts aus, und `xargs -r` läuft gar nicht erst.
  const res = await sshExec(ssh, pruneBackupsCommand(), SHORT_MS).catch(() => null);

  const remaining = Number(res?.stdout.trim());
  if (!res || res.code !== 0 || !Number.isFinite(remaining)) return;

  await steps.push({
    label: msgid('Alte Konfigurations-Backups aufgeräumt'),
    ok: true,
    detail: `${remaining} von höchstens ${BACKUP_KEEP} Sicherungen liegen noch in /etc/haproxy.`,
  });
}

/** Der Pfad, unter dem das Zertifikat einer Domain in `/etc/haproxy/certs`
 *  liegt. Der Stern einer Wildcard wird dabei zum Unterstrich, siehe
 *  `pemFileName`. */
function pemPath(mainDomain: string): string {
  return `${HAPROXY_CERT_DIR}/${pemFileName(mainDomain)}`;
}

/**
 * Ob es für diese Domains ein Zertifikat geben wird, und wie: geprüft, bevor
 * irgendetwas geschrieben wird.
 *
 * Die Regel selbst steht in `challenge.ts` (HTTP-01, außer bei einer Wildcard
 * oder einer internen Installation; nie bei „nur hochladen"). Hier kommt
 * dazu, was die Maschine sagt: ob die Ordner da sind, welche DNS-Anbieter
 * eingerichtet sind, und, nur wenn sonst nichts ginge, ob schon ein passendes
 * Zertifikat daliegt.
 *
 * Nachgesehen wird erst im Fehlerfall: geht der Antrag, sieht `issueAndDeploy`
 * ohnehin nach, bevor es beantragt. Geht er nicht, ist ein vorhandenes
 * Zertifikat (eine Wildcard von früher, ein hochgeladenes) der Unterschied
 * zwischen „geht" und „geht nicht".
 */
async function assertIssuable(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  probe: ProxyProbe,
  domains: string[],
  challenge: ChallengeChoice
): Promise<void> {
  const plan = planChallenge(domains, challenge, probe.dnsHooks, probe.delegated);
  if (probe.acmeReady && plan.method !== 'unavailable') return;

  const { certs } = await probeCoverage(ssh);
  if (findCertificateFor(certs, domains)) return;

  if (!probe.acmeReady && challenge.source === 'acme') {
    throw new ApiError(
      msg(
        'Der Ordner für Zertifikate ist nicht eingerichtet. Strix legt ihn beim Start an. Ob das geklappt hat, steht in der Übersicht.'
      )
    );
  }
  if (plan.method === 'unavailable') throw new ApiError(plan.message);
}

interface CertificateChange {
  /** Namen, die dieser Vorgang aus dem Ziel nimmt und die kein anderes Ziel mehr trägt. */
  stale: string[];
  /** Die Hauptdomain, wenn neu beantragt wurde. Setzt `issueAndDeploy`. */
  issued: string | null;
}

/** Ob einer dieser Namen wörtlich im Zertifikat steht. Eine Wildcard darüber zählt nicht. */
function carriesName(cert: { domains: string[] }, names: readonly string[]): boolean {
  return names.some((name) => cert.domains.some((domain) => domain.toLowerCase() === name.toLowerCase()));
}

/**
 * Zertifikat beantragen und nach `/etc/haproxy/certs` ausrollen.
 *
 * Erneuert wird danach von selbst: Domains, Server und Art der Prüfung stehen beim
 * Zertifikat (`lib/acme/store.ts`), und der tägliche Lauf (`lib/acme/renew.ts`) nimmt sie
 * von dort. Eine umgestellte Installation ändert nur künftige Anträge.
 */
async function issueAndDeploy(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  domains: string[],
  challenge: ChallengeChoice,
  probe: Pick<ProxyProbe, 'dnsHooks' | 'delegated'>,
  coverage: Coverage,
  steps: StepLog,
  /** Die Ziele ohne das, um das es geht: ihnen darf der Antrag kein Zertifikat wegnehmen. */
  others: readonly HaproxyService[],
  change: CertificateChange = { stale: [], issued: null }
): Promise<boolean> {
  const { certs } = coverage;

  /* ── Erst nachsehen, dann beantragen ──
   *
   * Ein Wildcard-Zertifikat bedient mehrere Dienste — das ist sein Sinn. Für den
   * zweiten Dienst unter `*.kunde.example` eins zu beantragen, das schon da ist,
   * kostet einen Lauf gegen das Kontingent von Let's Encrypt und legt einen
   * zweiten Erneuerungseintrag auf überlappende Domains an; die beiden nähmen
   * sich danach gegenseitig die Challenge weg. */
  const found = findCertificateFor(certs, domains);
  /* Das eigene Zertifikat des Ziels deckt die neue, kürzere Liste weiter ab,
   * trägt aber noch den Namen, der gerade entfernt wird. Bliebe es, prüfte die
   * nächste Erneuerung auch diesen Namen (sein DNS-Eintrag geht mit dem Ziel),
   * scheiterte daran, und das Zertifikat liefe für alle übrigen Namen ab. Dann
   * also neu beantragen, mit der Liste, die jetzt gilt. Ein Wildcard, unter dem
   * das Ziel nur läuft, trägt den entfernten Namen nicht wörtlich und bleibt. */
  const replaced = coverage.acme.filter((cert) => cert.createdAt !== null && carriesName(cert, change.stale));
  const names = certificateRequest(
    domains,
    [...coverage.acme, ...uploadedCoverage(coverage.uploaded, Date.now())],
    others,
    replaced,
    change.stale
  );
  const plan = planChallenge(names, challenge, probe.dnsHooks, probe.delegated);
  // Lässt sich nichts beantragen, ist das bisherige besser als ein Ziel, das sich nicht mehr ändern lässt.
  const existing = found && replaced.includes(found) && plan.method !== 'unavailable' ? null : found;
  const mainDomain = names[0];
  if (existing) {
    /* Ausgestellt heißt noch nicht ausgerollt: scheiterte danach das Ablegen, liegt kein PEM
     * in `/etc/haproxy/certs`. Als „vorhanden" gezählt, entstünde das Ziel ohne Zertifikat, und
     * HAProxy lieferte für die Domain ein fremdes aus. Also wird nachgeholt, was fehlt. */
    const undeployed =
      coverage.acme.includes(existing) &&
      coverage.deployed !== null &&
      !coverage.deployed.includes(pemFileName(existing.mainDomain));
    await steps.push({
      label: msgid('Zertifikat schon vorhanden'),
      ok: true,
      detail:
        `${existing.mainDomain} deckt ${domains.join(', ')} ab. Es wurde keins beantragt.` +
        (undeployed ? ` Es lag noch nicht in ${HAPROXY_CERT_DIR} und wird jetzt ausgerollt.` : ''),
    });
    if (!undeployed) return true;
    return deployCertificate(ssh, existing.mainDomain, steps);
  }

  const live = steps.live(msgid('Zertifikat wird ausgestellt'));
  const hook = plan.method === 'dns' ? plan.hook : null;
  try {
    if (plan.method === 'unavailable') throw new Error(germanText(plan.message));
    // Was als RSA angelegt wurde, bleibt RSA: sonst entstünde daneben ein zweiter Eintrag mit demselben Namen.
    const keyLength = newestCertificates().get(mainDomain)?.keyLength ?? undefined;
    await requestCertificate(
      { domains: names, server: challenge.acmeServer, hook, wait: plan.method === 'dns' ? plan.wait : null, keyLength },
      (line) => live.onOutput(`${line}\n`)
    );
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // Eine bekannte Ablehnung (Limit) zuerst in einem Satz, darunter, was die Stelle sagt.
    const explained = explainAcmeFailure(reason);
    await steps.push({
      label: msgid('Zertifikat ausstellen'),
      ok: false,
      detail: explained ? `${explained}\n\n${tail(reason)}` : tail(reason),
    });
    return false;
  } finally {
    live.stop();
  }
  change.issued = mainDomain;
  const inherited = names.filter((name) => !domains.some((domain) => certCovers(name, domain)));
  await steps.push({
    label: msgid('Zertifikat ausgestellt'),
    ok: true,
    detail:
      `${names.join(', ')} (${hook ? `DNS-01 über ${hookLabel(hook)}` : 'HTTP-01'}, ${challenge.acmeServer})` +
      (inherited.length > 0 ? `. ${inherited.join(', ')} bleibt darin, weil andere Ziele das bisherige Zertifikat mitbenutzen` : '') +
      // Es liegt unter demselben Namen: das hochgeladene ist danach weg.
      (coverage.uploaded.some((cert) => cert.file === pemFileName(mainDomain))
        ? `. Es ersetzt das hochgeladene Zertifikat ${pemFileName(mainDomain)}.`
        : ''),
  });

  return deployCertificate(ssh, mainDomain, steps);
}

/**
 * Ein ausgestelltes Zertifikat nach `/etc/haproxy/certs` legen und HAProxy neu laden. Nimmt
 * HAProxy es nicht an, liegt danach wieder das vorige da, und es wird geworfen.
 */
async function installCertificates(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  mainDomains: readonly string[]
): Promise<void> {
  const known = newestCertificates();
  const placed: { path: string; previous: string; had: boolean }[] = [];
  const restore = async () => {
    for (const { path, previous, had } of placed.toReversed()) {
      await sshExec(ssh, had ? buildCommand(['mv', previous, path]) : buildCommand(['rm', '-f', '--', path]), SHORT_MS).catch(() => null);
    }
  };
  try {
    for (const [index, mainDomain] of mainDomains.entries()) {
      const cert = known.get(mainDomain.toLowerCase());
      if (!cert) throw new Error(`${mainDomain}: Das Zertifikat ist nicht mehr da.`);
      const path = pemPath(mainDomain);
      const previous = `${CERT_PREVIOUS}-${index}.strix-previous`;
      const had = (await sshExec(ssh, `test -f ${shellEscape(path)} && cp -a ${shellEscape(path)} ${shellEscape(previous)} && echo ja`, SHORT_MS)).stdout.trim() === 'ja';
      placed.push({ path, previous, had });
      // Neben dem Verzeichnis abgelegt und dann umbenannt: HAProxy sieht nie eine halbe Datei.
      const write = await sshExec(
        ssh,
        withStdin(['sh', '-c', 'umask 077 && cat > "$1" && mv -f "$1" "$2"', 'sh', CERT_STAGING, path], certificateBundle(cert)),
        SHORT_MS
      );
      if (write.code !== 0) throw new Error(tail(write.stderr || write.stdout));
    }
  } catch (err) {
    await restore();
    throw err;
  }
  await checkAndReload(ssh, restore);
  for (const { previous, had } of placed) {
    if (had) await sshExec(ssh, buildCommand(['rm', '-f', '--', previous]), SHORT_MS).catch(() => null);
  }
}

async function deployCertificate(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  mainDomain: string,
  steps: StepLog
): Promise<boolean> {
  try {
    await installCertificates(ssh, [mainDomain]);
  } catch (err) {
    await steps.push({ label: msgid('Zertifikat ausrollen'), ok: false, detail: err instanceof Error ? err.message : String(err) });
    return false;
  }
  await steps.push({ label: msgid('Zertifikat ausgerollt'), ok: true, detail: pemPath(mainDomain) });
  return true;
}

/**
 * Erneuerte Zertifikate einsetzen, alle mit einem Neuladen (`lib/acme/renew.ts`). Was es inzwischen
 * nicht mehr gibt, zählt nicht: sein Ziel ging während der Erneuerung weg.
 *
 * Lehnt HAProxy sie zusammen ab, kommt jedes einzeln: sonst hielte eines alle übrigen auf, bis sie
 * ablaufen. Liegt es nicht an den Zertifikaten, bleibt es bei dem einen Versuch.
 */
export async function deployRenewed(server: Server, mainDomains: readonly string[]): Promise<void> {
  await withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const known = newestCertificates();
    const wanted = [...new Set(mainDomains.map((name) => name.toLowerCase()))].filter((name) => known.has(name));
    if (wanted.length === 0) return;
    try {
      await installCertificates(ssh, wanted);
    } catch (err) {
      if (wanted.length === 1 || (await checkProxy(ssh)).code !== 0) throw err;
      const failures: string[] = [];
      for (const name of wanted) {
        await installCertificates(ssh, [name]).catch((reason: unknown) => {
          failures.push(`${name}: ${reason instanceof Error ? reason.message : String(reason)}`);
        });
      }
      if (failures.length > 0) throw new Error(failures.join('\n'));
    }
  });
}

/** Ein Zertifikat samt seiner Erneuerung vergessen. Immer am Ende: HAProxy läuft schon ohne. */
async function dropCertificate(cert: Pick<AcmeCertificate, 'mainDomain' | 'keyLength'>, steps: StepLog): Promise<void> {
  let failure: string | null = null;
  try {
    forgetCertificate(cert.mainDomain, cert.keyLength);
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
  }
  await steps.push({
    label: msgid('Zertifikat aus der Erneuerung genommen'),
    ok: failure === null,
    detail: failure ?? cert.mainDomain,
  });
}

/**
 * Einen Dienst anlegen.
 *
 * Wirft nur, wenn schon die Vorbedingungen nicht stimmen (Rolle, Lesbarkeit,
 * Namenskonflikt). Was danach schiefgeht, steht als Schritt im Ergebnis: ein
 * Vorgang aus fünf Teilen, der beim vierten scheitert, ist keine Ausnahme,
 * sondern eine Auskunft.
 */
export async function createService(
  server: Server,
  input: CreateServiceInput,
  challenge: ChallengeChoice,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);

    if (!probe.configReadable) {
      throw new ApiError(
        msg('{file} ist nicht lesbar. Ob die Ersteinrichtung durchgelaufen ist, steht in der Übersicht.', {
          file: HAPROXY_CFG,
        })
      );
    }
    await assertIssuable(ssh, probe, input.domains, challenge);
    assertLockSupported(server, probe, input);
    await assertUsersExist(input);
    assertTlsSupported(probe, input);
    await assertCasPresent(ssh, input);

    // Wirft bei doppelter ID oder belegter Domain — bevor irgendetwas passiert,
    // und insbesondere bevor ein Zertifikat beantragt wird. Ein Fehlversuch bei
    // Let's Encrypt zählt gegen ein Kontingent.
    const nextConfig = addService(probe.raw, input);
    assertNothingShadowed(probe.raw, nextConfig, input.id);
    assertSessionsIsolated(probe, nextConfig);

    /* ── Zertifikat ── */
    await steps.phase('certificate');
    const coverage = await probeCoverage(ssh);
    const others = parseHaproxyConfig(probe.raw);
    if (!(await issueAndDeploy(ssh, input.domains, challenge, probe, coverage, steps, others))) {
      return { steps: steps.steps };
    }

    /* ── Konfiguration ── */
    await steps.phase('checking');
    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await steps.push({
        label: msgid('Neue Konfiguration prüfen'),
        ok: false,
        detail: `${staged.detail}. Es wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.`,
      });
      return { steps: steps.steps };
    }
    await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

    await steps.phase('installing');
    if (await installAndReload(ssh, probe.digest, steps)) await noteWildcardLocks(probe.raw, nextConfig, steps);
    return { steps: steps.steps };
    // Erst am Ende und nicht nach dem Lesen: eine Vorabprüfung nimmt den Lock
    // nicht, und solange das Zertifikat ausgestellt wird, steht die ID noch
    // nicht in der Datei.
  }).finally(() => reservedIds.delete(input.id));
}

/** Welche dieser Domains danach kein Ziel mehr nennt. */
function releasedDomains(before: readonly string[], services: readonly HaproxyService[]): string[] {
  const kept = new Set(services.flatMap((service) => service.domains.map((domain) => domain.toLowerCase())));
  return before.filter((domain) => !kept.has(domain.toLowerCase()));
}

/**
 * Was mit diesem Ziel entstand: das Zertifikat nach seiner ersten Domain, und jedes, das nichts
 * außer dessen Domains trägt. War der erste Name vergeben, heißt es nach einer anderen
 * (`certificateRequest`).
 */
function ownCertificates(certs: readonly AcmeCertificate[], domains: readonly string[]): AcmeCertificate[] {
  const own = domains.map((domain) => domain.toLowerCase());
  return certs.filter(
    (cert) => cert.mainDomain.toLowerCase() === own[0] || cert.domains.every((domain) => own.includes(domain.toLowerCase()))
  );
}

/**
 * Einen Dienst entfernen: Konfiguration, Zertifikat und der Erneuerungseintrag.
 *
 * Das PEM wird **vor** der Prüfung beiseitegelegt und nicht nach dem Reload
 * gelöscht. Der Grund ist der letzte Dienst auf einer Maschine: HAProxy lädt das
 * Zertifikatsverzeichnis als Ganzes, und ein leeres Verzeichnis hinter
 * `crt /etc/haproxy/certs` lässt es beim nächsten Start scheitern. Wer erst
 * reloadet und dann löscht, merkt das nicht heute, sondern beim nächsten
 * Neustart der Maschine.
 */
export async function deleteService(
  server: Server,
  id: string,
  protection: SurfaceProtection,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);

    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }

    const service = probe.services.find((s) => s.id === id);
    if (!service) throw new ApiError(msg('Der Dienst "{id}" steht nicht in {file}.', { id, file: HAPROXY_CFG }), 404);
    assertSurfaceKept(refuseSurfaceDelete(surfaceTarget(probe.services, protection), id));
    if (!service.removable) {
      throw new ApiError(serviceNotRemovable(service));
    }

    const nextConfig = removeService(probe.raw, id);
    const remaining = parseHaproxyConfig(nextConfig);
    const released = releasedDomains(service.domains, remaining);

    /* ── Gehört das Zertifikat noch jemandem? ──
     *
     * Vor dem Beiseitelegen und nicht danach: ein geteiltes Zertifikat darf gar
     * nicht erst aus dem Verzeichnis verschwinden, auch nicht für die Dauer der
     * Prüfung. HAProxy liest `crt /etc/haproxy/certs` beim Reload neu ein. */
    const certs = readCertificates();
    // Ein hochgeladenes Zertifikat unter demselben Namen entsteht nicht mit dem
    // Dienst und vergeht nicht mit ihm: entfernt wird es auf der Zertifikatsseite.
    const uploadedFiles = (await probeUploaded(ssh, certs)).map((entry) => entry.file);
    const uploadedHere = service.domains.slice(0, 1).map(pemFileName).filter((file) => uploadedFiles.includes(file));
    for (const file of uploadedHere) {
      await steps.push({
        label: msgid('Hochgeladenes Zertifikat bleibt stehen'),
        ok: true,
        detail: `${file} wird unter Zertifikate entfernt, nicht mit dem Ziel.`,
      });
    }

    const leaving: AcmeCertificate[] = [];
    for (const cert of ownCertificates(certs, service.domains)) {
      if (uploadedFiles.includes(pemFileName(cert.mainDomain))) continue;
      const sharedWith = certificateUsers(cert, remaining);
      if (sharedWith.length === 0) {
        leaving.push(cert);
        continue;
      }
      await steps.push({
        label: msgid('Zertifikat bleibt stehen'),
        ok: true,
        detail:
          `${cert.mainDomain} deckt auch ${sharedWith.map((s) => s.id).join(', ')} ab. ` +
          'Es wird weder aus der Erneuerung genommen noch gelöscht.',
      });
    }

    // Neben das Verzeichnis: was darin liegt, lädt HAProxy, auch unter einem anderen Namen.
    const parked: { pem: string; aside: string }[] = [];
    for (const [index, cert] of leaving.entries()) {
      const pem = pemPath(cert.mainDomain);
      const aside = `${CERT_PREVIOUS}-${index}.strix-previous`;
      const move = await tryExec(
        ssh,
        `test -f ${shellEscape(pem)} && mv ${shellEscape(pem)} ${shellEscape(aside)} && echo ja`,
        SHORT_MS
      );
      if (move.stdout.trim() === 'ja') parked.push({ pem, aside });
    }

    const restorePem = async () => {
      for (const { pem, aside } of parked) {
        await sshExec(ssh, buildCommand(['mv', aside, pem]), SHORT_MS).catch(() => null);
      }
    };

    await steps.phase('checking');
    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await restorePem();
      await steps.push({
        label: msgid('Neue Konfiguration prüfen'),
        ok: false,
        detail: `${staged.detail}. Es wurde nichts geändert.`,
      });
      return { steps: steps.steps };
    }
    await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

    await steps.phase('installing');
    const installed = await installAndReload(ssh, probe.digest, steps);
    if (!installed) {
      await restorePem();
      // Das Zurückrollen lud neu, als die Datei noch fehlte.
      if (parked.length > 0) await reloadProxy(ssh);
      return { steps: steps.steps };
    }

    /* ── Zertifikat aus der Erneuerung nehmen ──
     *
     * Ab hier ist der Dienst weg und HAProxy läuft. Was jetzt noch schiefgeht,
     * ist eine liegengebliebene Datei und kein Ausfall — deshalb wird es
     * gemeldet und nicht zurückgerollt. */
    await steps.phase('cleanup');
    // Nur, wenn es unter diesem Namen eines gibt. Ein Ziel, das unter einem Zertifikat
    // mit anderem Namen läuft (Wildcard aus der Einrichtung), hat keins.
    for (const cert of leaving) await dropCertificate(cert, steps);
    for (const { aside } of parked) {
      await sshExec(ssh, buildCommand(['rm', '-f', '--', aside]), SHORT_MS).catch(() => null);
    }

    return { steps: steps.steps, released };
  });
}

export interface Candidate {
  ok: boolean;
  /** Die Datei von jetzt und die, die daraus würde. */
  before: string;
  after: string;
  /** Was HAProxy dazu sagt, ungekürzt. */
  output: string;
}

/** Eine Konfiguration bauen und von HAProxy prüfen lassen, ohne etwas zu ändern. */
export async function checkCandidate(server: Server, build: (probe: ProxyProbe) => string): Promise<Candidate> {
  return withProxyLockLocal(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const next = build(probe);
    const staged = await stageAndCheck(ssh, next);
    await sshExec(ssh, buildCommand(['rm', '-f', STAGING_CFG]), SHORT_MS).catch(() => null);
    return { ok: staged.ok, before: probe.raw, after: staged.text ?? next, output: staged.output ?? staged.detail };
  });
}

/**
 * Einen Dienst ändern: Domains, Ziele, Namen, Healthcheck, Zusätze, Bereich.
 *
 * ── Warum nicht einfach löschen und neu anlegen ──
 *
 * Weil das eine Lücke wäre. Zwei Vorgänge heißen zwei Reloads, und zwischen
 * ihnen ist die Domain nicht erreichbar — bei einem Fehlschlag im zweiten sogar
 * dauerhaft. Hier entsteht die neue Konfiguration in EINEM Text, wird in EINEM
 * `haproxy -c` geprüft und in EINEM Reload gültig. Aus Sicht der Besucher
 * wechselt das Ziel, es fällt nicht aus.
 *
 * ── Das Zertifikat wird nur angefasst, wenn es muss ──
 *
 * Eine geänderte Backend-IP hat mit dem Zertifikat nichts zu tun. Erst wenn sich
 * die Domainliste ändert, wird neu ausgestellt, und das alte Zertifikat wird
 * abgeräumt, wenn es nach der bisherigen Hauptdomain heißt oder einen Namen
 * trägt, den es nicht mehr gibt: seine Erneuerung scheiterte daran.
 */
export async function updateService(
  server: Server,
  oldId: string,
  given: CreateServiceInput,
  challenge: ChallengeChoice,
  protection: SurfaceProtection,
  reporter?: ProvisionReporter,
  /** Ein Teil-Patch (`patch.ts`): gerechnet wird er hier noch einmal, gegen das, was unter dem Lock dasteht. */
  resolve?: (current: HaproxyService) => CreateServiceInput
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);

    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }

    const current = probe.services.find((s) => s.id === oldId);
    if (!current) throw new ApiError(msg('Der Dienst "{id}" steht nicht in {file}.', { id: oldId, file: HAPROXY_CFG }), 404);
    if (!current.editable) {
      throw new ApiError(serviceNotEditable(oldId, current.extras));
    }
    const surface = surfaceTarget(probe.services, protection);
    const input = withOpenApi(resolve ? resolve(current) : given, surface, oldId);
    assertSurfaceKept(
      refuseSurfaceUpdate(surface, oldId, input.domains, input.paused) ?? refuseSurfaceOptions(surface, oldId, input)
    );

    assertLockSupported(server, probe, input);
    await assertUsersExist(input);
    assertTlsSupported(probe, input);
    await assertCasPresent(ssh, input);

    // Wirft bei einer Domain, die inzwischen woanders geroutet wird — bevor ein
    // Zertifikat beantragt wird. Die eigenen Domains stehen dem nicht im Weg:
    // `replaceService` entfernt den alten Eintrag zuerst.
    const nextConfig = replaceService(probe.raw, oldId, input);
    assertNothingShadowed(probe.raw, nextConfig, input.id, oldId);
    assertSessionsIsolated(probe, nextConfig);

    const certNeeded = certificateChanged(current.domains, input.domains);
    const oldMain = current.domains[0] ?? null;
    const newMain = input.domains[0];
    const mainChanged = oldMain !== null && oldMain.toLowerCase() !== newMain.toLowerCase();

    if (certNeeded) await assertIssuable(ssh, probe, input.domains, challenge);

    await steps.phase('certificate');
    // Was aus dem Ziel fällt und nirgends sonst steht: ein Zertifikat, das den
    // Namen noch trägt, wird neu beantragt (siehe `issueAndDeploy`).
    const services = parseHaproxyConfig(nextConfig);
    const others = services.filter((service) => service.id !== input.id);
    const released = releasedDomains(current.domains, services);
    const certChange: CertificateChange = {
      // Eine Wildcard, unter der noch andere Ziele laufen, wird weiter gebraucht.
      stale: released.filter((name) => !others.some((service) => service.domains.some((domain) => certCovers(name, domain)))),
      issued: null,
    };
    if (certNeeded) {
      const coverage = await probeCoverage(ssh);
      if (!(await issueAndDeploy(ssh, input.domains, challenge, probe, coverage, steps, others, certChange))) {
        return { steps: steps.steps };
      }
    } else {
      await steps.push({
        label: msgid('Zertifikat unverändert'),
        ok: true,
        detail: msgid('Die Domains sind dieselben geblieben, es wurde keins beantragt.'),
      });
    }

    await steps.phase('checking');
    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await steps.push({
        label: msgid('Neue Konfiguration prüfen'),
        ok: false,
        detail: `${staged.detail}. Es wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.`,
      });
      return { steps: steps.steps };
    }
    await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

    await steps.phase('installing');
    if (!(await installAndReload(ssh, probe.digest, steps))) return { steps: steps.steps };
    await noteWildcardLocks(probe.raw, nextConfig, steps, { from: oldId, to: input.id });

    /* ── Das alte Zertifikat, falls die Hauptdomain gewechselt hat oder ein Name darin wegfiel ──
     *
     * Erst hier: die neue Konfiguration läuft bereits, das alte PEM wird von
     * niemandem mehr gebraucht. Vorher gelöscht wäre es der Fall, in dem der
     * Reload scheitert und das Rollback auf eine Datei zeigt, die es nicht mehr
     * gibt. */
    if (certNeeded) {
      const acmeNow = readCertificates();
      const issuedNow = certChange.issued?.toLowerCase() ?? null;
      const superseded = acmeNow.filter((cert) => {
        const name = cert.mainDomain.toLowerCase();
        if (name === issuedNow) return false;
        return (mainChanged && name === oldMain?.toLowerCase()) || (cert.createdAt !== null && carriesName(cert, certChange.stale));
      });
      const uploadedNow = await probeUploaded(ssh, acmeNow);
      if (mainChanged && oldMain && uploadedNow.some((entry) => entry.file === pemFileName(oldMain))) {
        await steps.phase('cleanup');
        await steps.push({
          label: msgid('Hochgeladenes Zertifikat bleibt stehen'),
          ok: true,
          detail: `${pemFileName(oldMain)} wird unter Zertifikate entfernt, nicht mit dem Ziel.`,
        });
      }

      for (const old of superseded) {
        if (uploadedNow.some((entry) => entry.file === pemFileName(old.mainDomain))) continue;
        await steps.phase('cleanup');
        // Dieselbe Frage wie beim Löschen: am alten können noch andere Ziele hängen. Trägt es einen
        // Namen, den es nicht mehr gibt, zählt nur, wer ohne es keines mehr hätte: seine nächste
        // Erneuerung scheiterte an diesem Namen.
        const rest = [
          ...acmeNow.filter((cert) => cert.createdAt !== null && !superseded.includes(cert)),
          ...uploadedCoverage(uploadedNow, Date.now()),
        ];
        const sharedWith = carriesName(old, certChange.stale)
          ? strandedServices(old.domains, services, rest)
          : certificateUsers(old, issuedNow ? others : services);
        if (sharedWith.length > 0) {
          await steps.push({
            label: msgid('Altes Zertifikat bleibt stehen'),
            ok: true,
            detail: `${old.mainDomain} deckt auch ${sharedWith.map((s) => s.id).join(', ')} ab.`,
          });
          continue;
        }
        // Die Liste der Client-Zertifikate kann diese Datei noch nennen.
        derived.settled = false;
        await sshExec(ssh, buildCommand(['rm', '-f', '--', pemPath(old.mainDomain)]), SHORT_MS).catch(() => null);
        await dropCertificate(old, steps);
      }
    }

    return { steps: steps.steps, released };
  });
}

/* ── Vorabprüfung ──
 *
 * Was sich ohne einen einzigen Schreibvorgang beantworten lässt: gibt es die
 * Maschine, ist die Konfiguration lesbar, ist die Dienst-ID frei, gehört die
 * Domain schon jemand anderem, lässt sich der Eintrag überhaupt bearbeiten.
 *
 * Diese Fragen bleiben synchron, obwohl der Vorgang selbst abgekoppelt läuft.
 * Ein Formular, das sich schließt und eine Minute später in der Historie einen
 * Fehlschlag „Dienst-ID bereits vergeben" hinterlässt, hat die Eingabe
 * weggeworfen, statt sie zu bemängeln — und der Benutzer tippt sie neu, statt
 * das eine Feld zu ändern.
 *
 * Der Preis ist eine zweite Runde je Vorgang: der Lauf probt gleich noch
 * einmal, und zwar innerhalb des Locks. Anders geht es nicht ehrlich — zwischen
 * Prüfung und Ausführung kann sich die Datei ändern, und die Antwort auf diese
 * Frage darf nicht aus einer Momentaufnahme von vorhin kommen.
 */

/** Ohne erkennbares Schema kein Entfernen, und keines, wenn eine Regel von Hand daran hängt, die andere Ziele schützt. */
function serviceNotRemovable({ id, extras }: HaproxyService): Message {
  return extras.length > 0
    ? msg('„{id}“ lässt sich hier nicht entfernen. In der Konfiguration hängen von Hand geschriebene Zeilen daran: {extras}.', {
        id,
        extras: extras.join(', '),
      })
    : msg('„{id}“ wurde nicht über Strix angelegt und lässt sich hier nicht entfernen.', { id });
}

/** Ein Dienst, den das Formular nicht abbilden kann. */
export function serviceNotEditable(id: string, extras: string[]): Message {
  return extras.length > 0
    ? msg(
        '„{id}“ enthält von Hand ergänzte Einstellungen und lässt sich hier nicht bearbeiten: {extras}. Sie gingen beim Speichern verloren.',
        { id, extras: extras.join(', ') }
      )
    : msg('„{id}“ wurde von Hand geändert und lässt sich hier nicht bearbeiten.', { id });
}

export async function readableProbe(server: Server): Promise<ProxyProbe> {
  const probe = await probeProxy(server);
  if (!probe.configReadable) {
    throw new ApiError(
      msg('{file} ist nicht lesbar. Ob die Ersteinrichtung durchgelaufen ist, steht in der Übersicht.', {
        file: HAPROXY_CFG,
      })
    );
  }
  return probe;
}

/**
 * Das Ziel, über das die Oberfläche von Strix läuft, bleibt stehen
 * (`protected.ts`). 409 und nicht 400: an der Eingabe ist nichts falsch, der
 * Stand der Installation steht ihr entgegen.
 */
function assertSurfaceKept(refusal: string | Message | null): void {
  if (refusal) throw new ApiError(refusal, 409);
}

/** Wirft, wenn in dieser Datei ein anderes Ziel die Domain der Oberfläche durchreicht. */
function assertSurfaceNotPassed(text: string, protection: SurfaceProtection): void {
  const services = parseHaproxyConfig(text);
  assertSurfaceKept(refuseSurfacePassthrough(surfaceTarget(services, protection), text, services.flatMap((service) => service.domains)));
}

/**
 * Gibt die Eingabe zurück, wie sie geschrieben wird: kam sie ohne ID, trägt
 * sie jetzt die vergebene (`assignServiceId`). Mit ihr startet der Aufrufer
 * den Lauf.
 */
export async function precheckCreate(
  server: Server,
  input: CreateServiceInput,
  challenge: ChallengeChoice,
  /** Ohne Angabe keine Sperre der Gruppe der Oberfläche: nur die Einrichtung legt dort an. */
  protection?: SurfaceProtection
): Promise<CreateServiceInput> {
  const probe = await readableProbe(server);
  if (protection && !input.portalPage) {
    assertSurfaceKept(refuseSurfaceScopeEntry(surfaceTarget(probe.services, protection), input.scope, null, null));
  }
  await assertIssuable(await getSSHConfig(server), probe, input.domains, challenge);
  assertLockSupported(server, probe, input);
  await assertUsersExist(input);
  assertTlsSupported(probe, input);
  await assertCasPresent(await getSSHConfig(server), input);
  await assertCountriesKnown(input);

  // Vergeben und vormerken ohne ein `await` dazwischen: sonst läse ein zweiter
  // Aufruf die Liste, bevor dieser sich eingetragen hat.
  const assigned =
    input.id === ''
      ? { ...input, id: assignServiceId(probe.raw, input, currentlyReserved()) }
      : input;
  assertNotReserved(input.id);
  // Wirft als HaproxyConfigError bei doppelter ID oder belegter Domain.
  const next = addService(probe.raw, assigned);
  assertNothingShadowed(probe.raw, next, assigned.id);
  assertSessionsIsolated(probe, next);
  syncEdge(next);
  if (input.id === '') reserveId(assigned.id);
  return assigned;
}

/**
 * Gibt den Dienst zurück, wie er JETZT dasteht — wie `precheckDelete`.
 *
 * Der Aufrufer braucht seine bisherigen Domains: die, die nach dem Speichern
 * nicht mehr dabei sind, verlieren ihren DNS-Eintrag. Nach dem Schreiben ließe
 * sich das nicht mehr feststellen.
 */
export async function precheckUpdate(
  server: Server,
  oldId: string,
  input: CreateServiceInput,
  challenge: ChallengeChoice,
  protection: SurfaceProtection
): Promise<HaproxyService> {
  const probe = await readableProbe(server);
  const current = probe.services.find((s) => s.id === oldId);
  if (!current) throw new ApiError(msg('Der Dienst "{id}" steht nicht in {file}.', { id: oldId, file: HAPROXY_CFG }), 404);
  const surface = surfaceTarget(probe.services, protection);
  assertSurfaceKept(
    refuseSurfaceUpdate(surface, oldId, input.domains, input.paused) ?? refuseSurfaceOptions(surface, oldId, input)
  );
  assertSurfaceKept(refuseSurfaceLockout(surface, oldId, input, protection.clientIp));
  if (surface?.serviceId === oldId && protection.caller) {
    assertSurfaceKept(countryLockout(countriesOf(input), protection.caller));
  }
  assertSurfaceKept(
    refuseSurfaceScopeEntry(surface, input.scope, oldId, current.scope)
  );
  if (!current.editable) {
    throw new ApiError(serviceNotEditable(oldId, current.extras));
  }
  if (certificateChanged(current.domains, input.domains)) {
    await assertIssuable(await getSSHConfig(server), probe, input.domains, challenge);
  }
  assertLockSupported(server, probe, input);
  await assertUsersExist(input);
  assertTlsSupported(probe, input);
  await assertCasPresent(await getSSHConfig(server), input);
  await assertCountriesKnown(input);
  const next = replaceService(probe.raw, oldId, input);
  assertNothingShadowed(probe.raw, next, input.id, oldId);
  assertSessionsIsolated(probe, next);
  assertSurfaceNotPassed(next, protection);
  syncEdge(next);
  return current;
}

/* ── Ein Zertifikat ohne Ziel ──
 *
 * Der Fall ist die Wildcard aus der Einrichtung: `*.example.org` wird einmal
 * ausgestellt, und jedes Ziel darunter findet es danach vor
 * (`findCertificateFor`), statt ein eigenes zu beantragen. Es ist derselbe
 * Antrag wie beim Anlegen eines Ziels, nur ohne die Konfiguration: `haproxy.cfg`
 * nennt kein einzelnes Zertifikat, HAProxy lädt das Verzeichnis.
 *
 * Abgeräumt wird es wie jedes andere: es bleibt, solange ein Ziel es braucht.
 * Braucht es keines, steht es auf der Zertifikatsseite mit leerer Spalte
 * „Benutzt von".
 */

function validateCertificateDomains(domains: string[]): Message | null {
  if (domains.length === 0) return msg('Mindestens eine Domain wird benötigt.');
  for (const domain of domains) {
    if (!isValidDomain(domain)) return msg('"{domain}" ist keine gültige Domain.', { domain });
  }
  return null;
}

export async function precheckCertificate(
  server: Server,
  domains: string[],
  challenge: ChallengeChoice
): Promise<void> {
  const invalid = validateCertificateDomains(domains);
  if (invalid) throw new ApiError(invalid);
  const probe = await readableProbe(server);
  await assertIssuable(await getSSHConfig(server), probe, domains, challenge);
}

export async function issueCertificate(
  server: Server,
  domains: string[],
  challenge: ChallengeChoice,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  const invalid = validateCertificateDomains(domains);
  if (invalid) throw new ApiError(invalid);

  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    await assertIssuable(ssh, probe, domains, challenge);

    await steps.phase('certificate');
    await issueAndDeploy(ssh, domains, challenge, probe, await probeCoverage(ssh), steps, probe.services);
    return { steps: steps.steps };
  });
}

/* ── Hochgeladene Zertifikate ──
 *
 * Synchron und ohne Lauf-Zeile, wie die DNS-Zugangsdaten: es wird nichts
 * beantragt, der Vorgang ist in Sekunden durch. Der wichtigere Grund ist der
 * Schlüssel. Ein Lauf trägt seine Angaben in `haproxy_runs`, bis er startet;
 * der private Schlüssel stünde dann in der Datenbank. So geht er aus der
 * Anfrage über stdin in die Datei und nirgends sonst hin.
 *
 * Dieselben Riegel wie an `haproxy.cfg`: der Lock gegen Strix selbst, die
 * bisherige Datei neben dem Verzeichnis als Rückweg, `haproxy -c` vor dem
 * Neuladen, und ein Neuladen, das scheitert, spielt den alten Stand zurück.
 *
 * Die Zwischendateien liegen in `/etc/haproxy` und nicht in
 * `/etc/haproxy/certs`: HAProxy lädt das Verzeichnis als Ganzes, jede Datei
 * darin wäre beim nächsten Neuladen ein Zertifikat, auch eine halbe. */

const UPLOAD_STAGING = '/etc/haproxy/strix-upload.pem.strix-new';
const UPLOAD_PREVIOUS = '/etc/haproxy/strix-upload.pem.strix-previous';
const UPLOAD_OLD = '/etc/haproxy/strix-upload-old.pem.strix-previous';

/** Die Dienste, die nach dem Wegnehmen dieses Zertifikats ohne eines dastünden. */
function strandedServices(
  domains: string[],
  services: HaproxyService[],
  others: AcmeCertificate[]
): { id: string; domains: string[] }[] {
  return services
    .map((service) => ({
      id: service.id,
      domains: service.domains.filter(
        (domain) =>
          domains.some((p) => certCovers(p, domain)) &&
          !others.some((cert) => cert.domains.some((p) => certCovers(p, domain)))
      ),
    }))
    .filter((entry) => entry.domains.length > 0);
}

/** Prüfen und neu laden; scheitert eins davon, kommt `restore` und ein zweites Neuladen. `null`: es hat geklappt. */
export async function reloadOrRestore(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  restore: () => Promise<void>
): Promise<{ stage: 'check' | 'reload'; detail: string } | null> {
  const check = await checkProxy(ssh);
  if (check.code !== 0) {
    await restore();
    return { stage: 'check', detail: tail(check.stderr || check.stdout) };
  }
  const reload = await reloadProxy(ssh, true);
  if (reload.code !== 0) {
    await restore();
    await reloadProxy(ssh);
    return { stage: 'reload', detail: tail(reload.stderr || reload.stdout) };
  }
  return null;
}

async function checkAndReload(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  restore: () => Promise<void>
): Promise<void> {
  const failed = await reloadOrRestore(ssh, restore);
  if (!failed) return;
  throw new ApiError(
    failed.stage === 'check'
      ? msg('HAProxy nimmt die Zertifikate so nicht an. Es wurde nichts geändert: {detail}', { detail: failed.detail })
      : msg('HAProxy ließ sich nicht neu laden. Der vorherige Stand ist zurückgespielt: {detail}', { detail: failed.detail })
  );
}

/**
 * Ein geprüftes Zertifikat (`inspectUpload`) nach `/etc/haproxy/certs` legen
 * und HAProxy neu laden.
 *
 * `replace` ist die Datei, die es ersetzt. Ohne sie wird eine vorhandene Datei
 * gleichen Namens nicht überschrieben: wer ersetzen will, sagt das. Was die
 * bisherige Datei abgedeckt hat und ein Ziel braucht, muss das neue auch
 * abdecken, sonst stünde dieses Ziel nach dem Neuladen ohne Zertifikat da.
 */
export async function uploadCertificate(
  server: Server,
  upload: InspectedUpload,
  replace: string | null
): Promise<void> {
  await withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const acme = readCertificates();
    const uploaded = await probeUploaded(ssh, acme);

    if (acme.some((cert) => cert.createdAt !== null && pemFileName(cert.mainDomain) === upload.file)) {
      throw new ApiError(
        msg(
          'Für {domain} erneuert Strix schon ein eigenes Zertifikat. Ein hochgeladenes an seiner Stelle überschriebe die nächste Erneuerung.',
          { domain: upload.mainDomain }
        ),
        409
      );
    }

    const previous = replace ? uploaded.find((cert) => cert.file === replace) : null;
    if (replace && !previous) {
      throw new ApiError(msg('Das Zertifikat {file} ist kein hochgeladenes. Ersetzt werden können nur hochgeladene.', { file: replace }), 404);
    }
    const sameName = uploaded.find((cert) => cert.file === upload.file);
    if (sameName && sameName.file !== replace) {
      throw new ApiError(
        msg('Für diese Domain gibt es schon ein hochgeladenes Zertifikat. Ersetzen Sie es in der Liste.', { file: upload.file }),
        409
      );
    }

    if (previous) {
      const others = [
        ...acme.filter((cert) => cert.createdAt !== null),
        ...uploadedCoverage(
          uploaded.filter((cert) => cert.file !== previous.file),
          Date.now()
        ),
        { mainDomain: upload.mainDomain, domains: upload.domains, keyLength: null, createdAt: upload.notBefore, renewAt: null },
      ];
      const stranded = strandedServices(previous.domains, probe.services, others);
      if (stranded.length > 0) {
        throw new ApiError(
          msg('Das neue Zertifikat deckt nicht ab, was das bisherige für diese Ziele abgedeckt hat: {list}.', {
            list: stranded.map((entry) => `${entry.id} (${entry.domains.join(', ')})`).join('; '),
          }),
          409
        );
      }
    }

    const target = `${HAPROXY_CERT_DIR}/${upload.file}`;
    const write = await sshExec(
      ssh,
      withStdin(['sh', '-c', 'umask 077 && cat > "$1"', 'sh', UPLOAD_STAGING], upload.pem),
      SHORT_MS
    );
    if (write.code !== 0) {
      throw new ApiError(msg('Das Zertifikat ließ sich nicht ablegen: {detail}', { detail: tail(write.stderr || write.stdout) }));
    }

    // Der bisherige Stand liegt neben dem Verzeichnis, nicht darin.
    const hadTarget =
      (await sshExec(
        ssh,
        `test -f ${shellEscape(target)} && cp -a ${shellEscape(target)} ${shellEscape(UPLOAD_PREVIOUS)} && echo ja`,
        SHORT_MS
      )).stdout.trim() === 'ja';
    const oldFile = previous && previous.file !== upload.file ? `${HAPROXY_CERT_DIR}/${previous.file}` : null;
    if (oldFile) {
      await sshExec(ssh, buildCommand(['mv', oldFile, UPLOAD_OLD]), SHORT_MS);
    }

    const restore = async () => {
      await sshExec(
        ssh,
        hadTarget
          ? `cat ${shellEscape(UPLOAD_PREVIOUS)} > ${shellEscape(target)}`
          : buildCommand(['rm', '-f', '--', target]),
        SHORT_MS
      ).catch(() => null);
      if (oldFile) await sshExec(ssh, buildCommand(['mv', UPLOAD_OLD, oldFile]), SHORT_MS).catch(() => null);
    };

    // `cat >` und nicht `cp`: eine vorhandene Datei behält ihren Inode, eine neue
    // entsteht unter `umask 077`. `chmod` danach, falls die alte offener stand.
    const install = await tryExec(
      ssh,
      `umask 077 && cat ${shellEscape(UPLOAD_STAGING)} > ${shellEscape(target)} && chmod 600 ${shellEscape(target)}`,
      SHORT_MS
    );
    if (install.code !== 0) {
      await restore();
      await sshExec(ssh, buildCommand(['rm', '-f', '--', UPLOAD_STAGING]), SHORT_MS).catch(() => null);
      throw new ApiError(msg('Das Zertifikat ließ sich nicht einsetzen: {detail}', { detail: tail(install.stderr || install.stdout) }));
    }

    await sshExec(ssh, buildCommand(['rm', '-f', '--', UPLOAD_STAGING]), SHORT_MS).catch(() => null);
    // Scheitert es, bleiben die Sicherungen liegen: sie sind dann der einzige Rückweg von Hand.
    await checkAndReload(ssh, restore);
    await sshExec(ssh, buildCommand(['rm', '-f', '--', UPLOAD_PREVIOUS, UPLOAD_OLD]), SHORT_MS).catch(() => null);
  });
}

/**
 * Ein hochgeladenes Zertifikat entfernen. Nur, wenn kein Ziel es braucht:
 * gebraucht heißt, eine Domain eines Ziels deckt danach kein anderes
 * Zertifikat mehr ab. Sonst antwortete HAProxy dort mit dem Platzhalter.
 */
export async function removeUploadedCertificate(server: Server, file: string): Promise<UploadedCertificate> {
  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const acme = readCertificates();
    const uploaded = await probeUploaded(ssh, acme);
    const cert = uploaded.find((entry) => entry.file === file);
    if (!cert) {
      throw new ApiError(
        msg('{file} ist kein hochgeladenes Zertifikat. Zertifikate, die Strix ausgestellt hat, vergehen mit ihrem Ziel.', { file }),
        404
      );
    }

    const others = [
      ...acme.filter((entry) => entry.createdAt !== null),
      ...uploadedCoverage(
        uploaded.filter((entry) => entry.file !== file),
        Date.now()
      ),
    ];
    const stranded = strandedServices(cert.domains, probe.services, others);
    if (stranded.length > 0) {
      throw new ApiError(
        msg('Das Zertifikat wird noch gebraucht: {list}. Entfernen Sie zuerst die Ziele oder laden Sie ein anderes Zertifikat für sie hoch.', {
          list: stranded.map((entry) => `${entry.id} (${entry.domains.join(', ')})`).join('; '),
        }),
        409
      );
    }

    const path = `${HAPROXY_CERT_DIR}/${file}`;
    const move = await sshExec(ssh, buildCommand(['mv', path, UPLOAD_OLD]), SHORT_MS);
    if (move.code !== 0) {
      throw new ApiError(msg('Das Zertifikat ließ sich nicht entfernen: {detail}', { detail: tail(move.stderr || move.stdout) }));
    }
    await checkAndReload(ssh, async () => {
      await sshExec(ssh, buildCommand(['mv', UPLOAD_OLD, path]), SHORT_MS).catch(() => null);
    });
    await sshExec(ssh, buildCommand(['rm', '-f', '--', UPLOAD_OLD]), SHORT_MS).catch(() => null);
    return cert;
  });
}

/* ── Hinterlegte Zertifizierungsstellen (`backend-ca.ts`) ──
 *
 * Synchron und ohne Lauf, wie die hochgeladenen Zertifikate: es wird nichts
 * beantragt, der Vorgang dauert Sekunden. Dieselben Riegel wie dort: der Lock,
 * die bisherige Datei als Rückweg, `haproxy -c` vor dem Neuladen.
 *
 * Neu geladen wird nur, wenn `haproxy.cfg` die Datei nennt. HAProxy liest eine
 * `ca-file` beim Laden der Konfiguration: eine neue, die noch kein Ziel
 * benutzt, ändert nichts an dem, was läuft.
 */

/** Neben dem Ordner, nicht darin: was im Ordner liegt und `.pem` heißt, ist eine Zertifizierungsstelle. */
const CA_STAGING = '/etc/haproxy/strix-ca.pem.strix-new';
const CA_PREVIOUS = '/etc/haproxy/strix-ca.pem.strix-previous';

const CRL_STAGING = '/etc/haproxy/strix-ca.crl.strix-new';
const CRL_PREVIOUS = '/etc/haproxy/strix-ca.crl.strix-previous';

/** Die Sperrliste einer Stelle austauschen (`null`: entfernen). Zurück kommt der Rückweg. */
async function swapCrl(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  name: string,
  crl: string | null,
  had: boolean
): Promise<() => Promise<void>> {
  const target = caCrlFile(name);
  const restore = async () => {
    await sshExec(ssh, had ? `cat ${shellEscape(CRL_PREVIOUS)} > ${shellEscape(target)}` : buildCommand(['rm', '-f', '--', target]), SHORT_MS).catch(() => null);
  };
  const failed = (res: SSHExecResult) => new ApiError(msg('Die Sperrliste ließ sich nicht einsetzen: {detail}', { detail: tail(res.stderr || res.stdout) }));
  if (had) {
    const keep = await tryExec(ssh, buildCommand(['cp', '-a', '--', target, CRL_PREVIOUS]), SHORT_MS);
    if (keep.code !== 0) throw failed(keep);
  }
  if (crl === null) {
    await sshExec(ssh, buildCommand(['rm', '-f', '--', target]), SHORT_MS);
    return restore;
  }
  const write = await tryExec(ssh, withStdin(['sh', '-c', 'mkdir -p "$2" && umask 022 && cat > "$1"', 'sh', CRL_STAGING, BACKEND_CA_DIR], crl), SHORT_MS);
  const install =
    write.code === 0
      ? await tryExec(ssh, `cat ${shellEscape(CRL_STAGING)} > ${shellEscape(target)} && chmod 644 ${shellEscape(target)}`, SHORT_MS)
      : write;
  await sshExec(ssh, buildCommand(['rm', '-f', '--', CRL_STAGING]), SHORT_MS).catch(() => null);
  if (install.code !== 0) {
    await restore();
    throw failed(install);
  }
  return restore;
}

/** Der Inhalt einer Datei im Ordner der Zertifizierungsstellen. */
async function readCaText(ssh: Awaited<ReturnType<typeof getSSHConfig>>, file: string): Promise<string> {
  const res = await tryExec(ssh, buildCommand(['cat', file]), SHORT_MS);
  if (res.code !== 0) throw new ApiError(msg('{file} ist nicht lesbar.', { file }));
  return res.stdout;
}

/**
 * Nur die Sperrliste einer hinterlegten Stelle ersetzen oder entfernen. Geprüft wird sie gegen die Zertifikate,
 * die daliegen (`inspectCaCrl`).
 */
export async function saveCaCrl(
  server: Server,
  name: string,
  crl: string | null
): Promise<{ ca: BackendCa; reloaded: boolean; usedBy: string[] }> {
  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const ca = (await probeCas(ssh))?.find((entry) => entry.name === name);
    if (!ca) throw new ApiError(msg('Eine Zertifizierungsstelle mit dem Namen {name} ist nicht hinterlegt.', { name }), 404);
    const checked = crl === null ? null : inspectCaCrl(crl, await readCaText(ssh, ca.file), Date.now());
    if (checked && !checked.ok) throw new ApiError(checked.message);

    const restore = await swapCrl(ssh, name, checked?.pem ?? null, ca.crl !== null);
    const used = usesClientCerts(probe.raw) && caReferenced(name, probe.raw);
    if (used) await checkAndReload(ssh, restore);
    await sshExec(ssh, buildCommand(['rm', '-f', '--', CRL_PREVIOUS]), SHORT_MS).catch(() => null);
    return {
      ca: { ...ca, crl: checked ? { file: caCrlFile(name), info: checked.info } : null },
      reloaded: used,
      usedBy: probe.services.filter((service) => service.clientCert?.ca === name).map((service) => service.id),
    };
  });
}

async function probeCas(ssh: Awaited<ReturnType<typeof getSSHConfig>>): Promise<BackendCa[] | null> {
  const res = await sshExec(ssh, caListingCommand(BACKEND_CA_DIR), SHORT_MS).catch(() => null);
  return res && res.code === 0 ? listedCas(parsePemListing(res.stdout)) : null;
}

/** Die hinterlegten Zertifizierungsstellen. `null` heißt: nicht lesbar, nicht „keine". */
export async function readBackendCas(server: Server): Promise<BackendCa[] | null> {
  return probeCas(await getSSHConfig(server));
}

/**
 * Eine geprüfte Zertifizierungsstelle (`inspectCaUpload`) hinterlegen oder eine
 * hinterlegte ersetzen.
 *
 * Ersetzt wird nur ausdrücklich: ohne `replace` wird eine vorhandene Datei
 * gleichen Namens nicht überschrieben. Der Name ist das, was die Ziele nennen,
 * und wer unter einem vergebenen Namen eine andere CA ablegt, ändert, wem
 * diese Ziele vertrauen.
 */
export async function uploadBackendCa(
  server: Server,
  upload: InspectedCa,
  replace: boolean
): Promise<{ reloaded: boolean; usedBy: string[] }> {
  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const existing = await probeCas(ssh);
    if (existing === null) {
      throw new ApiError(msg('Der Ordner der Zertifizierungsstellen ({dir}) ist nicht lesbar.', { dir: BACKEND_CA_DIR }));
    }
    const present = existing.some((ca) => ca.name === upload.name);
    if (present && !replace) {
      throw new ApiError(
        msg('Unter dem Namen {name} gibt es schon eine Zertifizierungsstelle. Ersetzen Sie sie in der Liste.', {
          name: upload.name,
        }),
        409
      );
    }
    if (!present && replace) {
      throw new ApiError(msg('Eine Zertifizierungsstelle mit dem Namen {name} ist nicht hinterlegt.', { name: upload.name }), 404);
    }

    // Mit einer Sperrliste, die nicht zur neuen Stelle gehört, lehnte HAProxy jedes Client-Zertifikat ab.
    const hadCrl = existing.find((ca) => ca.name === upload.name)?.crl ?? null;
    if (hadCrl && upload.crl === undefined) {
      const fits = inspectCaCrl(await readCaText(ssh, hadCrl.file), upload.pem, 0);
      if (!fits.ok) {
        throw new ApiError(
          msg('Die hinterlegte Sperrliste gehört nicht zur neuen Zertifizierungsstelle. Fügen Sie die passende mit ein, oder entfernen Sie die alte zuerst.'),
          409
        );
      }
    }

    const target = upload.file;
    const write = await sshExec(
      ssh,
      withStdin(['sh', '-c', 'mkdir -p "$2" && umask 022 && cat > "$1"', 'sh', CA_STAGING, BACKEND_CA_DIR], upload.pem),
      SHORT_MS
    );
    if (write.code !== 0) {
      throw new ApiError(
        msg('Die Zertifizierungsstelle ließ sich nicht ablegen: {detail}', { detail: tail(write.stderr || write.stdout) })
      );
    }

    if (present) {
      const keep = await sshExec(ssh, buildCommand(['cp', '-a', '--', target, CA_PREVIOUS]), SHORT_MS);
      if (keep.code !== 0) {
        await sshExec(ssh, buildCommand(['rm', '-f', '--', CA_STAGING]), SHORT_MS).catch(() => null);
        throw new ApiError(
          msg('Die bisherige Datei ließ sich nicht sichern. Es wurde nichts geändert: {detail}', {
            detail: tail(keep.stderr || keep.stdout),
          })
        );
      }
    }
    let restoreCrl = async () => {};
    const restore = async () => {
      await restoreCrl();
      await sshExec(
        ssh,
        present ? `cat ${shellEscape(CA_PREVIOUS)} > ${shellEscape(target)}` : buildCommand(['rm', '-f', '--', target]),
        SHORT_MS
      ).catch(() => null);
    };

    // 644: in der Datei stehen nur Zertifikate, und HAProxy liest sie als der Benutzer, als der es startet.
    const install = await tryExec(
      ssh,
      `cat ${shellEscape(CA_STAGING)} > ${shellEscape(target)} && chmod 644 ${shellEscape(target)}`,
      SHORT_MS
    );
    await sshExec(ssh, buildCommand(['rm', '-f', '--', CA_STAGING]), SHORT_MS).catch(() => null);
    if (install.code !== 0) {
      await restore();
      throw new ApiError(
        msg('Die Zertifizierungsstelle ließ sich nicht einsetzen: {detail}', { detail: tail(install.stderr || install.stdout) })
      );
    }

    if (upload.crl !== undefined) {
      restoreCrl = await swapCrl(ssh, upload.name, upload.crl, hadCrl !== null).catch(async (err: unknown) => {
        await restore();
        throw err;
      });
    }

    const referenced = caReferenced(upload.name, probe.raw);
    // Scheitert es, bleibt die Sicherung liegen: sie ist dann der einzige Rückweg von Hand.
    if (referenced) await checkAndReload(ssh, restore);
    await sshExec(ssh, buildCommand(['rm', '-f', '--', CA_PREVIOUS, CRL_PREVIOUS]), SHORT_MS).catch(() => null);
    return { reloaded: referenced, usedBy: caUsers(upload.name, probe.services).map((service) => service.id) };
  });
}

/**
 * Eine hinterlegte Zertifizierungsstelle entfernen. Nur, wenn `haproxy.cfg`
 * sie nirgends nennt: mit einer `ca-file`, die fehlt, lädt HAProxy die
 * Konfiguration nicht mehr, und das fiele beim nächsten Neuladen auf, nicht
 * heute. Geprüft wird im Lock und an der Datei, nicht an der Liste der Seite.
 */
export async function removeBackendCa(server: Server, name: string): Promise<BackendCa> {
  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const existing = await probeCas(ssh);
    const ca = existing?.find((entry) => entry.name === name);
    if (!ca) {
      throw new ApiError(msg('Eine Zertifizierungsstelle mit dem Namen {name} ist nicht hinterlegt.', { name }), 404);
    }

    if (caReferenced(name, probe.raw)) {
      const users = caUsers(name, probe.services).map((service) => service.id);
      throw new ApiError(
        users.length > 0
          ? msg(
              'Die Zertifizierungsstelle {name} wird noch benutzt: {list}. Stellen Sie diese Ziele zuerst auf eine andere Prüfung um.',
              { name, list: users.join(', ') }
            )
          : msg('Die Zertifizierungsstelle {name} steht noch in {file}, in einer Zeile, die Strix nicht geschrieben hat.', {
              name,
              file: HAPROXY_CFG,
            }),
        409
      );
    }

    const remove = await sshExec(ssh, buildCommand(['rm', '-f', '--', ca.file, ...(ca.crl ? [ca.crl.file] : [])]), SHORT_MS);
    if (remove.code !== 0) {
      throw new ApiError(
        msg('Die Zertifizierungsstelle ließ sich nicht entfernen: {detail}', { detail: tail(remove.stderr || remove.stdout) })
      );
    }
    return ca;
  });
}

/** Wohin die PEM-Datei eines Zertifikats beim Löschen bis zum Neuladen geht: neben das Verzeichnis, nicht hinein. */
const ACME_OLD = '/etc/haproxy/strix-acme-old.pem.strix-previous';
const CERT_STAGING = '/etc/haproxy/strix-acme.pem.strix-new';
const CERT_PREVIOUS = '/etc/haproxy/strix-acme-old.pem';

/** Was `removeAcmeCertificate` getan hat, für Protokoll und Meldung. */
export interface AcmeRemoval {
  certificate: AcmeCertificate;
  /** Ob eine PEM-Datei dazu im Verzeichnis lag und HAProxy dafür neu geladen hat. */
  reloaded: boolean;
}

/**
 * Ein ausgestelltes Zertifikat löschen, das niemand mehr hält
 * (`certificateKeepers`): ausgestellt und unbenutzt, ausgestellt und nie
 * ausgerollt, oder ein Antrag, der nie durchkam.
 *
 * Geprüft wird hier, im Lock, und nicht in der Oberfläche: die Seite zeigt den
 * Stand vom letzten Takt, und dazwischen kann ein Ziel angelegt worden sein,
 * das genau dieses Zertifikat gefunden hat (`findCertificateFor`).
 *
 * Erst die Datei, dann der Eintrag: die Datei lässt sich zurücklegen, wenn `haproxy -c`
 * oder das Neuladen scheitert.
 */
export async function removeAcmeCertificate(server: Server, mainDomain: string): Promise<AcmeRemoval> {
  return withProxyLock(server.$id, async () => {
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const acme = readCertificates();
    const listing = await probeListing(ssh);
    const uploaded = listing ? uploadedCertificates(listing, acme) : [];
    const deployed = listing ? listing.map((entry) => entry.file) : null;

    const wanted = mainDomain.toLowerCase();
    const cert = acme.find((entry) => entry.mainDomain.toLowerCase() === wanted);
    if (!cert) throw new ApiError(msg('Für {domain} gibt es kein ausgestelltes Zertifikat.', { domain: mainDomain }), 404);
    if (!isValidDomain(cert.mainDomain)) throw new ApiError(msg('"{domain}" ist keine gültige Domain.', { domain: cert.mainDomain }));

    const keepers = certificateKeepers(cert, servedFiles(acme, uploaded, deployed), probe.services);
    if (keepers.length > 0) {
      throw new ApiError(
        msg('Das Zertifikat für {domain} wird noch gebraucht: {list}. Es bleibt stehen, solange ein Ziel darunter liegt.', {
          domain: cert.mainDomain,
          list: keepers.map((service) => service.id).join(', '),
        }),
        409
      );
    }

    /* Die Datei gehört nur dazu, wenn ausgestellt wurde. Unter dem Namen
     * eines nie ausgestellten Antrags liegt höchstens ein hochgeladenes
     * Zertifikat, und das bleibt. Ob sie da ist, sagt `test -f` und nicht
     * `deployed`: das Verzeichnis kann unlesbar gewesen sein. */
    const path = pemPath(cert.mainDomain);
    let reloaded = false;
    if (cert.createdAt !== null) {
      const move = await sshExec(
        ssh,
        `${buildCommand(['test', '-f', path])} && ${buildCommand(['mv', path, ACME_OLD])} && echo ja`,
        SHORT_MS
      );
      if (move.stdout.trim() === 'ja') {
        await checkAndReload(ssh, async () => {
          await sshExec(ssh, buildCommand(['mv', ACME_OLD, path]), SHORT_MS).catch(() => null);
        });
        await sshExec(ssh, buildCommand(['rm', '-f', '--', ACME_OLD]), SHORT_MS).catch(() => null);
        reloaded = true;
      }
    }

    forgetCertificate(cert.mainDomain, cert.keyLength);
    return { certificate: cert, reloaded };
  });
}

/* ── TCP-Weiterleitungen ──
 *
 * Derselbe Weg wie bei einem Dienst — Lock, Prüfsumme, `haproxy -c`, Backup,
 * `cp`, Reload —, nur ohne den Zertifikatsschritt: eine TCP-Weiterleitung hat
 * keine Domain, über die sich eine Challenge führen ließe, und was durch den
 * Port geht, entschlüsselt dieser Proxy gar nicht.
 *
 * Der Schritt, der bei einem Dienst fehlt, ist dafür der Port. Er ist die
 * einzige Stelle im ganzen Modul, an der die Prüfung `haproxy -c` nicht
 * ausreicht — sie liest die Datei, sie bindet keine Sockets.
 */

/** Prüfen, einsetzen, neu laden — der Teil, der bei allen drei Stream-Vorgängen
 *  Wort für Wort derselbe ist. */
async function writeStreamConfig(
  nextConfig: string,
  probeDigest: string | null,
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  steps: StepLog
): Promise<ProvisionResult> {
  await steps.phase('checking');
  const staged = await stageAndCheck(ssh, nextConfig);
  if (!staged.ok) {
    await steps.push({
      label: msgid('Neue Konfiguration prüfen'),
      ok: false,
      detail: `${staged.detail}. Es wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.`,
    });
    return { steps: steps.steps };
  }
  await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

  await steps.phase('installing');
  await installAndReload(ssh, probeDigest, steps);
  return { steps: steps.steps };
}

export async function createStream(
  server: Server,
  input: CreateStreamInput,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }

    // Wirft bei belegtem Namen oder belegtem Port — innerhalb des Locks noch
    // einmal, denn die Antwort darf nicht aus der Momentaufnahme der
    // Vorabprüfung kommen.
    const nextConfig = inRealPorts(probe.raw, (text) => addStream(text, input));
    // Port 443 hält HAProxy selbst, für alle Domains zusammen.
    if (!input.domains?.length) {
      await assertPortFree(ssh, probe.raw, input.port, server.name);
      await steps.push({
        label: `Port ${input.port} ist frei`,
        ok: true,
        detail: msgid('Weder in der Konfiguration noch auf diesem Server hält ihn jemand.'),
      });
    }

    return writeStreamConfig(nextConfig, probe.digest, ssh, steps);
  }).finally(() => reservedIds.delete(input.id));
}

export async function updateStream(
  server: Server,
  oldId: string,
  given: CreateStreamInput,
  reporter?: ProvisionReporter,
  /** Wie bei `updateService`. */
  resolve?: (current: HaproxyStream) => CreateStreamInput
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }

    const current = probe.streams.find((s) => s.id === oldId);
    if (!current) {
      throw new ApiError(msg('Die TCP-Weiterleitung "{id}" steht nicht in {file}.', { id: oldId, file: HAPROXY_CFG }), 404);
    }
    if (!current.editable) throw new ApiError(streamNotEditable(current));
    const input = resolve ? resolve(current) : given;

    // EIN Text, EIN `haproxy -c`, EIN Reload. Zwei Vorgänge wären eine Lücke,
    // in der der Port nicht bedient wird — bei einer Datenbankverbindung heißt
    // das abgebrochene Sitzungen und nicht eine langsame Seite.
    const nextConfig = inRealPorts(probe.raw, (text) => replaceStream(text, oldId, input));
    if (input.port !== current.port) {
      await assertPortFree(ssh, probe.raw, input.port, server.name);
    }

    return writeStreamConfig(nextConfig, probe.digest, ssh, steps);
  });
}

export async function deleteStream(
  server: Server,
  id: string,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }

    const current = probe.streams.find((s) => s.id === id);
    if (!current) {
      throw new ApiError(msg('Die TCP-Weiterleitung "{id}" steht nicht in {file}.', { id, file: HAPROXY_CFG }), 404);
    }
    if (!current.removable) throw new ApiError(notRemovable(current));

    return writeStreamConfig(inRealPorts(probe.raw, (text) => removeStream(text, id)), probe.digest, ssh, steps);
  });
}

export function streamNotEditable(stream: HaproxyStream): Message {
  return stream.extras.length > 0
    ? msg(
        '„{id}“ enthält von Hand ergänzte Einstellungen und lässt sich hier nicht bearbeiten: {extras}. Sie gingen beim Speichern verloren.',
        { id: stream.id, extras: stream.extras.join(', ') }
      )
    : msg('„{id}“ wurde von Hand geändert und lässt sich hier nicht bearbeiten.', { id: stream.id });
}

function notRemovable(stream: HaproxyStream): Message {
  return msg(
    '„{id}“ wurde nicht über Strix angelegt und lässt sich hier nicht entfernen.',
    { id: stream.id }
  );
}

/** Wie `precheckCreate`: ohne Kennung gekommen, trägt die Eingabe danach die
 *  vergebene (`assignStreamId`). */
export async function precheckStreamCreate(
  server: Server,
  input: CreateStreamInput,
  protection?: SurfaceProtection
): Promise<CreateStreamInput> {
  const probe = await readableProbe(server);
  if (protection) {
    assertSurfaceKept(refuseSurfaceScopeEntry(surfaceTarget(probe.services, protection), input.scope, null, null));
  }
  const assigned =
    input.id === ''
      ? { ...input, id: assignStreamId(probe.raw, input.port, currentlyReserved(), input.domains) }
      : input;
  assertNotReserved(input.id);
  await assertCountriesKnown(input);
  // Wirft als HaproxyConfigError bei belegtem Namen oder belegtem Port.
  const next = addStream(fromTrialPorts(probe.raw), assigned);
  if (protection) assertSurfaceNotPassed(next, protection);
  syncEdge(next);
  if (input.id === '') reserveId(assigned.id);
  try {
    if (!input.domains?.length) await assertPortFree(await getSSHConfig(server), probe.raw, input.port, server.name);
  } catch (err) {
    if (input.id === '') reservedIds.delete(assigned.id);
    throw err;
  }
  return assigned;
}

/** Gibt die Weiterleitung zurück, wie sie JETZT dasteht — der Aufrufer braucht
 *  ihren bisherigen Port für die Historie. */
export async function precheckStreamUpdate(
  server: Server,
  oldId: string,
  input: CreateStreamInput,
  protection?: SurfaceProtection
): Promise<HaproxyStream> {
  const probe = await readableProbe(server);
  const current = probe.streams.find((s) => s.id === oldId);
  if (!current) {
    throw new ApiError(msg('Die TCP-Weiterleitung "{id}" steht nicht in {file}.', { id: oldId, file: HAPROXY_CFG }), 404);
  }
  if (protection) {
    assertSurfaceKept(
      refuseSurfaceScopeEntry(surfaceTarget(probe.services, protection), input.scope, null, current.scope)
    );
  }
  if (!current.editable) throw new ApiError(streamNotEditable(current));
  await assertCountriesKnown(input);

  const next = replaceStream(fromTrialPorts(probe.raw), oldId, input);
  if (protection) assertSurfaceNotPassed(next, protection);
  syncEdge(next);
  if (input.port !== current.port) {
    await assertPortFree(await getSSHConfig(server), probe.raw, input.port, server.name);
  }
  return current;
}

export async function precheckStreamDelete(
  server: Server,
  id: string
): Promise<HaproxyStream> {
  const probe = await readableProbe(server);
  const stream = probe.streams.find((s) => s.id === id);
  if (!stream) {
    throw new ApiError(msg('Die TCP-Weiterleitung "{id}" steht nicht in {file}.', { id, file: HAPROXY_CFG }), 404);
  }
  if (!stream.removable) throw new ApiError(notRemovable(stream));
  return stream;
}

/**
 * Ob dieser Port auf DIESER Maschine noch frei ist — für das Formular, während
 * jemand tippt.
 *
 * Beantwortet wird die Frage zweimal: hier für die Eingabe und noch einmal im
 * Lauf innerhalb des Locks. Nur hier wäre sie eine Momentaufnahme von vorhin,
 * nur dort käme sie zu spät, um im Feld zu stehen.
 */
export async function checkStreamPort(
  server: Server,
  port: number,
  exclude?: string,
  // `reason` geht als Text in die Antwort. Die Route gibt `t` aus `getT()` mit,
  // ohne kommt er deutsch.
  translate: (message: Message) => string = germanText
): Promise<{ free: boolean; reason: string | null }> {
  const probe = await readableProbe(server);

  const inConfig = bindConflict(fromTrialPorts(probe.raw), port, exclude);
  if (inConfig) {
    return { free: false, reason: translate(msg('In der Konfiguration gebunden von "{name}".', { name: inConfig })) };
  }

  const listening = await probeListeningPorts(await getSSHConfig(server));
  if (listening === null) {
    // Unbekannt ist nicht frei. Der Vorgang läuft trotzdem weiter — was die
    // Datei hergibt, ist geprüft —, aber behauptet wird hier nichts.
    return {
      free: true,
      reason: translate(msg('Ob auf diesem Server etwas darauf lauscht, ließ sich nicht feststellen.')),
    };
  }
  if (listening.includes(port) && livePort(probe.raw, port) === port && !parseBindPorts(probe.raw).some((b) => b.port === port)) {
    return { free: false, reason: translate(msg('Auf diesem Server lauscht bereits ein anderer Dienst darauf.')) };
  }
  return { free: true, reason: null };
}

/* ── Globale Einstellungen ──
 *
 * Derselbe Vorgang wie bei einem Dienst, nur ohne Zertifikat: prüfen,
 * einsetzen, reloaden, bei einem Fehlschlag zurück. Er läuft über dasselbe Lock
 * und denselben Prüfsummenvergleich — die Datei ist dieselbe, und zwei
 * Schreiber darauf sind zwei Schreiber, egal welcher Teil sie ändert.
 */

/**
 * Was die Einstellungsseite braucht — in EINER Runde.
 *
 * Die DNS-Anbieter stehen mit drin, obwohl sie mit `haproxy.cfg` nichts zu tun
 * haben: sie kommen aus derselben Probe, die ohnehin läuft. Eine zweite Runde
 * für eine Frage, die die erste schon bezahlt hat, wäre verschenkt.
 */
export async function readGlobalSettings(
  server: Server
): Promise<{ settings: GlobalSettings; dnsHooks: string[] }> {
  const probe = await readableProbe(server);
  return { settings: parseGlobalSettings(probe.raw), dnsHooks: probe.dnsHooks };
}

export async function precheckSettings(
  server: Server,
  input: GlobalSettingsInput
): Promise<void> {
  const probe = await readableProbe(server);
  // Wirft als HaproxyConfigError bei fehlendem Marker oder einem von Hand
  // geänderten Block, bevor irgendetwas geschrieben wird.
  syncEdge(applyGlobalSettings(probe.raw, { ...input, shieldContext: await shieldContext() }), input.proxyProtocolFrom);
  await assertCountriesKnown(input.protection ?? {});
}

export async function updateGlobalSettings(
  server: Server,
  given: GlobalSettingsInput,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }
    // Ein Teil-Patch gilt gegen das, was JETZT in der Datei steht.
    let input = given;
    if (given.patch) {
      const resolved = readGlobalSettingsPatch(given.patch, parseGlobalSettings(probe.raw));
      if ('error' in resolved) throw new ApiError(resolved.error);
      const invalid = validateGlobalSettings(resolved);
      if (invalid) throw new ApiError(invalid);
      input = resolved;
    }

    const nextConfig = syncEdge(applyGlobalSettings(probe.raw, { ...input, shieldContext: await shieldContext() }), input.proxyProtocolFrom);
    if (nextConfig === probe.raw) {
      await steps.push({
        label: msgid('Keine Änderung'),
        ok: true,
        detail: msgid('Die Konfiguration steht bereits so da. Es wurde nichts geschrieben.'),
      });
      return { steps: steps.steps };
    }

    await steps.phase('checking');
    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await steps.push({
        label: msgid('Neue Konfiguration prüfen'),
        ok: false,
        detail: `${staged.detail}. Es wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.`,
      });
      return { steps: steps.steps };
    }
    await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

    await steps.phase('installing');
    await installAndReload(ssh, probe.digest, steps);
    return { steps: steps.steps };
  });
}

/**
 * Was Strix an der Datei selbst nachzieht, ohne dass jemand etwas ändert: die erlaubten Benutzer auf
 * den Stand der Konten und nach einem Update die Schutzregeln auf die heutige Fassung
 * (`site-access-refresh.ts`).
 */
export async function alignConfig(server: Server): Promise<ProvisionResult> {
  return withProxyLock(server.$id, async () => {
    const steps = new StepLog();
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const nextConfig = syncAccess(probe.raw, await accessContext());
    // Die Schutzregeln schreibt `prepareConfig` vor der Prüfung um.
    if (nextConfig === probe.raw && !shieldOutdated(probe.raw, FORMER_ADMIN_ACL)) return { steps: steps.steps };
    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await steps.push({ label: msgid('Neue Konfiguration prüfen'), ok: false, detail: staged.detail });
      return { steps: steps.steps };
    }
    await installAndReload(ssh, probe.digest, steps);
    return { steps: steps.steps };
  });
}

/* ── Abgleich mit der Grundkonfiguration ──
 *
 * Synchron wie die Fehlerseiten: kein Zertifikat, nur ein `haproxy -c` und ein
 * Reload. Geschrieben wird trotzdem über denselben Weg wie jeder andere
 * Vorgang an `haproxy.cfg` (Lock, Prüfsumme, Prüfen neben der gültigen Datei,
 * Backup, Reload, Rollback). Was verglichen wird, steht in
 * `base-config-diff.ts`. */

/** Die Optionen, mit denen `renderBaseConfig` diese Datei geschrieben hätte.
 *  IPv6 steht in der Datei, die Fehlerseiten legt `bootstrap.ts` für jeden
 *  Status an, den Strix kennt. */
export function baseConfigOptions(raw: string): BaseConfigOptions {
  return { ipv6: detectIpv6(raw), errorStatuses: errorPageStatuses() };
}

/** Der Abgleich und die Werte, die sich anpassen lassen. */
export interface BaseConfigState {
  diff: BaseConfigDiff;
  settings: BaseSetting[];
}

function baseConfigState(current: string): BaseConfigState {
  const raw = fromTrialPorts(current);
  const options = baseConfigOptions(raw);
  return { diff: diffBaseConfig(raw, options), settings: readBaseSettings(raw, options) };
}

export async function readBaseConfigState(server: Server): Promise<BaseConfigState> {
  return baseConfigState((await readableProbe(server)).raw);
}

/**
 * Die Grundkonfiguration ändern: ausgewählte Abweichungen übernehmen (`ids`) oder Werte setzen
 * (`values`). Zurück kommen die Schritte und der Stand, wie er DANACH aussieht.
 */
export async function updateBaseConfig(
  server: Server,
  change: { ids: string[] } | { values: BaseSettingsInput }
): Promise<{ steps: ProvisionStep[] } & BaseConfigState> {
  return withProxyLock(server.$id, async () => {
    const steps = new StepLog();
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const options = baseConfigOptions(probe.raw);

    let nextConfig: string;
    try {
      nextConfig = inRealPorts(probe.raw, (text) =>
        'ids' in change ? applyBaseConfigDrifts(text, options, change.ids) : writeBaseSettings(text, options, change.values)
      );
    } catch (err) {
      if (err instanceof HaproxyConfigError) throw new ApiError(err, 409);
      throw err;
    }

    const after = async () => {
      const now = await probeProxy(server).catch(() => null);
      return baseConfigState(now?.configReadable ? now.raw : probe.raw);
    };

    if (nextConfig === probe.raw) {
      await steps.push({
        label: msgid('Keine Änderung'),
        ok: true,
        detail: msgid('Die Konfiguration steht bereits so da. Es wurde nichts geschrieben.'),
      });
      return { steps: steps.steps, ...baseConfigState(probe.raw) };
    }

    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await steps.push({
        label: msgid('Neue Konfiguration prüfen'),
        ok: false,
        detail: `${staged.detail}. Es wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.`,
      });
      return { steps: steps.steps, ...baseConfigState(probe.raw) };
    }
    await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

    await installAndReload(ssh, probe.digest, steps);
    return { steps: steps.steps, ...(await after()) };
  });
}

/* ── Gruppen ──
 *
 * Eine Gruppe ist ein Marker-Paar, also zwei Kommentarzeilen je Teil. Trotzdem
 * läuft sie über denselben Weg wie jeder andere Schreibvorgang: Lock,
 * Prüfsumme, `haproxy -c`, Backup, `cp`, Reload. Ein zweiter, kürzerer
 * Schreibweg „weil es ja nur Kommentare sind" wäre der erste ohne Rollback —
 * und die Datei, in die er schreibt, ist dieselbe.
 */

/**
 * Was mit einer Gruppe geschieht. Das Entfernen trägt die Adresse von Strix mit:
 * die Gruppe mit dem Ziel der Oberfläche bleibt stehen (`protected.ts`).
 */
export type ScopeChange =
  | { action: 'add' }
  | { action: 'remove'; protection: SurfaceProtection };

/** Die neue Konfiguration. Wirft, wenn es sie nicht geben darf. */
function scopeConfig(probe: ProxyProbe, name: string, change: ScopeChange): string {
  if (change.action === 'add') return addScope(probe.raw, name);
  // Vor `removeScope`: dessen Meldung „es stehen noch Einträge darin, erst dort
  // aufräumen" schickte einen sonst dazu, das Ziel der Oberfläche zu entfernen.
  assertSurfaceKept(
    refuseSurfaceScopeRemoval(surfaceTarget(probe.services, change.protection), name)
  );
  return removeScope(probe.raw, name, streamsInScope(probe, name));
}

export async function precheckScope(server: Server, name: string, action: 'add'): Promise<void>;
export async function precheckScope(
  server: Server,
  name: string,
  action: 'remove',
  protection: SurfaceProtection
): Promise<void>;
export async function precheckScope(
  server: Server,
  name: string,
  action: 'add' | 'remove',
  protection?: SurfaceProtection
): Promise<void> {
  const probe = await readableProbe(server);
  if (action === 'add') {
    scopeConfig(probe, name, { action });
    return;
  }
  if (!protection) throw new Error(msgid('Das Entfernen einer Gruppe braucht die Adresse von Strix.'));
  scopeConfig(probe, name, { action, protection });
}

/**
 * Die Kennungen der TCP-Weiterleitungen einer Gruppe.
 *
 * Sie gehen als Parameter in `removeScope`, weil `config.ts` sie nicht selbst
 * lesen kann — `streams.ts` liest seinerseits aus `config.ts`, und ein
 * Import-Kreis wäre das Gegenteil dessen, was die Trennung erreicht. Ohne das
 * ließe sich eine Gruppe entfernen, in der noch ein gebundener Port steht: die
 * Marker verschwänden, der `listen`-Abschnitt bliebe, und niemand fände ihn
 * wieder.
 */
function streamsInScope(probe: ProxyProbe, name: string): string[] {
  return probe.streams
    .filter((stream) => stream.scope?.toUpperCase() === name.toUpperCase())
    .map((stream) => stream.id);
}

export async function updateScopes(
  server: Server,
  name: string,
  change: ScopeChange,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await probeProxy(server);
    if (!probe.configReadable) {
      throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }));
    }

    const nextConfig = scopeConfig(probe, name, change);

    await steps.phase('checking');
    const staged = await stageAndCheck(ssh, nextConfig);
    if (!staged.ok) {
      await steps.push({
        label: msgid('Neue Konfiguration prüfen'),
        ok: false,
        detail: `${staged.detail}. Es wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.`,
      });
      return { steps: steps.steps };
    }
    await steps.push({ label: msgid('Neue Konfiguration geprüft'), ok: true });

    await steps.phase('installing');
    await installAndReload(ssh, probe.digest, steps);
    return { steps: steps.steps };
  });
}

/** Gibt den Dienst zurück, wie er JETZT dasteht: Domains und Ziele gehen
 *  denormalisiert in die Historie, nach dem Löschen gibt es sie nirgends mehr. */
export async function precheckDelete(
  server: Server,
  id: string,
  protection: SurfaceProtection
): Promise<HaproxyService> {
  const probe = await readableProbe(server);
  const service = probe.services.find((s) => s.id === id);
  if (!service) throw new ApiError(msg('Der Dienst "{id}" steht nicht in {file}.', { id, file: HAPROXY_CFG }), 404);
  assertSurfaceKept(refuseSurfaceDelete(surfaceTarget(probe.services, protection), id));
  if (!service.removable) {
    throw new ApiError(serviceNotRemovable(service));
  }
  return service;
}

/* ── Fehlerseiten ──
 *
 * Die Dateien hinter den `errorfile`-Zeilen ins Aussehen von Strix bringen.
 * Was dabei gilt und warum, steht in `error-pages.ts`; hier steht der Vorgang.
 *
 * Synchron wie die DNS-Zugangsdaten und nicht als abgekoppelter Lauf: kein
 * Zertifikat, keine neue Konfiguration, eine Handvoll kleiner Dateien. Einen
 * Reload gibt es trotzdem, denn HAProxy liest die Dateien nur beim Laden ein.
 */

/** Die Einträge und die Prüfsumme jeder lesbaren Datei. */
async function probeErrorFiles(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  config: string
): Promise<{ entries: ErrorPageEntry[]; digests: Map<string, string> }> {
  const refs = parseErrorFiles(config);
  // Gelesen wird nur, was dieses Werkzeug auch anfassen würde. Ein Pfad
  // außerhalb von /etc/haproxy geht in kein Kommando, auch in kein lesendes.
  const paths = [...new Set(refs.map((ref) => ref.path))].filter(isManageableErrorFile);
  if (paths.length === 0) {
    return { entries: planErrorPages(refs, new Map(), new Map(), digestOf), digests: new Map() };
  }

  const res = await sshExec(
    ssh,
    batchCommands([errorPageFirstLinesCommand(paths), errorPageDigestCommand(paths)]),
    SHORT_MS
  );
  const [lines, sums] = splitSections(res.stdout, 2);
  const digests = parseDigests(sums);
  return { entries: planErrorPages(refs, parseFirstLines(lines), digests, digestOf), digests };
}

async function probeErrorPages(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  config: string
): Promise<ErrorPageEntry[]> {
  return (await probeErrorFiles(ssh, config)).entries;
}

/** Welche Fehlerdateien die Maschine hat und in welchem Zustand sie sind. */
export async function readErrorPages(server: Server): Promise<ErrorPageEntry[]> {
  const probe = await readableProbe(server);
  return probeErrorPages(await getSSHConfig(server), probe.raw);
}

export interface ErrorPagesUpdate {
  steps: ProvisionStep[];
  entries: ErrorPageEntry[];
  /** Die Pfade, die neu geschrieben wurden und jetzt so stehen. */
  written: string[];
  /** Bei `onlyOwn`: Dateien, die abweichen, aber nicht von Strix stammen. Sie blieben, wie sie sind. */
  skipped: string[];
}

/**
 * Die Fehlerdateien neu schreiben.
 *
 * Geschrieben wird nur, was `writableErrorPages` nennt: Dateien unter
 * `/etc/haproxy/`, deren eigener Status lesbar ist und für den es eine Seite
 * gibt. Jede wird vorher gesichert. Lehnt `haproxy -c` danach ab oder scheitert
 * der Reload, kommen alle zurück: eine Maschine mit einer kaputten Fehlerdatei
 * startet nicht mehr, und das fiele erst beim nächsten Neustart auf.
 *
 * Zurück kommt neben den Schritten, was die Maschine DANACH über ihre Dateien
 * sagt, nicht was gerade geschickt wurde. Dieselbe Regel wie bei den
 * DNS-Zugangsdaten.
 *
 * `onlyOwn` ist das Nachziehen ohne Rückfrage (nach einem Update, einer
 * geänderten Darstellung): geschrieben wird dann nur, was Strix selbst dort
 * hinterlassen hat (`isOwnErrorFile`). Eine Seite von Hand bleibt stehen und
 * kommt in `skipped` zurück.
 */
export async function updateErrorPages(
  server: Server,
  options: { onlyOwn?: boolean } = {}
): Promise<ErrorPagesUpdate> {
  return withProxyLock(server.$id, async () => {
    const steps: ProvisionStep[] = [];
    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    const { entries: before, digests } = await probeErrorFiles(ssh, probe.raw);
    let targets = writableErrorPages(before);
    let skipped: string[] = [];

    if (options.onlyOwn && targets.length > 0) {
      const follow = followableErrorPages(before, digests, await writtenPageDigests());
      skipped = follow.skipped.map((entry) => entry.path);
      targets = follow.targets;
    }

    if (targets.length === 0) {
      steps.push({
        label: msgid('Nichts zu schreiben'),
        ok: true,
        detail: msgid('Keine Fehlerdatei weicht von der Vorlage ab.'),
      });
      return { steps, entries: before, written: [], skipped };
    }
    const contents = new Map(targets.map((target) => [target.path, renderErrorFile(target.status!)]));

    const written: string[] = [];
    const restore = async () => {
      for (const path of written) {
        await sshExec(ssh, errorPageRestoreCommand(path), SHORT_MS).catch(() => null);
      }
    };

    for (const target of targets) {
      const write = await tryExec(ssh, errorPageWriteCommand(target.path, contents.get(target.path)!), SHORT_MS);
      if (write.code !== 0) {
        // Auch die gerade angefangene Datei: `tee` kann sie halb geschrieben haben.
        written.push(target.path);
        await restore();
        steps.push({
          label: `${target.path} schreiben`,
          ok: false,
          detail: `${tail(write.stderr)}. Alle Fehlerdateien sind wieder auf dem Stand von vorher.`,
        });
        return { steps, entries: await probeErrorPages(ssh, probe.raw), written: [], skipped };
      }
      written.push(target.path);
    }
    steps.push({
      label: `${written.length} Fehlerdatei(en) geschrieben`,
      ok: true,
      detail: targets.map((t) => `${t.path} (${t.status})`).join('\n'),
    });

    const failed = await reloadOrRestore(ssh, restore);
    if (failed?.stage !== 'check') steps.push({ label: msgid('Konfiguration geprüft'), ok: true });
    if (failed) {
      steps.push({
        label: failed.stage === 'check' ? msgid('Konfiguration prüfen') : msgid('HAProxy neu laden'),
        ok: false,
        detail: `${failed.detail}. Alle Fehlerdateien sind wieder auf dem Stand von vorher.`,
      });
      return { steps, entries: await probeErrorPages(ssh, probe.raw), written: [], skipped };
    }
    steps.push({ label: msgid('HAProxy neu geladen'), ok: true });
    await rememberWrittenPages(written.map((path) => ({ path, content: contents.get(path)! })));

    return { steps, entries: await probeErrorPages(ssh, probe.raw), written, skipped };
  });
}

/* ── Probe auf anderen Ports ── */

export interface TrialState {
  /** Welche Ports verschoben sind. Leer: HAProxy lauscht, wo es soll. */
  ports: TrialPort[];
  /** Gemeinte Ports, auf denen gerade etwas anderes lauscht. `null`: ließ sich nicht feststellen. */
  busy: number[] | null;
}

/** Ob HAProxy zur Probe auf anderen Ports läuft, und wer auf den eigentlichen lauscht. */
export async function readTrialState(server: Server): Promise<TrialState> {
  const ports = trialPorts((await readableProbe(server)).raw);
  if (ports.length === 0) return { ports, busy: [] };
  const listening = await probeListeningPorts(await getSSHConfig(server));
  return { ports, busy: listening && ports.map((entry) => entry.port).filter((port) => listening.includes(port)) };
}

/** Auf welchen Ports dieses Servers etwas lauscht, ohne die von HAProxy selbst. */
export async function readForeignPorts(server: Server): Promise<number[] | null> {
  const listening = await probeListeningPorts(await getSSHConfig(server));
  const own = new Set(parseBindPorts((await readableProbe(server)).raw).map((entry) => entry.port));
  return listening && listening.filter((port) => !own.has(port));
}

const NO_TRIAL = () => new ApiError(msg('HAProxy lauscht schon auf den eigentlichen Ports.'), 409);

export async function precheckTrialEnd(server: Server): Promise<TrialPort[]> {
  const ports = trialPorts((await readableProbe(server)).raw);
  if (ports.length === 0) throw NO_TRIAL();
  return ports;
}

/**
 * Von den Probeports auf die eigentlichen. Lauscht dort noch ein anderes HAProxy desselben
 * Benutzers, bedienen danach beide neue Verbindungen (`trial-ports.ts`). Hält den Port ein
 * Programm, das ihn nicht teilt, scheitert das Neuladen, und die Probe läuft weiter.
 */
export async function endTrial(server: Server, reporter?: ProvisionReporter): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');
    const probe = await readableProbe(server);
    if (trialPorts(probe.raw).length === 0) throw NO_TRIAL();
    return writeStreamConfig(fromTrialPorts(probe.raw), probe.digest, await getSSHConfig(server), steps);
  });
}

/* ── Eine ältere Fassung zurückholen ──
 *
 * Die ganze Datei auf einmal, sonst ein Vorgang wie jeder andere: Lock,
 * Prüfsumme, `haproxy -c` neben der gültigen Datei, Backup, Reload, Rollback
 * (`writeStreamConfig`). Was daneben liegt (Zertifikate, Fehlerseiten,
 * Zertifizierungsstellen), kommt nicht mit zurück. Deshalb wird vorher gefragt,
 * ob es noch da ist (`config-version-check.ts`). */

/** Wirft, wenn sich mit dieser Fassung heute nicht arbeiten ließe. */
async function assertRestorable(
  ssh: Awaited<ReturnType<typeof getSSHConfig>>,
  probe: ProxyProbe,
  text: string,
  protection: SurfaceProtection
): Promise<void> {
  const next = parseHaproxyConfig(text);
  assertSurfaceKept(refuseSurfaceLoss(probe.services, next, protection));
  assertSurfaceNotPassed(text, protection);
  assertSessionsIsolated(probe, text);

  const files = referencedFiles(text);
  if (files.length > 0) {
    const res = await sshExec(
      ssh,
      files.map((file) => `test -e ${shellEscape(file.path)} && echo ja || echo nein`).join('; '),
      SHORT_MS
    );
    const present = res.stdout.split('\n').map((line) => line.trim());
    const missing = missingFilesMessage(files.filter((_, index) => present[index] !== 'ja'));
    if (missing) throw new ApiError(missing, 409);
  }

  if (geoBlockCountries(text).length > 0 && !(await geoipTable())) {
    throw new ApiError(
      msg(
        'Diese Fassung hat Regeln nach Land, und dafür fehlt die GeoIP-Tabelle. Sie lässt sich unter „Besucher“, Reiter „Listen und Tabellen“ holen. Es wurde nichts geändert.'
      ),
      409
    );
  }

  // Nur, wenn HAProxy den Ordner lädt, den Strix füllt. Nicht lesbar heißt unbekannt, nicht „keins da".
  if (!files.some((file) => file.path === HAPROXY_CERT_DIR)) return;
  const listing = await probeListing(ssh);
  if (!listing) return;
  const valid = uploadedCertificates(listing, []).filter((cert) => cert.notAfter !== null && Date.parse(cert.notAfter) > Date.now());
  const uncovered = domainsWithoutCertificate(next, probe.services, valid.map((cert) => cert.domains));
  if (uncovered.length > 0) {
    throw new ApiError(
      msg(
        'Mit dieser Fassung kämen Domains zurück, für die es kein gültiges Zertifikat mehr gibt: {domains}. Stellen Sie es unter Zertifikate aus und holen Sie die Fassung danach zurück. Es wurde nichts geändert.',
        { domains: uncovered.join(', ') }
      ),
      409
    );
  }
}

function digestOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export async function precheckRestore(server: Server, text: string, protection: SurfaceProtection): Promise<void> {
  const probe = await readableProbe(server);
  if (digestOf(text) === probe.digest) {
    throw new ApiError(msg('Diese Fassung ist der heutige Stand. Es gibt nichts zurückzuholen.'), 409);
  }
  await assertRestorable(await getSSHConfig(server), probe, text, protection);
}

export async function restoreConfig(
  server: Server,
  text: string,
  protection: SurfaceProtection,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');

    const ssh = await getSSHConfig(server);
    const probe = await readableProbe(server);
    if (digestOf(text) === probe.digest) {
      await steps.push({
        label: msgid('Keine Änderung'),
        ok: true,
        detail: msgid('Die Konfiguration steht bereits so da. Es wurde nichts geschrieben.'),
      });
      return { steps: steps.steps };
    }
    // Noch einmal unter dem Lock: seit der Vorabprüfung kann etwas entfernt worden sein.
    await assertRestorable(ssh, probe, text, protection);
    return writeStreamConfig(text, probe.digest, ssh, steps);
  });
}
