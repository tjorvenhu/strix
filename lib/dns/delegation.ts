/**
 * Delegation: für Domains, bei deren Anbieter Strix keinen Zugang hat. Die Regeln stehen in
 * `delegation-rules.ts`, hier die Abfrage und der Weg, den ein TXT-Eintrag nimmt.
 *
 * ── Eine Prüfung ──
 *
 * `checkDelegation` läuft hinter dem Knopf „Prüfen“ und vor jedem Antrag, beim Ausstellen wie
 * beim Erneuern. Fehlt der CNAME, scheitert der Antrag so hier, mit einem Satz, der sagt, was
 * fehlt, und nicht bei der Zertifizierungsstelle, wo er gegen ein Kontingent zählt.
 *
 * ── Wer gefragt wird ──
 *
 * Die Nameserver der Domain selbst: der Resolver des Servers merkt sich ein „gibt es nicht" bis zu
 * eine Stunde, und genau davor hat der Benutzer den Eintrag angelegt. Ein Netz mit eigenem DNS
 * führt oft eine innere Fassung der Domain, in der der CNAME nicht steht. Die
 * Zertifizierungsstelle sieht die äußere. Findet sich innen nichts, fragt Strix deshalb auch
 * öffentliche Resolver, und erst dann fehlt er.
 */

import { Resolver } from 'node:dns/promises';
import { ApiError } from '../api';
import { decrypt } from '../crypto';
import { listAll } from '../db';
import { msg, translate, type Locale } from '../i18n';
import { COLLECTIONS, type DnsDelegation } from '../types';
import { reachAcmeDns, updateAcmeDns, type AcmeDnsAccess } from './acme-dns';
import { providerRoute, type ChallengeRoute } from './challenge-record';
import {
  challengeName,
  delegatedDomain,
  judgeDelegation,
  type DelegationFacts,
  type DelegationVerdict,
  type DelegationView,
} from './delegation-rules';
import { nameserverAddresses, zoneCandidates } from './nameservers';
import { providerFor } from './provider';
import { dnsProviderInfo } from './provider-info';
import { listZoneRows, tokenOf } from './store';
import { matchZone, normalizeDomain, providerOf } from './zones';

export async function listDelegationRows(): Promise<DnsDelegation[]> {
  const rows = await listAll<DnsDelegation>(COLLECTIONS.DNS_DELEGATIONS);
  return rows.sort((a, b) => a.domain.localeCompare(b.domain, 'de'));
}

/** Die Domains, die über eine Delegation geprüft werden, ohne `*.`. */
export async function delegatedDomains(): Promise<string[]> {
  return (await listDelegationRows()).map((row) => row.domain);
}

/* ── Nachsehen ── */

/** Cloudflare und Quad9. Nur für Namen, die ohnehin öffentlich stehen müssen. */
const PUBLIC_RESOLVERS = ['1.1.1.1', '9.9.9.9'];

/** So viele Sprünge, dann ist es eine Schleife. */
const MAX_HOPS = 8;

const NOTHING_THERE = new Set(['ENOTFOUND', 'ENODATA']);

const resolverAt = (servers?: string[]) => {
  const resolver = new Resolver({ timeout: 2_500, tries: 1 });
  if (servers) resolver.setServers(servers);
  return resolver;
};

/** Was ein Resolver sagt. Leer: es gibt nichts. `null`: er antwortet nicht. */
async function answers<T>(query: Promise<T[]>): Promise<T[] | null> {
  return query.catch((err: unknown) => (NOTHING_THERE.has(String((err as { code?: string }).code)) ? [] : null));
}

/** Eine Frage erst an die zuständigen Nameserver, sonst an den Resolver selbst. */
async function askZone<T>(resolver: Resolver, name: string, query: (at: Resolver) => Promise<T[]>): Promise<T[] | null> {
  // Ohne das erste Label: hinter einem CNAME nennte die Frage sonst die Nameserver seines Ziels.
  const servers = await nameserverAddresses(resolver, name.split('.').slice(1).join('.')).catch(() => []);
  const direct = servers.length > 0 ? await answers(query(resolverAt(servers))) : null;
  return direct ?? answers(query(resolver));
}

async function followCname(resolver: Resolver, name: string, target: string): Promise<string[] | null> {
  const chain: string[] = [];
  for (let at = name; chain.length < MAX_HOPS; at = chain[chain.length - 1]) {
    const found = await askZone(resolver, at, (asked) => asked.resolveCname(at));
    if (found === null) return chain.length > 0 ? chain : null;
    if (found.length === 0) break;
    chain.push(normalizeDomain(found[0]));
    if (chain[chain.length - 1] === target) break;
  }
  return chain;
}

