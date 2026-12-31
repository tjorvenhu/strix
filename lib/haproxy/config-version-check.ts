/**
 * Worauf eine ältere Fassung von `haproxy.cfg` zeigt, und ob sich damit noch
 * arbeiten lässt.
 *
 * Eine Fassung ist nur die eine Datei. Zertifikate, Fehlerseiten,
 * Zertifizierungsstellen und Listen liegen daneben und können inzwischen
 * entfernt sein. `haproxy -c` lehnte vieles davon ab, aber mit einer Zeilennummer
 * und einem Pfad, und ein Ziel ohne Zertifikat fiele ihm gar nicht auf: der
 * Ordner `certs` ist ja da. Deshalb wird vorher gefragt.
 *
 * Rein, ohne Datei und ohne Datenbank. Gelesen wird in `provision.ts`.
 * `tests/haproxy/config-version-check.test.ts`.
 */

import {
  BACKEND_CA_DIR,
  backendCaFile,
  HAPROXY_CERT_DIR,
  LOCK_PAGE_DIR,
  type HaproxyService,
} from './config';
import { clean } from './blocks';
import { CLIENT_CERT_DIR, clientCertAuthorities } from './client-cert';
import { certCovers } from './certs';
import { GEO_BLOCK_DIR } from './countries';
import { PORTAL_DIR } from './portal';
import { SHIELD_DIR } from './shield';
import { USER_HEADERS_DIR } from './user-headers';
import { msg, type Message } from '../i18n/translate';

type ReferenceKind = 'certificate' | 'ca' | 'errorPage' | 'other';

export interface FileReference {
  kind: ReferenceKind;
  path: string;
}

const ROOT = '/etc/haproxy/';

/** Diese Ordner füllt der Vorgang selbst, bevor er prüft (`stageAndCheck`). */
export const WRITTEN_BY_RUN = [LOCK_PAGE_DIR, GEO_BLOCK_DIR, SHIELD_DIR, PORTAL_DIR, USER_HEADERS_DIR, CLIENT_CERT_DIR];

function kindOf(keyword: string, path: string): ReferenceKind {
  if (path.startsWith(`${BACKEND_CA_DIR}/`) || /^(ca-file|ca-verify-file|crl-file)$/.test(keyword)) return 'ca';
  if (path === HAPROXY_CERT_DIR || path.startsWith(`${HAPROXY_CERT_DIR}/`) || /^(crt|crt-list|client-crt)$/.test(keyword)) {
    return 'certificate';
  }
  return keyword === 'errorfile' ? 'errorPage' : 'other';
}

/**
 * Die Dateien und Ordner unter `/etc/haproxy`, die HAProxy beim Laden liest.
 *
 * Nur dieser Ordner: er ist der, den Strix und HAProxy teilen. Was sonst wo im
 * Abbild von HAProxy liegt, sieht Strix nicht und behauptet darüber nichts, das
 * sagt `haproxy -c`.
 */
export function referencedFiles(config: string): FileReference[] {
  const found = new Map<string, FileReference>();
  for (const raw of config.split('\n')) {
    // Ohne Kommentar. Auch der Pfad in einem Konverter: `map(/etc/haproxy/ziele.map,standard)`.
    const words = clean(raw).replace(/(^|\s)#.*$/, '').split(/[\s"'(),{}]+/).filter(Boolean);
    words.forEach((word, index) => {
      if (!word.startsWith(ROOT)) return;
      const path = word.replace(/\/+$/, '');
      if (WRITTEN_BY_RUN.some((dir) => path === dir || path.startsWith(`${dir}/`))) return;
      // `errorfile 503 <pfad>`: der Status steht dazwischen.
      const keyword = words[index - 2] === 'errorfile' ? 'errorfile' : (words[index - 1] ?? '');
      // Schreibt HAProxy selbst oder gibt es erst nach dem ersten Lauf.
      if (/^(socket|pidfile|server-state-file|server-state-base|chroot|bind)$/.test(keyword)) return;
      if (!found.has(path)) found.set(path, { kind: kindOf(keyword, path), path });
    });
  }
  // Wessen Client-Zertifikate gelten, steht nur mit dem Namen da.
  for (const path of clientCertAuthorities(config).map(backendCaFile)) found.set(path, { kind: 'ca', path });
  return [...found.values()];
}

/** Was für die fehlenden Dateien zu sagen ist, die wichtigste Art zuerst. `null`: es fehlt nichts. */
export function missingFilesMessage(missing: FileReference[]): Message | null {
  const names = (kind: ReferenceKind) => missing.filter((ref) => ref.kind === kind).map((ref) => ref.path.slice(ROOT.length));
  const certificates = names('certificate');
  if (certificates.length > 0) {
    return msg(
      'Diese Fassung braucht ein Zertifikat, das es nicht mehr gibt: {files}. Legen Sie es unter Zertifikate wieder an und holen Sie die Fassung danach zurück. Es wurde nichts geändert.',
      { files: certificates.join(', ') }
    );
  }
  const cas = names('ca');
  if (cas.length > 0) {
    return msg(
      'Diese Fassung braucht eine Zertifizierungsstelle, die nicht mehr hinterlegt ist: {files}. Hinterlegen Sie sie unter Zertifikate, Reiter Zertifizierungsstellen, und holen Sie die Fassung danach zurück. Es wurde nichts geändert.',
      { files: cas.join(', ') }
    );
  }
  const pages = names('errorPage');
  if (pages.length > 0) {
    return msg('Diese Fassung braucht eine Fehlerseite, die es nicht mehr gibt: {files}. Es wurde nichts geändert.', {
      files: pages.join(', '),
    });
  }
  const others = names('other');
  if (others.length > 0) {
    return msg('Diese Fassung braucht eine Datei in /etc/haproxy, die es nicht mehr gibt: {files}. Es wurde nichts geändert.', {
      files: others.join(', '),
    });
  }
  return null;
}

/**
 * Domains, die mit der Fassung zurückkämen und für die kein gültiges Zertifikat
 * daliegt. Was heute schon ohne Zertifikat dasteht, zählt nicht: daran ändert
 * das Zurückholen nichts.
 */
export function domainsWithoutCertificate(
  next: readonly Pick<HaproxyService, 'domains'>[],
  current: readonly Pick<HaproxyService, 'domains'>[],
  coverage: readonly string[][]
): string[] {
  const today = new Set(current.flatMap((service) => service.domains.map((domain) => domain.toLowerCase())));
  const wanted = new Set(next.flatMap((service) => service.domains.map((domain) => domain.toLowerCase())));
  return [...wanted].filter(
    (domain) => !today.has(domain) && !coverage.some((domains) => domains.some((pattern) => certCovers(pattern, domain)))
  );
}
