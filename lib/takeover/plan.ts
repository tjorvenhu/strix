/**
 * Aus dem Archiv wird der Stand, der eingesetzt wird: `haproxy.cfg`, Zertifikate, Fehlerseiten
 * und die Einträge zur Erneuerung, dazu der Bericht für die Vorschau.
 *
 * ── Zusammengeführt, nicht ersetzt ──
 *
 * `haproxy.cfg` kommt ganz aus dem Archiv. Bei den Dateien daneben gewinnt das Archiv, und was
 * nur hier liegt, bleibt: ein Zertifikat, das Strix schon ausgestellt hat, soll niemand noch
 * einmal beantragen müssen. In `account.conf` gewinnen die Zugänge, die in Strix stehen, denn die
 * hat jemand hier eingetragen.
 *
 * ── Kein Antrag ──
 *
 * Die Einträge von acme.sh liest Strix ohnehin (`lib/acme/store.ts`), sie wandern also nur mit.
 * Jede PEM-Datei, die zu einem von ihnen gehört, bekommt den Namen, unter dem Strix sie erneuert:
 * sonst läge nach der ersten Erneuerung das neue Zertifikat neben dem alten, und HAProxy lieferte
 * weiter das alte aus. Was zu keinem gehört, gilt wie hochgeladen und wird nicht erneuert.
 *
 * Rein. `tests/takeover/plan.test.ts`.
 */

import { createHash, X509Certificate } from 'node:crypto';
import { dnsAccess } from '../acme/dns-challenge';
import { parseConf, patchConf } from '../acme/store';
import { findDnsProvider, INFOBLOX_CA_FILE, NSUPDATE_KEY_FILE } from '../haproxy/dns-credentials';
import { pemFileName } from '../haproxy/certs';
import { FALLBACK_PEM_NAME, certificateNames, isPemFileName } from '../haproxy/cert-upload';
import { domainsWithoutCertificate, WRITTEN_BY_RUN } from '../haproxy/config-version-check';
import { HAPROXY_CERT_DIR, parseHaproxyConfig, parseScopes, httpsBlockRange, publicShield } from '../haproxy/config';
import { maskSecrets } from '../haproxy/config-secrets';
import { parseStreams, streamLabel } from '../haproxy/streams';
import { maskShield, type ExperimentalFeature } from '../haproxy/experimental-features';
import { DEFAULT_SHIELD, guessShield } from '../haproxy/shield';
import { portalEntries } from '../haproxy/portal';
import { usersInConfig } from '../haproxy/user-lock';
import { isExcludedPath, type RootName } from '../sync/bundle';
import { msg, type Message } from '../i18n/translate';
import { filesUnder, locate, TakeoverArchiveError, type ArchiveFile, type ArchiveFiles } from './archive';
import { adoptNames } from './names';
import { adaptHostConfig, type ConfigNote, type HostResult } from './host-config';

export interface TakeoverCertificate {
  mainDomain: string;
  domains: string[];
  notAfter: string | null;
  /** `http`, `dns`: Strix erneuert es so. `blocked`: es würde, kann aber nicht. `none`: niemand erneuert es. */
  renewal: 'http' | 'dns' | 'blocked' | 'none';
  reason: Message | null;
}

export interface TakeoverTarget {
  id: string;
  /** Domains, bei einer TCP-Weiterleitung der Port. */
  label: string;
  editable: boolean;
  /** Was Strix daran nicht abbildet. */
  extras: string[];
}

interface TakeoverReport {
  targets: TakeoverTarget[];
  scopes: number;
  changed: ConfigNote[];
  notes: ConfigNote[];
  missing: { path: string; line: number }[];
  certificates: TakeoverCertificate[];
  /** Domains von Zielen, für die kein gültiges Zertifikat mitkommt. */
  uncovered: string[];
  /** Was hier schon eingerichtet ist und in der neuen Datei fehlt. */
  replaced: string[];
}

export interface TakeoverState {
  config: string;
  /** Der ganze künftige Inhalt beider Ordner, ohne `haproxy.cfg`. */
  haproxy: ArchiveFiles;
  acme: ArchiveFiles;
  report: TakeoverReport;
  /** Die Datei vom alten Server, für den Unterschied. */
  original: string;
}

export interface CurrentState {
  config: string;
  haproxy: ArchiveFiles;
  acme: ArchiveFiles;
  /** Sind experimentelle Funktionen aus, schreibt Strix die Datei ohne Schutzregeln. */
  experimental: readonly ExperimentalFeature[];
}