async function gatherFacts(domain: string, target: string): Promise<DelegationFacts> {
  const name = challengeName(domain);
  const own = resolverAt();
  const outside = resolverAt(PUBLIC_RESOLVERS);

  const inner = await followCname(own, name, target);
  if (inner?.includes(target)) return { chain: inner, txt: false, doubled: null, localOnly: false };
  // Eine Frage vorab: ohne Weg ins Internet liefe sonst jede folgende in ihre Frist.
  const open = (await answers(outside.resolveNs('org'))) !== null;
  const outer = open ? await followCname(outside, name, target) : null;
  const chain = outer !== null && (outer.length > 0 || !inner?.length) ? outer : inner;
  if (chain === null || chain.length > 0) return { chain, txt: false, doubled: null, localOnly: false };

  // Es fehlt. Zwei Gründe lassen sich nennen, und danach sucht man sonst lange.
  const resolver = outer === null ? own : outside;
  const [txt, ...doubled] = await Promise.all([
    askZone(resolver, name, (asked) => asked.resolveTxt(name)),
    ...zoneCandidates(domain).map(async (zone) => {
      const twice = `${name}.${zone}`;
      const found = await askZone(resolver, twice, (asked) => asked.resolveCname(twice));
      return found && found.length > 0 ? twice : null;
    }),
  ]);
  return { chain, txt: (txt?.length ?? 0) > 0, doubled: doubled.find((entry) => entry !== null) ?? null, localOnly: outer === null };
}

/** Der Weg zum Ziel, oder warum es keinen gibt. */
async function openTarget(row: DnsDelegation): Promise<ChallengeRoute> {
  if (row.kind === 'zone') {
    const zone = matchZone(row.target, await listZoneRows());
    if (!zone) {
      throw new ApiError(
        msg('Der Eintrag zeigt auf {target}, aber diese Zone ist nicht mehr unter DNS angebunden. Binden Sie sie wieder an.', { target: row.target }),
        409
      );
    }
    return providerRoute({
      provider: providerFor(zone),
      token: tokenOf(zone),
      zone: { id: zone.zoneId, name: zone.name },
      name: row.target,
      ownServer: dnsProviderInfo(providerOf(zone)).own,
    });
  }

  const server = row.server ?? '';
  let access: AcmeDnsAccess;
  try {
    access = JSON.parse(decrypt(row.access ?? '')) as AcmeDnsAccess;
  } catch {
    throw new ApiError(
      msg('Der Zugang zum acme-dns-Server lässt sich nicht entschlüsseln. Entfernen Sie den CNAME-Weg für {domain} und richten Sie ihn neu ein.', { domain: row.domain }),
      409
    );
  }
  return {
    name: row.target,
    zone: null,
    ownServer: false,
    visibleLimitMs: 0,
    async place(value) {
      await updateAcmeDns(server, access, value);
      return async () => undefined;
    },
  };
}

/** Steht der CNAME, und kann Strix am Ziel etwas eintragen? Wirft nicht. */
export async function checkDelegation(row: DnsDelegation): Promise<DelegationVerdict> {
  const verdict = judgeDelegation(row.domain, row.target, await gatherFacts(row.domain, row.target));
  if (verdict.state !== 'ok') return verdict;
  try {
    await openTarget(row);
    if (row.server) await reachAcmeDns(row.server);
    return verdict;
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return { state: 'target', message: { text: err.text, params: err.params } };
  }
}

/**
 * Der Weg für den TXT-Eintrag dieser Domain, geprüft. `null`: für sie gibt es keine Delegation.
 * Ließ sich nicht nachsehen (`unknown`), versucht Strix es trotzdem: das letzte Wort hat die
 * Zertifizierungsstelle.
 */
export async function delegationRoute(domain: string, log: (line: string) => void): Promise<ChallengeRoute | null> {
  const row = (await listDelegationRows()).find((entry) => entry.domain === delegatedDomain(domain));
  if (!row) return null;
  const { state, message } = await checkDelegation(row);
  if (state !== 'ok' && state !== 'unknown') throw new ApiError(message, 409);
  if (state === 'unknown') log(new ApiError(message).message);
  return openTarget(row);
}

export async function viewDelegation(row: DnsDelegation, locale: Locale): Promise<DelegationView> {
  const { state, message } = await checkDelegation(row);
  return {
    id: row.$id,
    domain: row.domain,
    kind: row.kind,
    server: row.server,
    record: { type: 'CNAME', name: challengeName(row.domain), value: row.target },
    state,
    message: translate(locale, message.text, message.params),
  };
}
