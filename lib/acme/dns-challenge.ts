/**
 * DNS-01: ein TXT-Eintrag unter `_acme-challenge.<domain>`, gesetzt über dieselben Anbieter
 * wie der Bereich „DNS“ (`lib/dns/provider.ts`), mit den Zugangsdaten unter Zertifikate,
 * Ausstellung. Steht für die Domain ein CNAME bereit (`lib/dns/delegation.ts`), geht er an
 * dessen Ziel, egal welcher Anbieter gewählt ist.
 *
 * ── Warten, bis er zu sehen ist ──
 *
 * Die Zertifizierungsstelle fragt die Nameserver der Zone. Sieht einer den Eintrag noch nicht,
 * ist die Prüfung gescheitert und nicht vertagt. Deshalb fragt Strix sie vorher selbst, jeden
 * einzeln. Eine Zone im eigenen Netz ist von hier oft nicht zu fragen: für Anbieter, die man
 * selbst betreibt (`fixedWait`), gilt die eingestellte Wartezeit.
 */

import { Resolver, resolve4, resolveNs } from 'node:dns/promises';
import {
  DEFAULT_DNS_PORT,
  packAccess,
  readInfobloxAccess,
  rfc2136Access,
  validateRfc2136,
  DEFAULT_INFOBLOX_VIEW,
  DEFAULT_WAPI_VERSION,
} from '../dns/access';
import { providerRoute, type ChallengeRoute } from '../dns/challenge-record';
import { challengeName } from '../dns/delegation-rules';
import { providerFor } from '../dns/provider';
import { dnsProviderInfo } from '../dns/provider-info';
import { dnsProviderForHook, matchZone, type DnsProviderId } from '../dns/zones';
import { DEFAULT_DNS_WAIT } from '../haproxy/challenge';
import { findDnsProvider, zoneAccess } from '../haproxy/dns-credentials';
import type { Proof, Solver } from './client';

export interface DnsAccess {
  provider: DnsProviderId;
  token: string;
}

/** Die Schlüsseldatei von RFC 2136, wie `tsigKeyFile` sie schreibt. */
export function parseTsigKey(text: string): { keyName: string; algorithm: string; secret: string } | null {
  const keyName = /key\s+"?([^"\s{]+)"?\s*\{/.exec(text)?.[1];
  const algorithm = /algorithm\s+"?([^";\s]+)"?\s*;/.exec(text)?.[1];
  const secret = /secret\s+"?([^";\s]+)"?\s*;/.exec(text)?.[1];
  return keyName && algorithm && secret ? { keyName, algorithm, secret } : null;
}

/**
 * Der Zugang zu einem Anbieter aus den hinterlegten Angaben. `null`: es fehlt etwas, oder
 * diesen Anbieter kennt Strix nicht.
 */