/** Diese Ordner füllt Strix vor jeder Prüfung selbst (`prepareConfig`), auch schon für die Vorschau. */
export const WRITTEN_BY_STRIX = /^strix-(?:lock|shield|geo)\//;

/** Woran sich erkennen lässt, ob seit der Vorschau etwas anders ist, im Archiv oder hier. */
export function takeoverFingerprint(state: Pick<TakeoverState, 'config' | 'haproxy' | 'acme'>, currentDigest: string | null): string {
  const hash = createHash('sha256').update(`${currentDigest}\n${state.config}\n`);
  for (const [name, root] of [['haproxy', state.haproxy], ['acme', state.acme]] as const) {
    for (const [file, { content }] of [...root].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (WRITTEN_BY_STRIX.test(file)) continue;
      hash.update(`${name}/${file}\n`).update(createHash('sha256').update(content).digest());
    }
  }
  return hash.digest('hex');
}

const HOST_HOOKS = ['Le_ReloadCmd', 'Le_PreHook', 'Le_PostHook', 'Le_RenewHook'];
const HOST_PATHS = ['Le_RealCertPath', 'Le_RealCACertPath', 'Le_RealKeyPath', 'Le_RealFullChainPath'];

const utf8 = (file: ArchiveFile | undefined) => file?.content.toString('utf8') ?? '';
const HAS_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

function leafOf(pem: string): X509Certificate | null {
  try {
    return new X509Certificate(pem);
  } catch {
    return null;
  }
}

interface AcmeEntry {
  mainDomain: string;
  dir: string;
  conf: Map<string, string>;
  leaf: X509Certificate | null;
}

function acmeEntries(files: ArchiveFiles): AcmeEntry[] {
  const found: AcmeEntry[] = [];
  for (const [path, file] of files) {
    const match = /^([^/]+)\/([^/]+)\.conf$/.exec(path);
    if (!match || match[1].replace(/_ecc$/, '') !== match[2]) continue;
    const conf = parseConf(utf8(file));
    if (!conf.get('Le_Domain') || !conf.get('Le_CertCreateTimeStr')) continue;
    found.push({ mainDomain: match[2], dir: match[1], conf, leaf: leafOf(utf8(files.get(`${match[1]}/${match[2]}.cer`))) });
  }
  return found;
}

function kept(root: RootName, files: ArchiveFiles): ArchiveFiles {
  return new Map([...files].filter(([path]) => !isExcludedPath(root, path)));
}

