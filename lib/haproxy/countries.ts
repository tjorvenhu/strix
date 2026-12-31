/**
 * Länder sperren oder nur bestimmte zulassen: für alle Ziele (`protectionLines` in `config.ts`), an
 * einem Ziel und an einer TCP-Weiterleitung. Drei Stellen, dieselben Zeilen.
 *
 * ── Wo sie stehen ──
 *
 * Für alle im HTTPS-Frontend. An einem Ziel in jedem seiner Backends und nicht im Frontend, wo die
 * Sperren stehen: dort hinge die Regel an der Host-ACL, und die einer Wildcard trifft auch die
 * genauen Domains anderer Ziele darunter, die der Oberfläche eingeschlossen. Im Backend gilt sie genau
 * für das, was dieses Ziel bekommt, und kostet Anfragen an andere Ziele nichts. ACL-Namen gelten je
 * Abschnitt, deshalb heißen sie überall gleich.
 *
 * ── Wer keinem Land gehört ──
 *
 * - Private Adressen (`PRIVATE_NETWORKS`: das eigene Netz, VPN, dieser Server) haben kein Land. Sie
 *   kommen immer durch.
 * - Eine öffentliche Adresse, die die GeoIP-Tabelle nicht kennt, kommt bei „diese sperren“ durch und
 *   bei „nur diese zulassen“ nicht: dort zählt, wer nachweislich aus einem der Länder kommt.
 *
 * ── Was immer durchkommt ──
 *
 * `ALWAYS_OPEN`, als ganzer Pfad und nicht als Anfang: HAProxy löst `..` nicht auf, die Anwendung
 * dahinter oft schon, und mit `/.well-known/acme-challenge/../../` wäre sonst jede Seite offen.
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-target-options.ts`).
 */

import { parseAddress } from '../geoip/format';
import { addressInNetwork } from '../geoip/networks';
import { msg, type Message } from '../i18n/translate';
import { chunks, clean, VALUES_PER_LINE } from './blocks';

export interface CountryRule {
  /** ISO-Codes aus zwei Großbuchstaben, sortiert. Besucher von dort werden abgewiesen. */
  blockedCountries: string[];
  /** Gesetzt heißt: nur Besucher von dort kommen durch. Neben `blockedCountries` nie. */
  allowedCountries: string[];
}

export const NO_COUNTRIES: CountryRule = { blockedCountries: [], allowedCountries: [] };

export const GEO_BLOCK_DIR = '/etc/haproxy/strix-geo';

export function geoBlockFile(country: string): string {
  return `${GEO_BLOCK_DIR}/${country}.lst`;
}

const BLOCKED_ACL = 'strix_blocked_countries';
const ALLOWED_ACL = 'strix_allowed_countries';

/** Adressen ohne Land, darunter die der Anbieter hinter gemeinsamer Adresse (100.64.0.0/10), die auch Tailscale vergibt. */
export const PRIVATE_NETWORKS: readonly string[] = [
  '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', '127.0.0.0/8', '::1', 'fc00::/7', 'fe80::/10',
];

/**
 * Die Prüfung einer Zertifizierungsstelle kommt aus wechselnden Ländern, der Abgleich vom Hauptknoten,
 * der woanders stehen kann. Beide weisen sich selbst aus.
 */
const ALWAYS_OPEN = '{ path_reg ^/([.]well-known/acme-challenge/[A-Za-z0-9_-]+|api/sync/node)$ }';

const REJECT = {
  http: 'http-request deny deny_status 403 if ',
  tcp: 'tcp-request connection reject if ',
} as const;
/** Was die Zeilen abweisen: Anfragen eines Ziels oder Verbindungen einer TCP-Weiterleitung. */
export type CountryScope = keyof typeof REJECT;

/** Die Regel aus einer Eingabe, in der sie fehlen darf. */
export const countriesOf = (input: Partial<CountryRule>): CountryRule => ({
  blockedCountries: input.blockedCountries ?? [],
  allowedCountries: input.allowedCountries ?? [],
});

export const hasCountries = (rule: CountryRule): boolean => rule.blockedCountries.length + rule.allowedCountries.length > 0;

/**
 * `spared`: was hinter der Bedingung steht. Nur zum Wiedererkennen der Fassung von früher, die weder
 * `ALWAYS_OPEN` kannte noch einen anderen Namen für die Ausnahme (`parseProtection`).
 */
export function countryLines(rule: CountryRule, scope: CountryScope, spared = scope === 'http' ? ` !${ALWAYS_OPEN}` : ''): string[] {
  const fromFiles = (acl: string, countries: readonly string[]) =>
    // Zwei Wörter je Land (`-f <datei>`).
    chunks(countries, VALUES_PER_LINE / 2).map((part) => `acl ${acl} src ${part.map((code) => `-f ${geoBlockFile(code)}`).join(' ')}`);
  return [
    ...(rule.blockedCountries.length > 0
      ? [...fromFiles(BLOCKED_ACL, rule.blockedCountries), `${REJECT[scope]}${BLOCKED_ACL}${spared}`]
      : []),
    ...(rule.allowedCountries.length > 0
      ? [
          ...fromFiles(ALLOWED_ACL, rule.allowedCountries),
          `acl ${ALLOWED_ACL} src ${PRIVATE_NETWORKS.join(' ')}`,
          `${REJECT[scope]}!${ALLOWED_ACL}${spared}`,
        ]
      : []),
  ];
}

