/**
 * Die zwei weiteren Namen der Portalseite, einer nur mit A und einer nur mit AAAA
 * (`familyDomain` in `lib/haproxy/portal.ts`). Gebraucht werden sie nur, wenn die Portalseite selbst über
 * beides erreichbar ist: sonst kommt jeder über dieselbe Adressfamilie, und es gibt keine zweite.
 */

import fs from 'node:fs/promises';
import { isIP } from 'node:net';
import { ApiError } from '../api';
import { ensureAddressRecord, removeAddressRecords } from '../dns/connect';
import { zoneForDomain } from '../dns/store';
import { isZoneApex } from '../dns/zones';
import { HAPROXY_CFG, parseHaproxyConfig } from '../haproxy/config';
import { familyDomain, familyHosts, type AddressFamily } from '../haproxy/portal';
import { msg } from '../i18n/translate';
import { resolveDomain } from '../setup/address';
import { isReplica } from '../sync/role';

export interface FamilyRecord {
  host: string;
  family: AddressFamily;
  type: 'A' | 'AAAA';
  address: string;
  /** Der Eintrag steht schon, und nur er. */
  ready: boolean;
}

export interface PortalNames {
  /**
   * `complete`: beide Adressen werden erfasst. `single`: der Server hat nur eine Adressfamilie, es fehlt
   * nichts. `missing`: es fehlen `records`. `unknown`: die Domain löst nicht auf.
   */
  state: 'complete' | 'single' | 'missing' | 'unknown';
  records: FamilyRecord[];
  /** Die Domain liegt in einer angebundenen Zone: Strix kann die Einträge selbst anlegen. */
  managed: boolean;
}

const TYPES: Record<AddressFamily, 'A' | 'AAAA'> = { 4: 'A', 6: 'AAAA' };

export async function readPortalNames(domains: readonly string[]): Promise<PortalNames> {
  const [main] = domains;
  const hosts = familyHosts(domains);
  const [addresses, zone] = await Promise.all([resolveDomain(main), zoneForDomain(main)]);
  const managed = zone !== null;
  if (!addresses?.length) return { state: 'unknown', records: [], managed };
  const wanted = ([4, 6] as const).flatMap((family) => {
    const address = addresses.find((entry) => isIP(entry) === family);
    return address ? [{ family, address }] : [];
  });
  if (wanted.length < 2) return { state: 'single', records: [], managed };

  const records = await Promise.all(
    wanted.map(async ({ family, address }): Promise<FamilyRecord> => {
      const host = hosts[family] ?? familyDomain(main, family, zone !== null && isZoneApex(main, zone.name));
      const resolved = (await resolveDomain(host)) ?? [];
      return { host, family, type: TYPES[family], address, ready: resolved.length === 1 && resolved[0] === address };
    })
  );
  const complete = Boolean(hosts[4] && hosts[6]) && records.every((record) => record.ready);
  return { state: complete ? 'complete' : 'missing', records, managed };
}

/** Die fehlenden Einträge anlegen, oder sagen, welche jemand von Hand anlegen muss. */
export async function ensurePortalRecords(domains: readonly string[], names: PortalNames): Promise<void> {
  const open = names.records.filter((record) => !record.ready);
  if (open.length === 0) return;
  const zone = await zoneForDomain(domains[0]);
  if (!zone) {
    throw new ApiError(
      msg('Diese DNS-Einträge fehlen noch: {records}. Legen Sie sie bei Ihrem Anbieter an.', {
        records: open.map((record) => `${record.host} ${record.type} ${record.address}`).join(', '),
      }),
      409
    );
  }
  for (const { host, address } of open) await ensureAddressRecord(zone.$id, { name: host, address });
}

/**
 * Einmal am Tag: zeigt die Domain inzwischen auf andere Adressen, etwa nach einem Wechsel am Anschluss,
 * ziehen die beiden Namen nach. Sonst fragte die Seite dort jemand anderen.
 */
export async function followPortalAddress(): Promise<void> {
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');
  const domains = parseHaproxyConfig(text).find((service) => service.portalPage)?.domains ?? [];
  if (Object.keys(familyHosts(domains)).length === 0 || (await isReplica())) return;
  const names = await readPortalNames(domains);
  if (names.managed && names.state === 'missing') await ensurePortalRecords(domains, names);
}

/** Mit dem Portal gehen auch seine beiden Einträge. Was dort sonst steht, bleibt. */
export async function removePortalRecords(domains: readonly string[]): Promise<void> {
  for (const [family, host] of Object.entries(familyHosts(domains))) {
    const zone = await zoneForDomain(host);
    if (zone) await removeAddressRecords(zone.$id, host, TYPES[Number(family) as AddressFamily]);
  }
}