export function planTakeover(files: ArchiveFiles, current: CurrentState): TakeoverState {
  const source = locate(files);
  const hostHaproxy = kept('haproxy', filesUnder(files, source.haproxyDir));
  const hostAcme = source.acmeDir === null ? new Map() : kept('acme', filesUnder(files, source.acmeDir));

  const original = utf8(hostHaproxy.get('haproxy.cfg'));
  if (original.includes('\0') || original.includes('\uFFFD')) throw new TakeoverArchiveError(msg('haproxy.cfg ist keine Textdatei.'));
  hostHaproxy.delete('haproxy.cfg');

  /** Eine Datei vom alten Server unter ihrem dortigen Pfad. */
  const at = (path: string): ArchiveFile | undefined =>
    path.startsWith('/etc/haproxy/') ? hostHaproxy.get(path.slice('/etc/haproxy/'.length)) : files.get(path.slice(1));
  const under = (path: string): [string, ArchiveFile][] =>
    path === '/etc/haproxy' || path.startsWith('/etc/haproxy/')
      ? [...filesUnder(hostHaproxy, path.slice('/etc/haproxy/'.length))]
      : [...filesUnder(files, path.slice(1))];

  /* ── Zertifikate: welche PEM-Datei zu welchem Eintrag gehört ── */
  const entries = acmeEntries(hostAcme);
  const certs = new Map<string, ArchiveFile>();
  /** Alter absoluter Pfad → Name in `/etc/haproxy/certs`. */
  const placed = new Map<string, string>();
  const placeCertificate = (path: string, file: ArchiveFile): string | null => {
    const known = placed.get(path);
    if (known) return known;
    const pem = utf8(file);
    const leaf = leafOf(pem);
    if (!leaf) return null;
    const entry = entries.find((candidate) => candidate.leaf?.fingerprint256 === leaf.fingerprint256);
    const base = path.slice(path.lastIndexOf('/') + 1);
    let content = file.content;
    let name = entry ? pemFileName(entry.mainDomain) : base;
    if (!HAS_KEY.test(pem)) {
      // Schlüssel in einer eigenen Datei daneben: zusammen in eine, wie Strix sie erneuert.
      const key = entry ? utf8(hostAcme.get(`${entry.dir}/${entry.mainDomain}.key`)) : '';
      if (HAS_KEY.test(key)) content = Buffer.from(`${pem.trim()}\n${key.trim()}\n`);
      else name = base;
    }
    if (!entry && HAS_KEY.test(pem) && !isPemFileName(name)) name = `${name.replace(/\.(?:crt|cer|cert)$/, '').replace(/[^A-Za-z0-9._-]/g, '_')}.pem`;
    const taken = certs.get(name);
    if (taken && !taken.content.equals(content)) name = `${name.replace(/\.pem$/, '')}-2.pem`;
    certs.set(name, { content, mode: 0o600 });
    placed.set(path, name);
    return name;
  };
  const renamedCertificates: string[] = [];
  const takeDirectory = (dir: string) => {
    for (const [path, file] of under(dir)) {
      if (path.includes('/')) continue;
      const name = placeCertificate(`${dir}/${path}`, file);
      if (name === null) {
        // Etwa eine OCSP-Antwort oder ein einzelner Schlüssel daneben.
        if (!certs.has(path)) certs.set(path, file);
      } else if (dir === HAPROXY_CERT_DIR && name !== path) renamedCertificates.push(`${path} → ${name}`);
    }
  };
  takeDirectory(HAPROXY_CERT_DIR);

  /* ── Die Datei ── */
  const names = adoptNames(original);
  const adoptedDirs = [...names.dirs.values()].map((dir) => `/etc/haproxy/${dir}`);
  const host: HostResult = adaptHostConfig(names.text, {
    has: (path) => {
      if ([...WRITTEN_BY_RUN, ...adoptedDirs].some((dir) => path === dir || path.startsWith(`${dir}/`))) return 'file';
      if (at(path)) return 'file';
      return under(path).length > 0 ? 'dir' : null;
    },
    certificate: (path) => {
      const file = at(path);
      return file ? placeCertificate(path, file) : null;
    },
  });
  for (const dir of host.certDirs) takeDirectory(dir);

  /* ── Dateien neben der Datei ── */
  const haproxy: ArchiveFiles = new Map(kept('haproxy', current.haproxy));
  haproxy.delete('haproxy.cfg');
  for (const [path, file] of hostHaproxy) {
    if (path.startsWith('certs/') && !path.slice('certs/'.length).includes('/')) continue;
    const top = path.split('/')[0];
    const renamed = names.dirs.get(top);
    if (renamed) haproxy.set(`${renamed}${path.slice(top.length)}`, file);
    // Die Seiten der Passwortsperre eines Werkzeugs, deren Einträge jetzt die von Strix zeigen.
    if (path.includes('/') && /-(?:lock|ca|geo|shield)$/.test(top) && !host.text.includes(`/etc/haproxy/${top}/`)) continue;
    haproxy.set(path, file);
  }
  for (const [from, to] of host.moved) {
    const file = at(from);
    if (file) haproxy.set(to, file);
    else for (const [path, entry] of under(from)) haproxy.set(`${to}/${path}`, entry);
  }
  for (const [name, file] of certs) haproxy.set(`certs/${name}`, file);
  // Der Platzhalter war nur da, damit HAProxy ohne ein einziges Zertifikat startet.
  const pems = [...haproxy.keys()].filter((path) => /^certs\/[^/]+\.pem$/.test(path));
  if (pems.some((path) => path !== `certs/${FALLBACK_PEM_NAME}`)) haproxy.delete(`certs/${FALLBACK_PEM_NAME}`);

  /* ── Erneuerung ── */
  const { acme, notes: acmeNotes, cleaned } = planAcme(hostAcme, current.acme, at, source.acmeDir);
  const changed = [...names.changed.map((entry) => ({ ...entry, text: null })), ...host.changed].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  if (renamedCertificates.length > 0) {
    changed.push({
      line: null,
      text: null,
      reason: msg('Zertifikate heißen jetzt so, wie Strix sie erneuert: {files}.', { files: renamedCertificates.join(', ') }),
    });
  }
  if (cleaned > 0) {
    changed.push({
      line: null,
      text: null,
      reason: msg('Aus {count} Einträgen zur Erneuerung sind Befehle und Pfade des alten Servers entfernt. Strix legt Zertifikate selbst ab und lädt HAProxy neu.', { count: cleaned }),
    });
  }

  /* ── Bericht ── */
  const services = parseHaproxyConfig(host.text);
  const streams = parseStreams(host.text);
  const scopes = parseScopes(host.text).filter((scope) => scope.complete).length;
  const notes = [...names.kept.map((entry) => ({ ...entry, text: null })), ...host.notes, ...acmeNotes];
  const whole = (reason: Message) => notes.push({ line: null, text: null, reason });
  if (scopes === 0 && services.length > 0) {
    whole(msg('Die Datei hat keine Gruppen, wie Strix sie anlegt. Ihre Ziele laufen weiter und lassen sich ansehen, aber nicht ändern. Der Import legt sie stattdessen als eigene Ziele an.'));
  }
  if (httpsBlockRange(host.text.split('\n')) === null) {
    whole(msg('Der Abschnitt der globalen Einstellungen fehlt. Zugriffsschutz und globale Kopfzeilen lassen sich deshalb nicht ändern.'));
  }
  const shield = publicShield(guessShield(host.text));
  if (JSON.stringify(maskShield(shield, current.experimental, DEFAULT_SHIELD)) !== JSON.stringify(shield)) {
    whole(msg('Schutzregeln, die unter „Allgemein“ ausgeschaltet sind, fallen weg.'));
  }
  if (usersInConfig(host.text).length > 0 || portalEntries(host.text).length > 0) {
    whole(msg('Sperren auf Benutzer und Captive-Portal-IPs gelten nur für Konten, die es hier gibt. Prüfen Sie die Auswahl nach der Übernahme.'));
  }
  if (services.some((service) => service.servers.some((server) => /^(?:127\.|localhost:)/.test(server.target)))) {
    whole(msg('Mindestens ein Ziel liegt auf dem Server selbst (127.0.0.1). Auf einem anderen Server ist es dort nicht erreichbar.'));
  }

  const now = Date.now();
  const all = [...haproxy].filter(([path]) => /^certs\/[^/]+$/.test(path)).flatMap(([path, file]) => {
    const leaf = leafOf(utf8(file));
    return leaf ? [{ file: path.slice('certs/'.length), leaf, ...certificateNames(leaf) }] : [];
  });
  const valid = all.filter((cert) => cert.leaf.validToDate.getTime() > now).map((cert) => cert.domains);
  const next = new Set([...services.map((service) => service.id), ...streams.map((stream) => stream.id)]);

  return {
    config: host.text,
    original,
    haproxy,
    acme,
    report: {
      targets: [
        ...services.map((service) => ({
          id: service.id,
          label: service.domains.join(', '),
          editable: service.editable,
          extras: service.extras.map(maskSecrets),
        })),
        ...streams.map((stream) => ({
          id: stream.id,
          label: streamLabel(stream) || stream.id,
          editable: stream.editable,
          extras: stream.extras.map(maskSecrets),
        })),
      ],
      scopes,
      changed: changed.map(masked),
      notes: notes.map(masked),
      missing: host.missing,
      certificates: certificateReport(acmeEntries(acme), all, acme, host.httpChallenge),
      uncovered: all.length === 0 ? [] : domainsWithoutCertificate(services, [], valid),
      replaced: [...parseHaproxyConfig(current.config).map((s) => s.id), ...parseStreams(current.config).map((s) => s.id)].filter((id) => !next.has(id)),
    },
  };
}

