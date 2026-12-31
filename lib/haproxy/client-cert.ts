/**
 * Client-Zertifikate (mTLS) je Ziel: hinein kommt nur, wer ein Zertifikat einer hinterlegten
 * Zertifizierungsstelle vorzeigt (`required`), oder HAProxy fragt danach und lässt auch ohne durch.
 *
 * ── Gefragt wird je Domain ──
 *
 * Ob HAProxy nach einem Zertifikat fragt, entscheidet sich beim Aufbau der Verbindung, bevor es eine
 * Anfrage gibt. An der `bind`-Zeile gilt `verify` für jede Domain, und jeder Browser bekäme auf jeder Website
 * die Frage nach einem Zertifikat. Deshalb steht es je Name in einer Liste, die HAProxy vor dem Ordner
 * der Zertifikate liest (`crt-list`):
 *
 *     /etc/haproxy/certs/app.example.org.pem [ca-file … verify required crl-file …] app.example.org
 *
 * Die Liste ist abgeleitet: aus den Zielen in `haproxy.cfg`, den Dateien im Ordner der Zertifikate und den
 * Sperrlisten. Strix schreibt sie vor jeder Prüfung und jedem Neuladen (`provision.ts`). Was gilt, steht als
 * ACL `strix_mtls` im Backend des Ziels, die keine Regel benutzt, wie bei `portal_<id>`.
 *
 * ── Jede Datei, die den Namen abdeckt ──
 *
 * HAProxy wählt je Schlüsselart (EC, RSA) das erste passende Zertifikat und nimmt eines mit Wildcard, wenn es
 * unter dem genauen Namen keines dieser Art gibt. Stünde in der Liste nur eines, käme ein Besucher mit der
 * anderen Art an der Frage vorbei. Umgekehrt trifft eine Wildcard auch genaue Domains anderer Ziele: die stehen
 * ohne Zusatz in der Liste.
 *
 * ── SNI und Host ──
 *
 * Geprüft wird das Zertifikat zu dem Namen, unter dem die Verbindung entstand. Welches Ziel eine Anfrage
 * erreicht, entscheidet der Host in ihr. Ohne Vergleich öffnete jemand eine Verbindung zu einer offenen Domain und
 * fragte darin nach der geschützten. Verschiedene Namen bekommen deshalb 421. Das ist kein Angriff allein: ein
 * Browser benutzt eine Verbindung für mehrere Domains, wenn ihr Zertifikat sie abdeckt. Auf 421 öffnet er eine neue.
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-tls-edge.ts`).
 */

import { msg, type Message } from '../i18n/translate';
import { headerKey, isStripHeadersRule, stripHeadersRule } from './strip-headers';
import { isUsableHeader, USER_HEADER_FIELDS, type UserHeaders } from './user-headers';

export interface ClientCert {
  /** Name der hinterlegten Zertifizierungsstelle (`backend-ca.ts`). */
  ca: string;
  /** Ohne gültiges Zertifikat kommt niemand hinein. `false`: gefragt wird, durch kommt jeder. */
  required: boolean;
  /** In welcher Kopfzeile das Ziel den Namen aus dem Zertifikat bekommt. `null`: gar nicht. */
  header: string | null;
}

export const CLIENT_CERT_HEADER = 'X-SSL-Client-CN';
export const CLIENT_CERT_DIR = '/etc/haproxy/strix-mtls';
export const CLIENT_CERT_LIST = `${CLIENT_CERT_DIR}/domains.list`;

/** Dieselbe Form wie `isValidCaName` in `config.ts`, das diese Datei benutzt. */
const CA_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function validateClientCert(
  cert: ClientCert | null | undefined,
  others: { fixed: readonly { name: string }[]; userHeaders: UserHeaders | null | undefined }
): Message | null {
  if (!cert) return null;
  if (!CA_NAME.test(cert.ca)) return msg('Wählen Sie die Zertifizierungsstelle, deren Client-Zertifikate gelten.');
  if (cert.header === null) return null;
  if (!isUsableHeader(cert.header)) {
    return msg('In der Kopfzeile „{name}“ lässt sich der Name aus dem Zertifikat nicht weitergeben. Nehmen Sie einen Namen wie X-SSL-Client-CN.', { name: cert.header });
  }
  const key = headerKey(cert.header);
  const users = others.userHeaders ? USER_HEADER_FIELDS.map((field) => others.userHeaders![field] ?? '') : [];
  if ([...others.fixed.map((rule) => rule.name), ...users].some((name) => headerKey(name) === key)) {
    return msg('Die Kopfzeile {name} ist an diesem Ziel schon vergeben.', { name: cert.header });
  }
  return null;
}

/** Aus einem Request-Rumpf. `undefined`: nicht genannt. */
export function readClientCertInput(value: unknown): ClientCert | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Partial<Record<keyof ClientCert, unknown>>;
  return {
    ca: String(raw.ca ?? '').trim().toLowerCase(),
    // Nur ein ausdrückliches Nein lässt jeden durch.
    required: raw.required !== false,
    header: String(raw.header ?? '').trim() || null,
  };
}

/* ── Die Zeilen im Backend ──
 *
 * Im Backend und nicht im Frontend wie die Sperren: dort träfe die Bedingung einer Wildcard auch genaue Domains, die zu
 * anderen Zielen gehören. So prüft, wer die Anfrage bekommt. Ohne Zertifikat scheitert schon die Verbindung, was hier
 * steht, hält nur auf, wer über eine andere Domain kommt. */