export function dnsAccess(hook: string, conf: ReadonlyMap<string, string>, readFile: (path: string) => string | null): DnsAccess | null {
  const saved = (name: string) => conf.get(`SAVED_${name}`) || conf.get(name) || '';
  switch (hook) {
    case 'dns_nsupdate': {
      const key = parseTsigKey(readFile(saved('NSUPDATE_KEY')) ?? '');
      if (!key) return null;
      const input = { server: saved('NSUPDATE_SERVER'), port: saved('NSUPDATE_SERVER_PORT') || String(DEFAULT_DNS_PORT), ...key };
      return validateRfc2136(input) ? null : { provider: 'rfc2136', token: packAccess(rfc2136Access(input)) };
    }
    case 'dns_infoblox': {
      const creds = saved('Infoblox_Creds');
      const cut = creds.indexOf(':');
      const token = JSON.stringify({
        server: saved('Infoblox_Server'),
        username: creds.slice(0, Math.max(0, cut)),
        password: cut === -1 ? '' : creds.slice(cut + 1),
        view: saved('Infoblox_View') || DEFAULT_INFOBLOX_VIEW,
        wapiVersion: saved('Infoblox_WAPI') || DEFAULT_WAPI_VERSION,
        ca: readFile('infoblox-ca') ?? '',
      });
      return readInfobloxAccess(token) ? { provider: 'infoblox', token } : null;
    }
    default: {
      // Alle übrigen: je Feld eine Zeile unter seinem Namen.
      const credentials = findDnsProvider(hook);
      const provider = dnsProviderForHook(hook);
      if (!credentials || !provider) return null;
      const values = Object.fromEntries(credentials.fields.map(({ name }) => [name, saved(name)]));
      if (credentials.fields.some((field) => field.required && !values[field.name])) return null;
      return { provider, token: zoneAccess(credentials, values) };
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Placed {
  zone: string;
  name: string;
  value: string;
  limitMs: number;
}

/** So lange, bis jeder Nameserver der Zone alle Einträge zeigt. `false`: sie waren nicht zu fragen. */
async function visibleEverywhere(placed: readonly Placed[], log: (line: string) => void): Promise<boolean> {
  const start = Date.now();
  for (const zoneName of new Set(placed.map((entry) => entry.zone))) {
    const wanted = placed.filter((entry) => entry.zone === zoneName);
    const { limitMs } = wanted[0];
    const servers = await resolveNs(zoneName)
      .then((names) => Promise.all(names.map((name) => resolve4(name).catch(() => [] as string[]))))
      .then((lists) => lists.flat())
      .catch(() => [] as string[]);
    if (servers.length === 0) return false;
    const waiting = new Set(servers);
    const silent = new Map<string, number>();
    while (waiting.size > 0) {
      for (const server of [...waiting]) {
        const resolver = new Resolver({ timeout: 3_000, tries: 1 });
        resolver.setServers([server]);
        try {
          const seen = await Promise.all(
            wanted.map(async ({ name, value }) => (await resolver.resolveTxt(name)).some((chunks) => chunks.join('') === value))
          );
          if (seen.every(Boolean)) waiting.delete(server);
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (code === 'ENODATA' || code === 'ENOTFOUND') continue;
          // Dieser Nameserver antwortet hier nicht. Nach dem dritten Mal zählt er nicht mehr.
          const misses = (silent.get(server) ?? 0) + 1;
          silent.set(server, misses);
          if (misses >= 3) waiting.delete(server);
        }
      }
      if (waiting.size === 0) break;
      if (Date.now() > start + limitMs) throw new Error(`Der TXT-Eintrag für ${zoneName} ist nach ${Math.round(limitMs / 1000)} Sekunden noch nicht auf allen Nameservern.`);
      await sleep(3_000);
    }
    if ([...silent.values()].filter((misses) => misses >= 3).length === servers.length) return false;
    log(`${zoneName}: TXT-Eintrag ist auf allen Nameservern zu sehen`);
  }
  return true;
}

/** Wie lange gewartet wird, wenn die Nameserver von hier nicht zu fragen sind. */
const BLIND_WAIT_S = 60;
/**
 * acme-dns zeigt einen Wert sofort, mit einer TTL von einer Sekunde. So lange kann der Resolver der
 * Zertifizierungsstelle noch den von einem Versuch gerade eben haben.
 */
const ACME_DNS_WAIT_S = 2;

export interface DnsSolverOptions {
  /** `null`: für keinen Anbieter ist etwas hinterlegt. Dann braucht jede Domain ihren CNAME. */
  access: DnsAccess | null;
  /**
   * Feste Wartezeit in Sekunden, `null`: nachsehen. Am Ziel eines CNAMEs gilt sie nur auf einem
   * eigenen Nameserver.
   */
  wait: number | null;
  log: (line: string) => void;
  /** Der Weg über einen CNAME, `null`, wo es keinen gibt. */
  delegation?: (domain: string) => Promise<ChallengeRoute | null>;
  /** Was fehlt, wenn es weder einen Zugang noch einen CNAME gibt. */
  missing?: string;
}

export function dnsSolver({ access, wait, log, delegation, missing }: DnsSolverOptions): Solver {
  const undo: { name: string; remove: () => Promise<void> }[] = [];

  async function routeFor(domain: string): Promise<ChallengeRoute> {
    const delegated = await delegation?.(domain);
    if (delegated) return delegated;
    if (!access) throw new Error(`${domain}: ${missing ?? 'Dafür ist kein DNS-Zugang hinterlegt.'}`);
    const provider = providerFor(access.provider);
    const zone = matchZone(domain, await provider.listZones(access.token, domain));
    if (!zone) throw new Error(`${domain}: Der hinterlegte DNS-Zugang kennt keine Zone für diese Domain.`);
    return providerRoute({ provider, token: access.token, zone, name: challengeName(domain), ownServer: dnsProviderInfo(access.provider).own });
  }

  return {
    type: 'dns-01',
    async present(proofs: readonly Proof[]) {
      const toSee: Placed[] = [];
      // Eine Domain und ihre Wildcard werden am selben Namen geprüft: nachgesehen wird dafür einmal.
      const routes = new Map<string, ChallengeRoute>();
      let seconds = 0;
      for (const proof of proofs) {
        const asked = challengeName(proof.domain);
        const route = routes.get(asked) ?? (await routeFor(proof.domain));
        routes.set(asked, route);
        undo.push({ name: route.name, remove: await route.place(proof.dnsValue) });
        const elsewhere = route.name !== asked;
        log(`${proof.domain}: TXT-Eintrag gesetzt${elsewhere ? ` unter ${route.name}` : ''}`);
        if (route.zone === null) {
          seconds = Math.max(seconds, ACME_DNS_WAIT_S);
          continue;
        }
        if (route.ownServer || (wait !== null && !elsewhere)) seconds = Math.max(seconds, wait ?? DEFAULT_DNS_WAIT);
        else toSee.push({ zone: route.zone, name: route.name, value: proof.dnsValue, limitMs: route.visibleLimitMs });
      }
      if (toSee.length > 0 && !(await visibleEverywhere(toSee, log))) seconds = Math.max(seconds, BLIND_WAIT_S);
      if (seconds > 0) {
        log(`Warten auf den Nameserver: ${seconds} Sekunden`);
        await sleep(seconds * 1000);
      }
    },
    async cleanup() {
      for (const { name, remove } of undo.splice(0)) {
        await remove().catch((err: unknown) => {
          log(`${name}: TXT-Eintrag ließ sich nicht entfernen: ${err instanceof Error ? err.message : err}`);
        });
      }
    },
  };
}