const masked = (note: ConfigNote): ConfigNote => (note.text === null ? note : { ...note, text: maskSecrets(note.text) });

function planAcme(
  host: ArchiveFiles,
  current: ArchiveFiles,
  at: (path: string) => ArchiveFile | undefined,
  acmeDir: string | null
): { acme: ArchiveFiles; notes: ConfigNote[]; cleaned: number } {
  const acme: ArchiveFiles = new Map(kept('acme', current));
  const notes: ConfigNote[] = [];
  let cleaned = 0;
  for (const [path, file] of host) {
    // Nach einem Umzug schreibt niemand mehr hinein.
    if (/(^|\/)[^/]*\.log$/.test(path)) continue;
    acme.set(path, { ...file, mode: 0o600 });
  }
  for (const entry of acmeEntries(host)) {
    const path = `${entry.dir}/${entry.mainDomain}.conf`;
    const commands = HOST_HOOKS.map((name) => entry.conf.get(name) ?? '').filter(Boolean);
    if (commands.length === 0 && !HOST_PATHS.some((name) => entry.conf.get(name))) continue;
    const text = patchConf(utf8(host.get(path)), Object.fromEntries([...HOST_HOOKS, ...HOST_PATHS].map((name) => [name, null])));
    acme.set(path, { content: Buffer.from(text), mode: 0o600 });
    cleaned++;
    for (const command of commands) {
      if (/\bhaproxy\b/.test(command)) continue;
      notes.push({
        line: null,
        text: command.slice(0, 300),
        reason: msg('Beim Erneuern von {domain} lief bisher dieser Befehl. Strix führt ihn nicht aus.', { domain: entry.mainDomain }),
      });
    }
  }

  const account = utf8(host.get('account.conf'));
  let text = patchConf(account, Object.fromEntries(parseConf(utf8(current.get('account.conf')))));
  const conf = parseConf(text);
  const keyPath = conf.get('SAVED_NSUPDATE_KEY') || conf.get('NSUPDATE_KEY');
  if (keyPath && keyPath !== NSUPDATE_KEY_FILE) {
    const name = keyPath.slice(keyPath.lastIndexOf('/') + 1);
    const key = (acmeDir !== null && keyPath.includes('/.acme.sh/') ? host.get(name) : undefined) ?? at(keyPath);
    if (key) {
      acme.set(NSUPDATE_KEY_FILE.slice(NSUPDATE_KEY_FILE.lastIndexOf('/') + 1), { content: key.content, mode: 0o600 });
      text = patchConf(text, { SAVED_NSUPDATE_KEY: NSUPDATE_KEY_FILE, NSUPDATE_KEY: null });
    } else {
      notes.push({ line: null, text: keyPath, reason: msg('Der Schlüssel für den eigenen Nameserver fehlt im Archiv. Tragen Sie ihn unter „DNS“ neu ein.') });
    }
  }
  if (host.size > 0 || current.has('account.conf')) acme.set('account.conf', { content: Buffer.from(text), mode: 0o600 });
  return { acme, notes, cleaned };
}

