/**
 * Was der Bereich „DNS" von einem Anbieter braucht, und nicht mehr.
 *
 * Routen, `sync.ts` und `connect.ts` kennen nur diese Schnittstelle. Dahinter
 * steht je Anbieter eine Datei, und nur dort entsteht eine Anfrage an ihn. Ein
 * weiterer Anbieter ist eine weitere Datei und eine Zeile in `PROVIDERS`, kein
 * zweiter Bereich.
 *
 * ── Der Zugang ist ein Text ──
 *
 * `token` ist bei Cloudflare, Hetzner, deSEC und DigitalOcean der API-Token. Bei
 * den anderen sind es die Zugangsdaten als JSON (`access.ts`): mehrere Angaben,
 * aber für alles außerhalb des Anbieters weiter ein Geheimnis, das als Ganzes
 * verschlüsselt, entschlüsselt und nie gezeigt wird.
 *
 * ── Nicht jeder Anbieter zählt auf ──
 *
 * Die meisten nennen alle Zonen eines Zugangs und alle Einträge einer Zone. Ein
 * Nameserver über RFC 2136 kann beides nicht (ohne Zonentransfer), netcup nennt
 * keine Zonen, und ein Infoblox-Grid führt zu viele. Deshalb sagt jeder Aufrufer dazu,
 * worum es ihm geht: `listZones` bekommt die Domain (`near`), `listRecords`
 * die Namen (`names`). Wer aufzählen kann, darf beides übergehen und alles
 * liefern. Wer es nicht kann, liefert nur dazu und braucht die Angabe.
 *
 * ── Strix rechnet in einzelnen Einträgen ──
 *
 * `DnsRecord` ist ein Wert mit eigener Kennung. Cloudflare führt Einträge
 * genau so. Hetzner, deSEC, Route 53 und Azure führen je Name und Art einen Satz
 * von Werten (RRSet); wie daraus Einträge werden und zurück, steht in
 * `hetzner-rrsets.ts` und `rrset-provider.ts`. Deshalb
 * bekommen Ändern und Löschen den Eintrag, wie er gerade gelesen wurde
 * (`current`), und nicht nur eine Kennung: der Anbieter entscheidet, was er
 * davon braucht.
 *
 * ── Was nur ein Anbieter kennt ──
 *
 * `proxied` gibt es nur bei Cloudflare. Das Feld bleibt im Auftrag, weil ein
 * Eintrag dort ohne die Angabe nicht vollständig beschrieben ist; die anderen
 * lesen es nicht. Welche Regeln sonst abweichen (TTL, Wartezeit), steht in `PROVIDER_RULES`.
 */

import { azure } from './azure';
import { cloudflare } from './cloudflare';
import { desec } from './desec';
import { digitalocean } from './digitalocean';
import { hetzner } from './hetzner';
import { infoblox } from './infoblox';
import { inwx } from './inwx';
import { ionos } from './ionos';
import { netcup } from './netcup';
import { ovh } from './ovh';
import { rfc2136 } from './rfc2136';
import { route53 } from './route53';
import { providerOf, type DnsProviderId } from './zones';
import type { DnsRecord } from './records';

/** Die Zone beim Anbieter: seine Kennung, und ihr Name für die Umrechnung der Eintragsnamen. */
export interface ZoneRef {
  id: string;
  name: string;
}

/** Eine Zone, wie der Token sie sieht. */
export interface ProviderZone {
  id: string;
  name: string;
  /**
   * Ob die Nameserver der Domain auf den Anbieter zeigen. `null` heißt, der
   * Anbieter weiß es (noch) nicht, und nicht „ja".
   */
  delegated: boolean | null;
}

/** Ein Eintrag, wie er geschrieben werden soll. */
export interface RecordWrite {
  type: string;
  /** Der volle Name. */
  name: string;
  content: string;
  /** `null`: keine eigene TTL (`PROVIDER_RULES[...].defaultTtl`). */
  ttl: number | null;
  proxied?: boolean;
  priority?: number;
  comment?: string;
}

export interface DnsProvider {
  readonly id: DnsProviderId;
  /**
   * Die Zonen, die der Zugang sieht. Der Aufruf, mit dem ein Zugang geprüft
   * wird. `near` ist die Domain, um die es geht: ein Anbieter, der nicht
   * aufzählt (`PROVIDER_RULES[...].listsZones`), liefert die Zonen, in denen
   * sie liegt.
   */
  listZones(token: string, near?: string): Promise<ProviderZone[]>;
  /** `listZones` nennt immer alle Zonen des Zugangs, gleich wonach gefragt wird: eine Antwort gilt für jede Zone. */
  listsAll?: true;
  /**
   * Die Einträge der Zone. `names` sind die vollen Namen, um die es geht: ein
   * Anbieter, der nicht aufzählt, liefert nur, was unter ihnen steht. Jeder
   * Eintrag unter einem genannten Namen ist dabei, andere dürfen es sein.
   */
  listRecords(token: string, zone: ZoneRef, names?: readonly string[]): Promise<DnsRecord[]>;
  /**
   * Ob der Zugang gilt, bevor eine Domain feststeht. Wirft mit dem Grund. Nur bei einem Anbieter,
   * der ohne Domain nichts nennt oder die Liste nicht jedem Schlüssel gibt (OVH): bei den anderen
   * zeigt es `listZones`.
   */
  probe?(token: string): Promise<void>;
  /**
   * Ob der Zugang die Zone auch ändern darf, geprüft beim Anbinden. Nur wo der
   * lesende Aufruf das nicht schon zeigt (RFC 2136: ein Schlüssel kann gültig
   * sein und trotzdem nichts ändern dürfen, bei OVH genauso). Wirft mit dem Grund.
   */
  assertWritable?(token: string, zone: ZoneRef): Promise<void>;
  createRecord(token: string, zone: ZoneRef, input: RecordWrite): Promise<DnsRecord>;
  /** Wert, TTL und Notiz ändern. Name und Art bleiben: einen anderen Eintrag legt man an und entfernt den alten. */
  updateRecord(
    token: string,
    zone: ZoneRef,
    current: DnsRecord,
    input: RecordWrite
  ): Promise<DnsRecord>;
  deleteRecord(token: string, zone: ZoneRef, current: DnsRecord): Promise<void>;
}

const PROVIDERS: Record<DnsProviderId, DnsProvider> = {
  cloudflare,
  hetzner,
  ionos,
  netcup,
  inwx,
  desec,
  ovh,
  route53,
  azure,
  digitalocean,
  rfc2136,
  infoblox,
};

/** Der Anbieter zu einer Kennung oder zu einer Zeile aus `dns_zones`. */
export function providerFor(zone: DnsProviderId | { provider?: string | null }): DnsProvider {
  return PROVIDERS[typeof zone === 'string' ? zone : providerOf(zone)];
}
