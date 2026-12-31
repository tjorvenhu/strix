/**
 * HAProxy zum Mitnehmen: alles unter `/etc/haproxy` (Konfiguration, Zertifikate, Fehlerseiten,
 * Listen), dazu ein Compose-File und eine kurze Anleitung. Entpackt und gestartet läuft der
 * Reverse-Proxy weiter, auch wenn es Strix nicht mehr gibt.
 *
 * Was HAProxy allein nicht kann, steht in der Anleitung: Zertifikate erneuern, Sperrlisten
 * auffrischen, auch die für Client-Zertifikate, die Anmeldung vor Websites, die nur bestimmte Benutzer erreichen, und
 * am Captive Portal.
 *
 * Geprüft in `tests/backup/standalone.test.ts`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { listedCas } from '../haproxy/backend-ca';
import { BACKEND_CA_DIR, parseHaproxyConfig } from '../haproxy/config';
import { parseStreams, streamLabel } from '../haproxy/streams';
import { visitorAuthorities, type VisitorAuthority } from '../haproxy/visitor-authorities';

/** Der Ordner im Archiv. */
export const STANDALONE_DIR = 'haproxy-standalone';

/** Zwischenstände und Kopien, die Strix neben die Dateien legt. HAProxy liest sie nicht. */
const LEFT_OUT = [/^haproxy\.cfg\.backup-/, /\.strix-(new|previous|original)$/, /^\.strix-/];

export function belongsIntoStandalone(name: string): boolean {
  return !LEFT_OUT.some((pattern) => pattern.test(name));
}

/** Wie der Container im Stack läuft, nur ohne den Master-Socket, über den Strix neu lädt. */
export function standaloneCompose(image: string): string {
  return `# HAProxy ohne Strix. Start: docker compose up -d
# HAProxy without Strix. Start: docker compose up -d
name: haproxy-standalone

services:
  haproxy:
    image: ${image}
    container_name: haproxy
    restart: unless-stopped
    network_mode: host
    user: root
    command: ["haproxy", "-W", "-f", "/etc/haproxy/haproxy.cfg"]
    volumes:
      - ./haproxy:/etc/haproxy:ro
    tmpfs:
      - /run/haproxy
    ulimits:
      nofile:
        soft: 65536
        hard: 65536
`;
}

interface StandaloneFacts {
  image: string;
  createdAt: Date;
  /** Datei, Domain und Ablauf. */
  certificates: { file: string; domain: string; notAfter: string }[];
  /** Ziele, vor denen die Anmeldung von Strix steht. */
  userLocked: string[];
  /** Ziele und Ports, die angemeldete Adressen vom Captive Portal durchlassen. */
  signedIn: string[];
  /** Wogegen HAProxy die Client-Zertifikate der Besucher prüft. `usedBy`: die Domains. */
  visitors: Pick<VisitorAuthority, 'name' | 'kind' | 'expiresAt' | 'usedBy'>[];
}

