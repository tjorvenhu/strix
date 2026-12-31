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
import { HAPROXY_CERT_DIR, HAPROXY_CFG, isWildcardDomain, parseHaproxyConfig, type HaproxyService } from '../haproxy/config';
import { trialPorts } from '../haproxy/trial-ports';
import { certificateUsers, pemFileName } from '../haproxy/certs';
import { hookWaits, DEFAULT_DNS_WAIT } from '../haproxy/challenge';
import { deployRenewed } from '../haproxy/provision';
import { localServer } from '../helpers';
import { issueCertificate } from './index';
import {
  certificateBundle,
  certificateLifetime,
  listCertificates,
  newestCertificates,
  renewalDue,
  type StoredCertificate,
} from './store';

const placedFile = (cert: StoredCertificate) =>
  path.join(/*turbopackIgnore: true*/ HAPROXY_CERT_DIR, pemFileName(cert.mainDomain));

/** Die Ziele aus `haproxy.cfg`. `null`: nicht lesbar. */
function routedServices(): HaproxyService[] | null {
  try {
    return parseHaproxyConfig(fs.readFileSync(/*turbopackIgnore: true*/ HAPROXY_CFG, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Ob HAProxy unter diesem Namen ein anderes Zertifikat lädt als das zuletzt ausgestellte, oder
 * keines, obwohl ein Ziel es braucht.
 */
function outdatedInPlace(cert: StoredCertificate): boolean {
  if (cert.createdAt === null) return false;
  if (!fs.existsSync(placedFile(cert))) return certificateUsers(cert, routedServices() ?? []).length > 0;
  try {
    const placed = new X509Certificate(fs.readFileSync(placedFile(cert)));
    return placed.fingerprint256 !== new X509Certificate(certificateBundle(cert)).fingerprint256;
  } catch {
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

/** Bis zu dieser Laufzeit reicht eine Prüfung am Tag nicht: ein eigener ACME-Server stellt oft für 24 Stunden aus. */
const SHORT_LIVED_MS = 4 * 24 * 60 * 60 * 1000;

function shortLived(cert: StoredCertificate): boolean {
  const lifetime = certificateLifetime(cert);
  return lifetime !== null && lifetime <= SHORT_LIVED_MS;
}

/** Ob ein kurz gültiges Zertifikat fällig ist oder ausgestellt und nicht eingesetzt. Gefragt wird stündlich. */
export function shortLivedDue(): boolean {
  const newest = newestCertificates();
  return listCertificates().some((cert) => shortLived(cert) && (renewalDue(cert) || waiting(cert, newest)));
}

/** Das neueste zu seinem Namen, und HAProxy lädt es nicht: das Einsetzen scheiterte. */
function waiting(cert: StoredCertificate, newest: ReadonlyMap<string, StoredCertificate>): boolean {
  return newest.get(cert.mainDomain.toLowerCase())?.dir === cert.dir && outdatedInPlace(cert);
}

/**
 * Die Namen ohne die zusätzlichen, die kein Ziel mehr nennt. `null`: es fiele keiner weg. Der
 * erste bleibt immer, nach ihm heißt das Zertifikat, und eine Wildcard ist oft auf Vorrat da.
 */
function stillUsed(domains: readonly string[]): string[] | null {
  const services = routedServices();
  if (!services) return null;
  const used = new Set(services.flatMap((service) => service.domains.map((domain) => domain.toLowerCase())));
  const kept = domains.filter((domain, index) => index === 0 || isWildcardDomain(domain) || used.has(domain.toLowerCase()));
  return kept.length < domains.length ? kept : null;
}

// Der tägliche und der stündliche Lauf können sich treffen: dann einer nach dem anderen.
type Renewal = { ok: boolean; output: string };
const g = globalThis as typeof globalThis & { __strixRenewal?: Promise<unknown>; __strixRenewals?: number };

/** Ob gerade erneuert wird, auch wenn ein Lauf nur auf den vorigen wartet. */
export const renewalRunning = (): boolean => (g.__strixRenewals ?? 0) > 0;

/** `onlyShort`: nur kurz gültige, für den stündlichen Lauf. */
export function renewCertificates(onlyShort = false): Promise<Renewal> {
  g.__strixRenewals = (g.__strixRenewals ?? 0) + 1;
  const run = (g.__strixRenewal ?? Promise.resolve())
    .then(() => renew(onlyShort))
    .finally(() => {
      g.__strixRenewals = (g.__strixRenewals ?? 1) - 1;
    });
  g.__strixRenewal = run.catch(() => undefined);
  return run;
}

async function renew(onlyShort: boolean): Promise<Renewal> {
  if (onTrial()) return { ok: true, output: 'HAProxy läuft zur Probe auf anderen Ports. Erneuert wird erst danach.' };
  const lines: string[] = [];
  const renewed: string[] = [];
  let failed = false;
  const newest = newestCertificates();
  for (const cert of listCertificates()) {
    if (onlyShort && !shortLived(cert)) continue;
    if (!renewalDue(cert)) {
      if (waiting(cert, newest)) renewed.push(cert.mainDomain);
      continue;
    }
    const { mainDomain, domains, server, hook, keyLength } = cert;
    const wait = cert.wait ?? (hook && hookWaits(hook) ? DEFAULT_DNS_WAIT : null);
    const issue = (names: string[]) =>
      issueCertificate({ domains: names, server, hook, wait, keyLength: keyLength ?? undefined }, (line) => lines.push(line));
    try {
      await issue(domains).catch(async (err: unknown) => {
        // Ein Name, den kein Ziel mehr trägt, hat oft keinen DNS-Eintrag mehr. An ihm sollen die übrigen nicht scheitern.
        const names = stillUsed(domains);
        if (!names) throw err;
        lines.push(`${mainDomain}: ${err instanceof Error ? err.message : err}`);
        lines.push(`${mainDomain}: noch ein Versuch ohne ${domains.filter((domain) => !names.includes(domain)).join(', ')}`);
        await issue(names);
      });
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
