/**
 * Die tägliche Erneuerung: was zwei Drittel seiner Laufzeit hinter sich hat, wird neu
 * ausgestellt, mit denselben Domains, beim selben Server, auf demselben Weg. Danach lädt
 * HAProxy einmal neu, nicht je Zertifikat.
 *
 * Scheitert eines, laufen die übrigen weiter. Bei 90 Tagen Laufzeit bleiben dann 30 Tage, an
 * denen es jeden Tag wieder versucht wird.
 */

import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HAPROXY_CERT_DIR, HAPROXY_CFG } from '../haproxy/config';
import { trialPorts } from '../haproxy/trial-ports';
import { pemFileName } from '../haproxy/certs';
import { hookWaits, DEFAULT_DNS_WAIT } from '../haproxy/challenge';
import { deployRenewed } from '../haproxy/provision';
import { localServer } from '../helpers';
import { issueCertificate } from './index';
import { certificateBundle, listCertificates, renewalDue, type StoredCertificate } from './store';

/** Ob HAProxy unter diesem Namen ein anderes Zertifikat lädt als das zuletzt ausgestellte. */
function outdatedInPlace(cert: StoredCertificate): boolean {
  if (cert.createdAt === null) return false;
  try {
    const placed = new X509Certificate(fs.readFileSync(path.join(/*turbopackIgnore: true*/ HAPROXY_CERT_DIR, pemFileName(cert.mainDomain))));
    return placed.fingerprint256 !== new X509Certificate(certificateBundle(cert)).fingerprint256;
  } catch {
    // Es liegt keines dort: dann braucht es auch kein Ziel.
    return false;
  }
}

/**
 * Solange HAProxy zur Probe auf anderen Ports lauscht, erneuert noch der alte Server: über Port
 * 80 käme die Prüfung dort an, und zwei Stellen beantragten dieselben Zertifikate.
 */
function onTrial(): boolean {
  try {
    return trialPorts(fs.readFileSync(/*turbopackIgnore: true*/ HAPROXY_CFG, 'utf8')).length > 0;
  } catch {
    return false;
  }
}

export async function renewCertificates(): Promise<{ ok: boolean; output: string }> {
  if (onTrial()) return { ok: true, output: 'HAProxy läuft zur Probe auf anderen Ports. Erneuert wird erst danach.' };
  const lines: string[] = [];
  const renewed: string[] = [];
  let failed = false;
  for (const cert of listCertificates()) {
    if (!renewalDue(cert)) {
      // Neulich erneuert, aber HAProxy nahm es nicht an: noch ein Versuch.
      if (outdatedInPlace(cert)) renewed.push(cert.mainDomain);
      continue;
    }
    const { mainDomain, domains, server, hook, keyLength } = cert;
    const wait = cert.wait ?? (hook && hookWaits(hook) ? DEFAULT_DNS_WAIT : null);
    try {
      await issueCertificate({ domains, server, hook, wait, keyLength: keyLength ?? undefined }, (line) => lines.push(line));
      renewed.push(mainDomain);
      lines.push(`${mainDomain}: erneuert`);
    } catch (err) {
      failed = true;
      lines.push(`${mainDomain}: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (renewed.length > 0) {
    try {
      await deployRenewed(localServer(), renewed);
    } catch (err) {
      failed = true;
      lines.push(`Einsetzen: ${err instanceof Error ? err.message : err}`);
    }
  }
  return { ok: !failed, output: lines.join('\n').slice(-4000) };
}
