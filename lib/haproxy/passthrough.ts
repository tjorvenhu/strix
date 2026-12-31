/**
 * TLS durchreichen: eine Domain auf Port 443, deren Verbindung HAProxy nicht öffnet. Es liest nur den
 * Namen, den der Browser beim Aufbau nennt (SNI), und reicht alles andere ans Ziel weiter. Das Zertifikat
 * liegt dort. Für alles, was HAProxy in einer Anfrage lesen müsste, gibt es deshalb nichts einzustellen.
 *
 * In der Datei ist so ein Ziel ein Backend in seiner Gruppe. Seine Domains stehen darin als ACL `sni_<id>`, die
 * keine Regel benutzt, wie bei `portal_<id>`. Wer danach verteilt, steht einmal für alle in `listeners.ts`.
 *
 * Rein und ohne Import aus `config.ts`: das braucht die Domains, um eine doppelte abzulehnen.
 */

import { chunks, clean } from './blocks';

export interface PassthroughEntry {
  id: string;
  domains: string[];
}

export const passthroughAclFor = (id: string): string => `sni_${id}`;

/** So heißt jedes dieser Backends vorn. Daran erkennt die Statistik, was in keinem Frontend mitzählt (`stats-parse.ts`). */
export const PASSTHROUGH_PREFIX = 'tls_';

/** Das Frontend, das Port 443 nach dem Namen verteilt, und das Backend, über das `public_https` alles Übrige bekommt (`listeners.ts`). */
export const SNI_FRONTEND = 'strix_sni';
export const HTTPS_RELAY = 'strix_https';

const isWildcard = (domain: string) => domain.startsWith('*.');

/** Eine Bedingung je Zeile: genaue Namen, dann Endungen. */
export function nameConditions(fetch: string, domains: readonly string[]): string[] {
  return [
    ...chunks(domains.filter((domain) => !isWildcard(domain))).map((part) => `${fetch} -i ${part.join(' ')}`),
    ...chunks(domains.filter(isWildcard)).map((part) => `${fetch} -m end -i ${part.map((domain) => domain.slice(1)).join(' ')}`),
  ];
}

export const passthroughAclLines = (id: string, domains: readonly string[]): string[] =>
  nameConditions('req.ssl_sni', domains).map((condition) => `acl ${passthroughAclFor(id)} ${condition}`);

const ACL = /^acl sni_(\S+) req\.ssl_sni (-m end )?-i (.+)$/;

/** Die Domains aus den ACL-Zeilen eines Ziels. `null`: keine, oder nicht so, wie Strix sie schreibt. */
export function readPassthroughAcl(id: string, lines: readonly string[]): string[] | null {
  const domains = lines.flatMap((line) => {
    const match = ACL.exec(line);
    return match ? match[3].split(/\s+/).map((name) => (match[2] ? `*${name}` : name)) : [];
  });
  return domains.length > 0 && passthroughAclLines(id, domains).join('\n') === lines.join('\n') ? domains : null;
}

/** Alle Ziele dieser Art, ohne die ganze Datei zu deuten. */
export function passthroughEntries(text: string): PassthroughEntry[] {
  const lines = new Map<string, string[]>();
  for (const raw of text.split('\n')) {
    const line = clean(raw);
    const id = ACL.exec(line)?.[1];
    if (id) lines.set(id, [...(lines.get(id) ?? []), line]);
  }
  return [...lines].flatMap(([id, own]) => {
    const domains = readPassthroughAcl(id, own);
    return domains ? [{ id, domains }] : [];
  });
}

/** Das Ziel, das eine dieser Domains wörtlich schon durchreicht. Eine Wildcard daneben ist kein Konflikt: der genauere Name gewinnt. */
export function passthroughConflict(entries: readonly PassthroughEntry[], domains: readonly string[]): { domain: string; id: string } | null {
  for (const domain of domains) {
    const hit = entries.find((entry) => entry.domains.some((own) => own.toLowerCase() === domain.toLowerCase()));
    if (hit) return { domain, id: hit.id };
  }
  return null;
}

/* ── Wer welchen Namen bekommt ── */

export interface NameRule {
  /** Eine Domain oder eine Wildcard. */
  name: string;
  /** Das Ziel, das ihn durchreicht. `null`: HAProxy öffnet die Verbindung selbst. */
  id: string | null;
}

/** Ob eine Wildcard diesen Namen oder diese engere Wildcard trifft, in jeder Tiefe wie `-m end`. */
export const under = (wildcard: string, name: string) =>
  // Gleich lang sind auch `*.example.org` und `a.example.org`.
  name.length >= wildcard.length && name.toLowerCase() !== wildcard.toLowerCase() && name.toLowerCase().endsWith(wildcard.slice(1).toLowerCase());

/**
 * Die Namen in der Reihenfolge, in der HAProxy sie prüft: der genauere zuerst. Von den Domains der übrigen Ziele
 * stehen nur die da, die eine durchgereichte Wildcard sonst mitnähme.
 */
export function nameRules(entries: readonly PassthroughEntry[], httpDomains: readonly string[]): NameRule[] {
  const wildcards = entries.flatMap((entry) => entry.domains.filter(isWildcard));
  const rules: NameRule[] = [
    ...entries.flatMap(({ id, domains }) => domains.map((name) => ({ name, id }))),
    ...httpDomains.filter((name) => wildcards.some((wildcard) => under(wildcard, name))).map((name) => ({ name, id: null })),
  ];
  const rank = ({ name }: NameRule) => (isWildcard(name) ? name.length : Number.MAX_SAFE_INTEGER);
  return rules.sort((a, b) => rank(b) - rank(a));
}

/** Welches Ziel die Verbindungen zu diesem Namen durchreicht. `null`: keines, HAProxy öffnet sie selbst. */
export function passedTo(entries: readonly PassthroughEntry[], httpDomains: readonly string[], host: string): string | null {
  return nameRules(entries, httpDomains).find(({ name }) => (isWildcard(name) ? under(name, host) : name.toLowerCase() === host.toLowerCase()))?.id ?? null;
}

/** Aufeinanderfolgende Namen mit demselben Ziel, je als Bedingungen. */
export function groupedRules(rules: readonly NameRule[], fetch: string): { id: string | null; condition: string }[] {
  const groups: { id: string | null; names: string[] }[] = [];
  for (const { name, id } of rules) {
    const last = groups.at(-1);
    if (last && last.id === id && isWildcard(last.names[0]) === isWildcard(name)) last.names.push(name);
    else groups.push({ id, names: [name] });
  }
  return groups.flatMap(({ id, names }) => nameConditions(fetch, names).map((condition) => ({ id, condition })));
}