const COUNTRY_LINE = new RegExp(`(^|[\\s!])(${BLOCKED_ACL}|${ALLOWED_ACL})(\\s|$)`);
const COUNTRY_FILE = new RegExp(`${GEO_BLOCK_DIR}/([A-Z]{2})\\.lst`, 'g');

/** Ob eine Zeile zu einer Länderregel gehört. */
export const isCountryLine = (line: string): boolean => COUNTRY_LINE.test(line);

const filesOf = (lines: readonly string[], acl: string): string[] =>
  lines.filter((line) => line.startsWith(`acl ${acl} `)).flatMap((line) => [...line.matchAll(COUNTRY_FILE)].map((match) => match[1]));

/** Was die Zeilen nennen, ohne zu prüfen, ob sie so dastehen, wie Strix sie schreibt. */
export function guessCountries(lines: readonly string[]): CountryRule {
  return { blockedCountries: filesOf(lines, BLOCKED_ACL), allowedCountries: filesOf(lines, ALLOWED_ACL) };
}

/** Die Regel aus ihren Zeilen. `null`: so hätte Strix sie nicht geschrieben. */
export function readCountryLines(lines: readonly string[], scope: CountryScope): CountryRule | null {
  const rule = guessCountries(lines);
  return validateCountries(rule) === null && countryLines(rule, scope).join('\n') === lines.join('\n') ? rule : null;
}

/**
 * Die Länder, deren Listen die Konfiguration lädt, auch aus einem Block, der sonst nicht lesbar ist: die
 * Dateien müssen liegen, sobald eine Zeile auf sie zeigt, sonst lehnt HAProxy die ganze Datei ab.
 */
export function geoBlockCountries(text: string): string[] {
  const { blockedCountries, allowedCountries } = guessCountries(text.split('\n').map((line) => clean(line).replace(/\s+/g, ' ')));
  return [...new Set([...blockedCountries, ...allowedCountries])].sort();
}

/* ── Eingabe ── */

const codes = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.map((entry) => String(entry).trim().toUpperCase()).filter(Boolean))].sort() : [];

/** Aus einem Request-Rumpf, normalisiert und nicht geprüft. */
export function readCountries(raw: Readonly<Record<string, unknown>>): CountryRule {
  return { blockedCountries: codes(raw.blockedCountries), allowedCountries: codes(raw.allowedCountries) };
}

export function validateCountries(rule: CountryRule): Message | null {
  for (const list of [rule.blockedCountries, rule.allowedCountries]) {
    const seen = new Set<string>();
    for (const code of list) {
      if (!/^[A-Z]{2}$/.test(code) || code === 'ZZ') {
        return msg('Kein Ländercode: {code}. Erwartet werden zwei Buchstaben wie DE.', { code });
      }
      if (seen.has(code)) return msg('Das Land {code} steht doppelt in der Liste.', { code });
      seen.add(code);
    }
  }
  return rule.blockedCountries.length > 0 && rule.allowedCountries.length > 0
    ? msg('Entweder Länder sperren oder nur bestimmte zulassen: beides zugleich geht nicht.')
    : null;
}

/**
 * Ein Teil-Patch: wer nur eine der beiden Listen nennt und sie füllt, stellt um. Sonst stünden nachher
 * beide da, und der Aufrufer bekäme einen Fehler für etwas, das er nicht geschickt hat.
 */
export function mergeCountries(current: CountryRule, given: Readonly<Record<string, unknown>>): Record<keyof CountryRule, unknown> {
  const fills = (key: keyof CountryRule) => Array.isArray(given[key]) && given[key].length > 0;
  return {
    blockedCountries: 'blockedCountries' in given ? given.blockedCountries : fills('allowedCountries') ? [] : current.blockedCountries,
    allowedCountries: 'allowedCountries' in given ? given.allowedCountries : fills('blockedCountries') ? [] : current.allowedCountries,
  };
}

/* ── Dieselbe Entscheidung in JavaScript ── */

/** Ob Besucher aus einem Land abgewiesen werden. */
export function refusesCountry({ blockedCountries, allowedCountries }: CountryRule, country: string): boolean {
  return allowedCountries.length > 0 ? !allowedCountries.includes(country) : blockedCountries.includes(country);
}

/** Ob die Regel eine Adresse abweist. `country: null` heißt: die Tabelle kennt keins. */
export function refusesAddress(rule: CountryRule, ip: string, country: string | null): boolean {
  if (country !== null) return refusesCountry(rule, country);
  return rule.allowedCountries.length > 0 && parseAddress(ip) !== null && !PRIVATE_NETWORKS.some((network) => addressInNetwork(ip, network));
}