function standaloneReadme({ image, createdAt, certificates, userLocked, signedIn, visitors }: StandaloneFacts): string {
  const ends = (crl: string, ca: string) =>
    visitors.map(({ name, kind, expiresAt, usedBy }) => `  ${expiresAt.slice(0, 10)}  ${kind === 'crl' ? crl : ca} ${name}: ${usedBy.join(', ')}`);
  const expiry = certificates.map((cert) => `  ${cert.notAfter.slice(0, 10)}  ${cert.domain}  (haproxy/certs/${cert.file})`);
  const list = (lines: string[], none: string) => (lines.length > 0 ? lines.join('\n') : `  ${none}`);
  const day = createdAt.toISOString().slice(0, 10);
  const version = image.includes(':') ? image.split(':').pop() : image;
  return `HAProxy ohne Strix (Stand ${day})
${'='.repeat(40)}

Der Ordner "haproxy" ist /etc/haproxy, so wie er auf Ihrem Server lag.
Er enthält private Schlüssel. Bitte sicher aufbewahren.

Mit Docker
  1. Auf dem alten Server Strix anhalten, die Ports 80 und 443 müssen frei sein.
  2. In diesem Ordner: docker compose up -d

Ohne Docker
  1. HAProxy ${version} oder neuer installieren.
  2. Den Inhalt von "haproxy" nach /etc/haproxy kopieren.
  3. Prüfen: haproxy -c -f /etc/haproxy/haproxy.cfg
  4. HAProxy neu starten.

Nach einer Änderung an haproxy.cfg
  docker compose restart

Was ohne Strix fehlt
  - Zertifikate erneuern sich nicht. Sie laufen ab am:
${list(expiry, 'keine Zertifikate')}
    Neue Dateien (Zertifikat, Kette und Schlüssel in einer) unter demselben Namen ablegen.
  - Sperrlisten bleiben auf dem heutigen Stand.
  - Diese Websites verlangen eine Anmeldung bei Strix und sind ohne nicht erreichbar:
${list(userLocked.map((domain) => `  ${domain}`), 'keine')}
  - Am Captive Portal meldet sich niemand mehr an. Hier kommt darüber niemand durch:
${list(signedIn.map((name) => `  ${name}`), 'nichts')}
  - Client-Zertifikate: Sperrlisten (CRL) holt niemand mehr. Nach diesen Tagen kommt an
    den genannten Websites niemand mehr hinein, auch nicht mit gültigem Zertifikat:
${list(ends('Sperrliste', 'Zertifizierungsstelle'), 'keine')}
    Vorher die neue Datei unter demselben Namen in haproxy/strix-ca ablegen und neu starten.


HAProxy without Strix (as of ${day})
${'='.repeat(40)}

The folder "haproxy" is /etc/haproxy as it was on your server.
It contains private keys. Please keep it safe.

With Docker
  1. Stop Strix on the old server, ports 80 and 443 have to be free.
  2. In this folder: docker compose up -d

Without Docker
  1. Install HAProxy ${version} or later.
  2. Copy the contents of "haproxy" to /etc/haproxy.
  3. Check: haproxy -c -f /etc/haproxy/haproxy.cfg
  4. Restart HAProxy.

After changing haproxy.cfg
  docker compose restart

What is missing without Strix
  - Certificates do not renew. They expire on:
${list(expiry, 'no certificates')}
    Put new files (certificate, chain and key in one) in place under the same name.
  - Blocklists stay as they are today.
  - These websites require signing in to Strix and are unreachable without it:
${list(userLocked.map((domain) => `  ${domain}`), 'none')}
  - Nobody can sign in at the captive portal any more. Nobody gets through that way here:
${list(signedIn.map((name) => `  ${name}`), 'nothing')}
  - Client certificates: nobody fetches revocation lists (CRL) any more. After these days
    nobody gets into the websites listed, not even with a valid certificate:
${list(ends('Revocation list', 'Certificate authority'), 'none')}
    Before that, put the new file into haproxy/strix-ca under the same name and restart.
`;
}

function readCertificates(dir: string): StandaloneFacts['certificates'] {
  const found: StandaloneFacts['certificates'] = [];
  for (const file of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    // Der Platzhalter antwortet nur, wo es kein Zertifikat gibt.
    if (!file.endsWith('.pem') || file.startsWith('000-')) continue;
    try {
      const cert = new X509Certificate(fs.readFileSync(path.join(/*turbopackIgnore: true*/ dir, file)));
      const domain = cert.subjectAltName?.replaceAll('DNS:', '') ?? cert.subject;
      found.push({ file, domain, notAfter: new Date(cert.validTo).toISOString() });
    } catch {
      // Keine lesbare Datei: dazu lässt sich nichts sagen.
    }
  }
  return found;
}

function readVisitors(copy: string, services: ReturnType<typeof parseHaproxyConfig>, now: Date): StandaloneFacts['visitors'] {
  const dir = path.join(/*turbopackIgnore: true*/ copy, path.posix.basename(BACKEND_CA_DIR));
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => /\.(pem|crl)$/.test(file)) : [];
  const authorities = listedCas(files.map((file) => ({ file, pem: fs.readFileSync(path.join(/*turbopackIgnore: true*/ dir, file), 'utf8') })));
  return visitorAuthorities(authorities, services, now.getTime()).map((entry) => ({
    ...entry,
    usedBy: services.filter((service) => entry.usedBy.includes(service.id)).flatMap((service) => service.domains),
  }));
}

/** Den Ordner zusammenstellen. `target` gibt es danach mit `STANDALONE_DIR` darin. */
export function writeStandalone(source: string, target: string, image: string, now = new Date()): void {
  const root = path.join(/*turbopackIgnore: true*/ target, STANDALONE_DIR);
  const copy = path.join(/*turbopackIgnore: true*/ root, 'haproxy');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.cpSync(source, copy, {
    recursive: true,
    filter: (file) => file === source || belongsIntoStandalone(path.basename(file)),
  });
  const config = fs.readFileSync(path.join(/*turbopackIgnore: true*/ copy, 'haproxy.cfg'), 'utf8');
  const services = parseHaproxyConfig(config);
  fs.writeFileSync(path.join(/*turbopackIgnore: true*/ root, 'docker-compose.yml'), standaloneCompose(image));
  fs.writeFileSync(
    path.join(/*turbopackIgnore: true*/ root, 'README.txt'),
    standaloneReadme({
      image,
      createdAt: now,
      certificates: readCertificates(path.join(/*turbopackIgnore: true*/ copy, 'certs')),
      userLocked: services.filter((service) => service.userLock).flatMap((service) => service.lockedDomains),
      signedIn: [
        ...services.filter((service) => service.portal).flatMap((service) => service.lockedDomains),
        ...parseStreams(config).filter((stream) => stream.portal).map(streamLabel),
      ],
      visitors: readVisitors(copy, services, now),
    })
  );
}