function certificateReport(
  entries: AcmeEntry[],
  present: { file: string; leaf: X509Certificate; mainDomain: string | null; domains: string[] }[],
  acme: ArchiveFiles,
  httpChallenge: HostResult['httpChallenge']
): TakeoverCertificate[] {
  const account = parseConf(utf8(acme.get('account.conf')));
  const read = (path: string) => {
    const file = acme.get(path === 'infoblox-ca' ? INFOBLOX_CA_FILE.replace('/root/.acme.sh/', '') : path.replace('/root/.acme.sh/', ''));
    return file ? utf8(file) : null;
  };
  const managed = new Set(entries.map((entry) => pemFileName(entry.mainDomain)));

  const renewed = entries.map((entry): TakeoverCertificate => {
    const root = (entry.conf.get('Le_Webroot') ?? '').split(',')[0];
    const hook = root.startsWith('dns_') ? root : null;
    const others = (entry.conf.get('Le_Alt') ?? '').split(',').filter((domain) => domain && domain !== 'no');
    const alias = [entry.conf.get('Le_ChallengeAlias'), entry.conf.get('Le_DomainAlias')].some((value) => value && value !== 'no');
    let reason: Message | null = null;
    if (alias) reason = msg('Die Prüfung läuft über eine andere Domain (Alias). Richten Sie dafür unter Zertifikate, Ausstellung einen CNAME-Weg ein und stellen Sie das Zertifikat vor dem Ablauf neu aus.');
    else if (hook && !findDnsProvider(hook)) {
      reason = msg('Den DNS-Anbieter {hook} kennt Strix nicht. Richten Sie einen anderen unter „DNS“ ein und stellen Sie das Zertifikat vor dem Ablauf neu aus.', { hook: hook.replace(/^dns_/, '') });
    } else if (hook && !dnsAccess(hook, account, read)) {
      reason = msg('Für {provider} fehlen Zugangsdaten. Tragen Sie sie unter „DNS“ ein.', { provider: findDnsProvider(hook)!.label });
    } else if (!hook && httpChallenge !== 'ready') {
      reason = msg('Geprüft wird über Port 80, und diese Prüfung leitet die Datei nicht an Strix weiter.');
    }
    return {
      mainDomain: entry.mainDomain,
      domains: [...new Set([entry.mainDomain, ...others])],
      notAfter: entry.leaf?.validToDate.toISOString() ?? null,
      renewal: reason ? 'blocked' : hook ? 'dns' : 'http',
      reason,
    };
  });
  const uploaded = present
    .filter((cert) => !managed.has(cert.file) && cert.file !== FALLBACK_PEM_NAME)
    .map((cert): TakeoverCertificate => ({
      mainDomain: cert.mainDomain ?? cert.file,
      domains: cert.domains,
      notAfter: cert.leaf.validToDate.toISOString(),
      renewal: 'none',
      reason: msg('Zu diesem Zertifikat gehört kein Eintrag von acme.sh. Es gilt wie hochgeladen, und niemand erneuert es.'),
    }));
  return [...renewed, ...uploaded].sort((a, b) => a.mainDomain.localeCompare(b.mainDomain));
}
