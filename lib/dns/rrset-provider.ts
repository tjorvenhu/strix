/**
 * Ein Anbieter, der Sätze von Werten führt und einen Satz nur als Ganzes schreibt: deSEC,
 * Route 53 und Azure. Was sie unterscheidet, ist die Anfrage (`SetStore`). Wie aus einem Satz
 * Einträge werden und was beim Anlegen, Ändern und Entfernen eines Werts mit den übrigen
 * geschieht, steht hier einmal.
 *
 * Vor jedem Schreiben wird der Satz frisch gelesen, und die übrigen Werte gehen wörtlich wieder
 * mit. Dass dazwischen niemand anderes schreibt, sichert der Anbieter, wo er es kann: Azure über
 * `If-Match`, Route 53, weil der alte Satz im selben Auftrag genau so dastehen muss. deSEC kennt
 * so etwas nicht. Hetzner fasst einzelne Werte an und hat deshalb seine eigene Fassung.
 */

import { ApiError } from '../api';
import { msg } from '../i18n';
import type { DnsProvider, ProviderZone, RecordWrite, ZoneRef } from './provider';
import type { DnsRecord } from './records';
import {
  SINGLE_VALUE_TYPES,
  decodeRecordId,
  encodeRecordId,
  readValue,
  rrsetFqdn,
  rrsetName,
  writeValue,
} from './rrsets';
import type { DnsProviderId } from './zones';

export interface RecordSet {
  /** Relativ zur Zone, `@` ist die Zone selbst. */
  name: string;
  type: string;
  ttl: number | null;
  /** In der Schreibweise einer Zonendatei. */
  values: string[];
  /** Beim Anbieter mehr als eine Liste von Werten (Alias, Gewichtung): Strix ändert ihn nicht. */
  locked?: boolean;
  /** Was der Anbieter beim Schreiben wiedersehen will, etwa ein ETag. */
  state?: unknown;
}

export interface SetStore {
  id: DnsProviderId;
  listZones(token: string, near?: string): Promise<ProviderZone[]>;
  /** Die Sätze unter diesen Namen (relativ zur Zone), ohne Namen alle. Andere dürfen dabei sein. */
  readSets(token: string, zone: ZoneRef, names?: readonly string[]): Promise<RecordSet[]>;
  /** `before: null` legt den Satz an, `after: null` entfernt ihn. */
  writeSet(token: string, zone: ZoneRef, before: RecordSet | null, after: RecordSet | null): Promise<void>;
}

function toRecords(set: RecordSet, zone: ZoneRef): DnsRecord[] {
  // Ohne SOA und Nameserver liefert niemand die Zone mehr aus.
  const locked = set.locked === true || set.type === 'SOA' || (set.type === 'NS' && set.name === '@');
  return set.values.map((value) => ({
    id: encodeRecordId({ name: set.name, type: set.type, value }),
    type: set.type,
    name: rrsetFqdn(set.name, zone.name),
    ...readValue(set.type, value, zone.name),
    ttl: set.ttl,
    proxied: false,
    comment: null,
    locked,
  }));
}

export function rrsetProvider(store: SetStore): DnsProvider {
  async function current(token: string, zone: ZoneRef, name: string, type: string): Promise<RecordSet | null> {
    const found = (await store.readSets(token, zone, [name])).find((set) => set.name === name && set.type === type);
    if (found?.locked) {
      throw new ApiError(
        msg('Den {type}-Eintrag unter {name} ändert Strix nicht: er ist beim Anbieter mehr als ein einfacher Wert.', {
          type,
          name: rrsetFqdn(name, zone.name),
        }),
        409
      );
    }
    return found ?? null;
  }

  /** Verglichen wird, was der Wert heißt: `"a" "b"` und `"ab"` sind derselbe Text. */
  const indexOf = (set: RecordSet | null, value: string, zone: ZoneRef) => {
    const wanted = JSON.stringify(readValue(set?.type ?? '', value, zone.name));
    return set?.values.findIndex((entry) => JSON.stringify(readValue(set.type, entry, zone.name)) === wanted) ?? -1;
  };

  async function owned(token: string, zone: ZoneRef, record: DnsRecord) {
    const key = decodeRecordId(record.id);
    const set = key ? await current(token, zone, key.name, key.type) : null;
    const at = key ? indexOf(set, key.value, zone) : -1;
    if (!set || at === -1) throw new ApiError(msg('Diesen Eintrag gibt es in der Zone nicht (mehr).'), 404);
    return { set, at };
  }

  const written = (input: RecordWrite) => writeValue(input.type, input.content, input.priority ?? null);

  return {
    id: store.id,
    listZones: (token, near) => store.listZones(token, near),

    async listRecords(token, zone, names) {
      const sets = await store.readSets(token, zone, names?.map((name) => rrsetName(name, zone.name)));
      return sets.flatMap((set) => toRecords(set, zone));
    },

    async createRecord(token, zone, input) {
      const name = rrsetName(input.name, zone.name);
      const before = await current(token, zone, name, input.type);
      const value = written(input);
      if (indexOf(before, value, zone) !== -1) {
        throw new ApiError(msg('Ein Eintrag mit diesem Namen, dieser Art und diesem Wert steht dort bereits.'), 409);
      }
      if (before && SINGLE_VALUE_TYPES.includes(input.type)) {
        throw new ApiError(
          msg('Unter diesem Namen steht bereits ein {type}-Eintrag, und ein Name trägt nur einen.', { type: input.type }),
          409
        );
      }
      // Die TTL gehört dem Satz: die der Nachbarn bleibt.
      const after: RecordSet = {
        ...before,
        name,
        type: input.type,
        ttl: before ? before.ttl : input.ttl,
        values: [...(before?.values ?? []), value],
      };
      await store.writeSet(token, zone, before, after);
      return toRecords({ ...after, values: [value] }, zone)[0];
    },

    async updateRecord(token, zone, record, input) {
      const { set, at } = await owned(token, zone, record);
      const value = written(input);
      const after = { ...set, ttl: input.ttl ?? set.ttl, values: set.values.with(at, value) };
      await store.writeSet(token, zone, set, after);
      return toRecords({ ...after, values: [value] }, zone)[0];
    },

    async deleteRecord(token, zone, record) {
      const { set, at } = await owned(token, zone, record);
      const values = set.values.toSpliced(at, 1);
      await store.writeSet(token, zone, set, values.length > 0 ? { ...set, values } : null);
    },
  };
}
