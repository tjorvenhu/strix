/**
 * Die Zeitreihe eines Zeitraums, aus dem Speicher ergänzt um das, was neu ist.
 *
 * Ein abgeschlossenes Fenster ändert sich nie mehr. Es wird deshalb einmal gelesen und gemerkt,
 * gefragt wird die Datenbank nur nach den Rändern: dem angeschnittenen Fenster am Anfang und den
 * jüngsten Minuten. Vierzehn Tage kosten sonst bei jedem Aufruf ein Lesen der ganzen Tabelle.
 *
 * Gemerkt wird je Rasterweite und höchstens so weit zurück, wie ein Zeitraum in diesem Raster
 * reicht. Nach einem Neustart ist der Speicher leer, `warmHistory` füllt ihn kurz danach.
 */

import { readMetricSlots, type MetricSlot } from '../db/metrics-query';
import { STEPS, stepFor } from './stats-series';

const HOUR = 3_600_000;
/** Eine Runde schreibt ihre Zeilen, nachdem HAProxy geantwortet hat: so lange kann ein Fenster noch wachsen. */
const SETTLE_MS = 2 * 60_000;
/** Feinere Raster gelten für wenige Stunden, die liest die Datenbank sofort. */
const KEPT_FROM_MS = 10 * 60_000;
/** So viel auf einmal. Die ganze Zeit in einer Anweisung liefe auf einem kleinen Server in deren Frist. */
const CHUNK_MS = 48 * HOUR;

interface Kept {
  from: number;
  to: number;
  slots: MetricSlot[];
  /** Hintereinander: zwei Aufrufe zugleich läsen sonst dasselbe doppelt. */
  filling: Promise<unknown>;
}

// Scheduler und Routen laufen in Next in getrennten Modulgraphen.
const g = globalThis as typeof globalThis & { __strix_stats_history?: Map<number, Kept> };
const history = (g.__strix_stats_history ??= new Map<number, Kept>());

async function readChunks(from: number, to: number, width: number): Promise<MetricSlot[]> {
  const out: MetricSlot[] = [];
  for (let at = from; at < to; at += CHUNK_MS) {
    out.push(...(await readMetricSlots(at, Math.min(at + CHUNK_MS, to), width)));
  }
  return out;
}

/** Abgeschlossene Fenster von `from` bis `to`, beide auf dem Raster. */
async function settledSlots(from: number, to: number, width: number, reachMs: number): Promise<MetricSlot[]> {
  let kept = history.get(width);
  if (!kept) {
    kept = { from: to, to, slots: [], filling: Promise.resolve() };
    history.set(width, kept);
  }
  const held = kept;
  const fill = held.filling
    .catch(() => undefined)
    .then(async () => {
      if (from < held.from) {
        held.slots = held.slots.concat(await readChunks(from, held.from, width));
        held.from = from;
      }
      if (to > held.to) {
        const added = await readChunks(held.to, to, width);
        const oldest = to - reachMs - width;
        held.slots = held.slots.filter((slot) => slot.at >= oldest).concat(added);
        held.from = Math.max(held.from, Math.ceil(oldest / width) * width);
        held.to = to;
      }
    });
  held.filling = fill;
  await fill;
  return held.slots.filter((slot) => slot.at >= from && slot.at < to);
}

/** Alle Fenster der letzten `hours` Stunden, im Raster dieses Zeitraums. */
export async function readHistory(hours: number, now = Date.now()): Promise<MetricSlot[]> {
  const { width, hours: reach } = stepFor(hours);
  const since = now - hours * HOUR;
  // Eine Runde kann nach dem Beginn dieser Abfrage gestempelt sein.
  const end = now + HOUR;
  const first = Math.ceil(since / width) * width;
  const settled = Math.floor((now - SETTLE_MS) / width) * width;
  if (width < KEPT_FROM_MS || first >= settled) return readMetricSlots(since, end, width);

  const parts = await Promise.all([
    readMetricSlots(since, first, width),
    settledSlots(first, settled, width, reach * HOUR),
    readMetricSlots(settled, end, width),
  ]);
  return parts.flat();
}

/** Nach dem Start einmal füllen, damit der erste Blick auf vierzehn Tage nicht wartet. */
export async function warmHistory(): Promise<void> {
  for (const step of STEPS) if (step.width >= KEPT_FROM_MS) await readHistory(step.hours);
}
