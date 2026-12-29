/**
 * DNS-01: ein TXT-Eintrag unter `_acme-challenge.<domain>`, gesetzt über dieselben Anbieter
 * wie der Bereich „DNS“ (`lib/dns/provider.ts`), mit den Zugangsdaten unter Zertifikate,
 * Ausstellung.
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
import { providerFor, type ZoneRef } from '../dns/provider';
import type { DnsRecord } from '../dns/records';
import type { DnsProviderId } from '../dns/zones';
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
    case 'dns_cf': {
      const token = saved('CF_Token');
      return token ? { provider: 'cloudflare', token } : null;
    }
    case 'dns_hetznercloud': {
      const token = saved('HETZNER_TOKEN');
      return token ? { provider: 'hetzner', token } : null;
    }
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
    default:
      return null;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Die Zone, in der ein Name liegt: die längste, die passt. */
export function zoneFor(zones: readonly ZoneRef[], domain: string): ZoneRef | null {
  const name = domain.toLowerCase();
  const fitting = zones.filter((zone) => name === zone.name.toLowerCase() || name.endsWith(`.${zone.name.toLowerCase()}`));
  return fitting.sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

interface Placed {
  zone: ZoneRef;
  name: string;
  value: string;
  record: DnsRecord;
}

/** So lange, bis jeder Nameserver der Zone alle Einträge zeigt. `false`: sie waren nicht zu fragen. */
async function visibleEverywhere(placed: readonly Placed[], limitMs: number, log: (line: string) => void): Promise<boolean> {
  const until = Date.now() + limitMs;
  for (const zoneName of new Set(placed.map((entry) => entry.zone.name))) {
    const wanted = placed.filter((entry) => entry.zone.name === zoneName);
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
      if (Date.now() > until) throw new Error(`Der TXT-Eintrag für ${zoneName} ist nach ${Math.round(limitMs / 1000)} Sekunden noch nicht auf allen Nameservern.`);
      await sleep(3_000);
    }
    if ([...silent.values()].filter((misses) => misses >= 3).length === servers.length) return false;
    log(`${zoneName}: TXT-Eintrag ist auf allen Nameservern zu sehen`);
  }
  return true;
}

/** Wie lange gewartet wird, wenn die Nameserver von hier nicht zu fragen sind. */
const BLIND_WAIT_S = 60;
const VISIBLE_LIMIT_MS = 5 * 60_000;

export function dnsSolver(access: DnsAccess, wait: number | null, log: (line: string) => void): Solver {
  const provider = providerFor(access.provider);
  const placed: Placed[] = [];
  return {
    type: 'dns-01',
    async present(proofs: readonly Proof[]) {
      for (const proof of proofs) {
        const zone = zoneFor(await provider.listZones(access.token, proof.domain), proof.domain);
        if (!zone) throw new Error(`${proof.domain}: Der hinterlegte DNS-Zugang kennt keine Zone für diese Domain.`);
        const name = `_acme-challenge.${proof.domain}`;
        const record = await provider
          .createRecord(access.token, zone, { type: 'TXT', name, content: proof.dnsValue, ttl: null })
          .catch(async (err: unknown) => {
            // Ein abgebrochener Versuch ließ ihn stehen, und die Zertifizierungsstelle verlangt für denselben
            // Antrag wieder denselben Wert. Er gilt, und danach wird er weggeräumt.
            const present = await provider.listRecords(access.token, zone, [name]).catch(() => []);
            const same = present.find(
              (entry) =>
                entry.type.toUpperCase() === 'TXT' &&
                entry.name.toLowerCase().replace(/\.$/, '') === name.toLowerCase() &&
                entry.content.replace(/^"(.*)"$/, '$1') === proof.dnsValue
            );
            if (!same) throw err;
            return same;
          });
        placed.push({ zone, name, value: proof.dnsValue, record });
        log(`${proof.domain}: TXT-Eintrag gesetzt`);
      }
      const seconds = wait ?? ((await visibleEverywhere(placed, VISIBLE_LIMIT_MS, log)) ? 0 : BLIND_WAIT_S);
      if (seconds > 0) {
        log(`Warten auf den Nameserver: ${seconds} Sekunden`);
        await sleep(seconds * 1000);
      }
    },
    async cleanup() {
      for (const { zone, record, name } of placed.splice(0)) {
        await provider.deleteRecord(access.token, zone, record).catch((err: unknown) => {
          log(`${name}: TXT-Eintrag ließ sich nicht entfernen: ${err instanceof Error ? err.message : err}`);
        });
      }
    },
  };
}