const MISDIRECTED = 'http-request return status 421 content-type "text/plain; charset=utf-8" string "Misdirected Request" hdr Cache-Control no-store';

/** Steuerzeichen fallen weg: ein Zeilenumbruch im Namen begänne eine zweite Kopfzeile. */
const NAME = 'ssl_c_s_dn(cn),regsub([[:cntrl:]],,g)';

export function clientCertLines(cert: ClientCert | null | undefined): string[] {
  if (!cert) return [];
  return [
    `acl strix_mtls str(.) -m str -- ${cert.required ? 'required' : 'optional'} ${cert.ca}`,
    'http-request set-var(txn.strix_host) req.hdr(host),host_only,lower',
    `${MISDIRECTED} if !{ ssl_fc_sni,lower,strcmp(txn.strix_host) eq 0 }`,
    cert.required
      ? // Fällt auf, wenn die Liste einen Namen nicht kennt.
        'http-request deny deny_status 403 if !{ ssl_c_used }'
      : // Browser zeigen über HTTP/3 kein Zertifikat. Nach 421 kommen sie über HTTP/2 wieder und fragen danach.
        `${MISDIRECTED} if { req.ver 3.0 } !{ ssl_c_used }`,
    'http-request deny deny_status 403 if { ssl_c_used } !{ ssl_c_verify 0 }',
    ...(cert.header
      ? [stripHeadersRule([cert.header]), `http-request set-header ${cert.header} "%[${NAME}]" if { ssl_c_used } { ssl_c_s_dn(cn) -m len gt 0 }`]
      : []),
  ];
}

const ACL = /^acl strix_mtls str\(\.\) -m str -- (required|optional) (\S+)$/;
const FIXED = new Set([...clientCertLines({ ca: 'x', required: true, header: null }), ...clientCertLines({ ca: 'x', required: false, header: null })].slice(1));

/** Ob eine Zeile hierher gehört. Ob sie gilt, sagt erst `readClientCert`. Die Zeilen von `user-headers.ts` sind vorher dran. */
export const isClientCertLine = (line: string): boolean =>
  ACL.test(line) || FIXED.has(line) || isStripHeadersRule(line) || (line.startsWith('http-request set-header ') && line.includes(`"%[${NAME}]"`));

/** Nur vollständig, wie die Sperren. */
export function readClientCert(lines: readonly string[]): ClientCert | null {
  const match = ACL.exec(lines[0] ?? '');
  if (!match) return null;
  const header = /^http-request set-header (\S+) /.exec(lines.at(-1) ?? '')?.[1] ?? null;
  const cert: ClientCert = { ca: match[2], required: match[1] === 'required', header };
  const valid = CA_NAME.test(cert.ca) && (header === null || isUsableHeader(header));
  return valid && clientCertLines(cert).join('\n') === lines.join('\n') ? cert : null;
}

/* ── Die Liste der Namen ── */

/** Ein Ziel, soweit die Liste es braucht. */
interface ListedService {
  domains: readonly string[];
  clientCert: ClientCert | null;
}

export const usesClientCerts = (text: string): boolean => text.split('\n').some((line) => ACL.test(line.trim()));

/** Die Stellen, gegen deren Zertifikate Besucher geprüft werden. */
export const clientCertAuthorities = (text: string): string[] => [
  ...new Set(text.split('\n').flatMap((line) => ACL.exec(line.trim())?.[2] ?? [])),
];

/**
 * Der Inhalt von `CLIENT_CERT_LIST`. `files`: die Dateien im Ordner der Zertifikate, in der Reihenfolge, in der HAProxy
 * sie liest. `covers`: ob ein Name aus einem Zertifikat eine Domain abdeckt (`certCovers`).
 */
export function renderClientCertList(
  services: readonly ListedService[],
  files: readonly { path: string; domains: readonly string[] }[],
  authority: (name: string) => { file: string; crl: string | null },
  covers: (pattern: string, domain: string) => boolean
): string {
  const asked = services.filter((service) => service.clientCert !== null);
  const wildcards = asked.flatMap((service) => service.domains.filter((domain) => domain.startsWith('*.')));
  const lines: string[] = [];
  const add = (domain: string, options: string) => {
    for (const file of files) {
      if (file.domains.some((name) => covers(name, domain))) lines.push(`${file.path}${options} ${domain}`);
    }
  };
  for (const { domains, clientCert } of asked) {
    const { file, crl } = authority(clientCert!.ca);
    const verify = `verify ${clientCert!.required ? 'required' : 'optional'}`;
    for (const domain of domains) add(domain, ` [ca-file ${file} ${verify}${crl ? ` crl-file ${crl}` : ''}]`);
  }
  for (const service of services) {
    if (service.clientCert) continue;
    for (const domain of service.domains) {
      if (!domain.startsWith('*.') && wildcards.some((wildcard) => covers(wildcard, domain))) add(domain, '');
    }
  }
  // Ohne `strict-sni` bekommt ein Besucher ohne Namen das zuerst geladene Zertifikat. Das bleibt das erste des Ordners.
  const first = files[0] ? [`${files[0].path} strix.invalid`] : [];
  return lines.length > 0 ? `${[...first, ...lines].join('\n')}\n` : '';
}
