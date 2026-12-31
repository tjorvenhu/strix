/**
 * Was in den letzten 24 Stunden über jedes Ziel lief, für die Liste „Ziele“.
 *
 * Rein und ohne Laufzeit-Importe: die Liste rechnet damit im Browser. Gelesen wird in
 * `stats-overview.ts`.
 */

import type { MetricSlot } from '../db/metrics-query';

export const TARGET_TRAFFIC_HOURS = 24;

/** Ein Abschnitt der Konfiguration. */
export interface BackendTraffic {
  requests: number | null;
  http5xx: number | null;
  bytesKb: number | null;
  responseTop: number;
  responseBottom: number;
  /** Anfragen je Stunde, die älteste zuerst. `null`: in dieser Stunde wurde nicht gemessen. */
  hours: (number | null)[];
}

export interface TargetTrafficView {
  /** Beginn des Zeitraums. */
  since: string;
  /** Je Abschnitt. Fehlt einer, gibt es zu ihm keine Messung. */
  backends: Record<string, BackendTraffic>;
}

export interface TargetTraffic {
  requests: number | null;
  bytesKb: number | null;
  responseMs: number | null;
  /** Anteil 5xx. `null` auch ohne Anfragen: dann gibt es keine Quote. */
  errorShare: number | null;
  hours: (number | null)[];
}

const add = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : a + b);

const empty = (): BackendTraffic => ({
  requests: null,
  http5xx: null,
  bytesKb: null,
  responseTop: 0,
  responseBottom: 0,
  hours: Array<number | null>(TARGET_TRAFFIC_HOURS).fill(null),
});

/** Fenster zu Abschnitten. Eine Stunde zählt von `since` an, das Fenster gehört zu der, in der seine Mitte liegt. */
export function foldSlots(slots: readonly MetricSlot[], since: number, width: number): Record<string, BackendTraffic> {
  const backends: Record<string, BackendTraffic> = {};
  for (const slot of slots) {
    if (slot.kind !== 'backend' || slot.scope === null) continue;
    const entry = (backends[slot.scope] ??= empty());
    entry.requests = add(entry.requests, slot.requests);
    entry.http5xx = add(entry.http5xx, slot.http5xx);
    entry.bytesKb = add(entry.bytesKb, add(slot.bytesInKb, slot.bytesOutKb));
    entry.responseTop += slot.responseMsTop ?? 0;
    entry.responseBottom += slot.responseMsWeight ?? 0;
    const hour = Math.floor((slot.at + width / 2 - since) / 3_600_000);
    const at = Math.min(Math.max(hour, 0), TARGET_TRAFFIC_HOURS - 1);
    entry.hours[at] = add(entry.hours[at], slot.requests);
  }
  return backends;
}

/**
 * Der Verkehr eines Ziels: sein eigener Abschnitt und die seiner Pfade. Eine Anfrage über eine
 * Pfad-Regel zählt HAProxy nur in deren Abschnitt, ohne sie sähe das Ziel unbenutzt aus.
 */
export function trafficOf(view: TargetTrafficView, ids: readonly string[]): TargetTraffic | null {
  const parts = ids.map((id) => view.backends[id]).filter((part) => part !== undefined);
  if (parts.length === 0) return null;
  const total = empty();
  for (const part of parts) {
    total.requests = add(total.requests, part.requests);
    total.http5xx = add(total.http5xx, part.http5xx);
    total.bytesKb = add(total.bytesKb, part.bytesKb);
    total.responseTop += part.responseTop;
    total.responseBottom += part.responseBottom;
    total.hours = total.hours.map((value, hour) => add(value, part.hours[hour]));
  }
  return {
    requests: total.requests,
    bytesKb: total.bytesKb,
    responseMs: total.responseBottom > 0 ? Math.round(total.responseTop / total.responseBottom) : null,
    errorShare: total.requests && total.http5xx !== null ? total.http5xx / total.requests : null,
    hours: total.hours,
  };
}
