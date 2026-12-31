/**
 * RRSet ↔ Einträge: wie aus dem, was Hetzner führt, das wird, womit Strix
 * rechnet, und zurück.
 *
 * Hetzner kennt keinen einzelnen Eintrag mit Kennung. Es führt je Name und Art
 * einen Satz von Werten (`www/A` mit zwei Adressen), und die TTL gehört dem
 * Satz. Strix rechnet wie bei Cloudflare mit einem Eintrag je Wert.
 * Rein und ohne Netz, damit sich genau diese Abbildung prüfen lässt
 * (`tests/dns/hetzner-rrsets.test.ts`).
 *
 * ── Geschrieben wird je Wert, nie der ganze Satz ──
 *
 * `add_records` und `remove_records` fassen bei Hetzner nur den genannten Wert
 * an. Ein Satz, der hier gelesen, im Speicher geändert und mit `set_records`
 * zurückgeschrieben würde, nähme einen Wert mit, den jemand anderes in der
 * Zwischenzeit daneben gesetzt hat. Deshalb sind die Pläne unten Folgen aus
 * diesen beiden Aktionen, und beim Ändern kommt der neue Wert zuerst: so ist
 * der Name nie leer (ein leerer Satz wird bei Hetzner samt seiner TTL
 * gelöscht), und scheitert der zweite Schritt, stehen beide Werte da und keiner
 * fehlt. Einen CNAME ändert Strix nie: davon trägt ein Name nur einen, und
 * „erst hinzufügen" ginge dort nicht.
 *
 * Kennung und Schreibweise der Werte stehen in `rrsets.ts`: so führen sie auch
 * die anderen Anbieter, die in Sätzen rechnen.
 */

import { msg, type Message } from '../i18n';
import type { DnsRecord } from './records';
import { SINGLE_VALUE_TYPES, encodeRecordId, readValue, rrsetFqdn, type RecordKey } from './rrsets';

interface HetznerRecord {
  value: string;
  comment?: string;
}

export interface HetznerRRSet {
  /** Relativ zur Zone, `@` ist die Zone selbst. */
  name: string;
  type: string;
  /** `null`: es gilt die Vorgabe der Zone. */
  ttl: number | null;
  protection?: { change?: boolean };
  records: HetznerRecord[];
}

/** Ein Wert, wie er nach dem Schreiben dastehen soll. */
export interface ValueTarget extends RecordKey {
  comment: string | null;
  ttl: number | null;
}

type RRSetAction =
  | 'add_records'
  | 'remove_records'
  | 'update_records'
  | 'change_ttl';

/** Ein Aufruf `POST /zones/{zone}/rrsets/{name}/{type}/actions/{action}`. */
export interface RRSetStep {
  action: RRSetAction;
  name: string;
  type: string;
  body: Record<string, unknown>;
}

/**
 * Ein Satz als einzelne Einträge.
 *
 * `locked` trägt, was hier nicht angefasst wird: ein Satz, den jemand bei
 * Hetzner gegen Änderungen geschützt hat, der SOA, und die Nameserver der Zone
 * selbst. Die setzt Hetzner beim Anlegen der Zone, und ohne sie wird die Zone
 * nicht mehr ausgeliefert.
 */
export function rrsetToRecords(rrset: HetznerRRSet, zoneName: string): DnsRecord[] {
  const locked =
    rrset.protection?.change === true ||
    rrset.type === 'SOA' ||
    (rrset.type === 'NS' && rrset.name === '@');
  return rrset.records.map((record) => {
    const { content, priority } = readValue(rrset.type, record.value, zoneName);
    return {
      id: encodeRecordId({ name: rrset.name, type: rrset.type, value: record.value }),
      type: rrset.type,
      name: rrsetFqdn(rrset.name, zoneName),
      content,
      ttl: rrset.ttl ?? null,
      proxied: false,
      priority,
      comment: record.comment ? record.comment : null,
      locked,
    };
  });
}

/** Alle Sätze einer Zone als Einträge, nach Art und Name geordnet wie bei Cloudflare. */
export function rrsetsToRecords(rrsets: HetznerRRSet[], zoneName: string): DnsRecord[] {
  return rrsets
    .flatMap((rrset) => rrsetToRecords(rrset, zoneName))
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

export function hasValue(rrset: HetznerRRSet | null, value: string): boolean {
  return rrset?.records.some((record) => record.value === value) ?? false;
}

function written(next: ValueTarget): HetznerRecord {
  return next.comment ? { value: next.value, comment: next.comment } : { value: next.value };
}

/**
 * Warum sich `next` nicht schreiben lässt, oder `null`.
 *
 * `target` ist der Satz, in dem der Wert danach stehen soll, frisch gelesen.
 * `current` ist der Eintrag, der dabei geändert wird (`null` beim Anlegen).
 */
export function writeConflict(
  next: ValueTarget,
  target: HetznerRRSet | null,
  current: RecordKey | null
): Message | null {
  if (!target) return null;
  if (hasValue(target, next.value) && current?.value !== next.value) {
    return msg('Ein Eintrag mit diesem Namen, dieser Art und diesem Wert steht dort bereits.');
  }
  if (current === null && SINGLE_VALUE_TYPES.includes(next.type) && target.records.length > 0) {
    return msg('Unter diesem Namen steht bereits ein {type}-Eintrag, und ein Name trägt nur einen.', { type: next.type });
  }
  return null;
}

/**
 * Einen Wert anlegen.
 *
 * Steht der Satz schon, geht seine TTL mit: Hetzner verlangt beim Hinzufügen
 * dieselbe. Gewechselt wird sie danach, und nur, wenn jemand eine gewählt hat.
 * „Keine eigene TTL" heißt hier: so lassen, wie der Name sie hat, und nicht:
 * die der Nachbarn zurücksetzen.
 */
export function planCreate(next: ValueTarget, target: HetznerRRSet | null): RRSetStep[] {
  const ttl = target ? target.ttl : next.ttl;
  const steps: RRSetStep[] = [
    {
      action: 'add_records',
      name: next.name,
      type: next.type,
      body: { ...(ttl === null ? {} : { ttl }), records: [written(next)] },
    },
  ];
  if (target && next.ttl !== null && next.ttl !== target.ttl) {
    steps.push({ action: 'change_ttl', name: next.name, type: next.type, body: { ttl: next.ttl } });
  }
  return steps;
}

export function planDelete(current: RecordKey): RRSetStep[] {
  return [
    {
      action: 'remove_records',
      name: current.name,
      type: current.type,
      body: { records: [{ value: current.value }] },
    },
  ];
}

/**
 * Einen Wert in seinem Satz ändern, Name und Art bleiben. Eine leere Liste heißt:
 * es steht schon so da. `rrset` ist der Satz, frisch gelesen.
 */
export function planUpdate(current: RecordKey, next: ValueTarget, rrset: HetznerRRSet): RRSetStep[] {
  const steps: RRSetStep[] = [];
  const at = { name: current.name, type: current.type };

  if (next.value !== current.value) {
    steps.push(
      {
        action: 'add_records',
        ...at,
        body: { ...(rrset.ttl === null ? {} : { ttl: rrset.ttl }), records: [written(next)] },
      },
      ...planDelete(current)
    );
  } else {
    const before = rrset.records.find((record) => record.value === current.value);
    if ((before?.comment ?? '') !== (next.comment ?? '')) {
      steps.push({
        action: 'update_records',
        ...at,
        body: { records: [{ value: next.value, comment: next.comment ?? '' }] },
      });
    }
  }

  if (next.ttl !== rrset.ttl) {
    steps.push({ action: 'change_ttl', ...at, body: { ttl: next.ttl } });
  }
  return steps;
}
