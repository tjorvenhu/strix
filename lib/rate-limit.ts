/**
 * Zähler für Versuche: im Speicher, dazu eine Datei im Daten-Ordner, damit sie einen Neustart
 * überstehen.
 *
 * Zwei Arten. `rateLimit` zählt jeden Aufruf. `failuresBlocked`, `recordFailure` und
 * `clearFailures` zählen nur Fehlversuche: vor dem Versuch fragen, nach einem Fehlschlag
 * eintragen, nach einem Erfolg leeren. Wer sich richtig anmeldet, stößt an diese Grenze nie,
 * deshalb verträgt sie ein langes Fenster.
 *
 * Ein Schlüssel mit einer Adresse nimmt `rateKey`, nie die Adresse selbst.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ipToBytes } from './ip-allow';
import { dataDir } from './paths';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Die Datei wird höchstens so oft geschrieben. */
const PERSIST_EVERY_MS = 5_000;
const CLEANUP_EVERY_MS = 60_000;
/** Mehr muss je Schlüssel niemand wissen: die Liste wächst nicht mit jedem Versuch. */
const MAX_FAILURES = 200;
/** So viele Schlüssel höchstens. Die Namen wählt zum Teil, wer sich anzumelden versucht. */
export const MAX_KEYS = 20_000;

interface Counters {
  /** Schlüssel → Zeitpunkte, der älteste zuerst. */
  entries: Map<string, number[]>;
  lastCleanup: number;
  lastPersist: number;
  timer: ReturnType<typeof setTimeout> | null;
  writing: boolean;
  dirty: boolean;
}

// Am Prozess und nicht im Modul: lädt Next es zweimal, zählten sonst zwei Zähler und
// überschrieben sich gegenseitig die Datei.
const g = globalThis as typeof globalThis & { __strixRateLimit?: Counters };

function file(): string {
  return path.join(/*turbopackIgnore: true*/ dataDir(), 'rate-limit.json');
}

function load(): Map<string, number[]> {
  const entries = new Map<string, number[]>();
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, { timestamps?: unknown }>;
    for (const [key, entry] of Object.entries(parsed)) {
      if (Array.isArray(entry?.timestamps)) entries.set(key, entry.timestamps.filter((at) => typeof at === 'number'));
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[rate-limit] Zähler nicht lesbar, sie beginnen von vorn:', err instanceof Error ? err.message : err);
    }
  }
  return entries;
}

function counters(): Counters {
  return (g.__strixRateLimit ??= {
    entries: load(),
    lastCleanup: Date.now(),
    lastPersist: 0,
    timer: null,
    writing: false,
    dirty: false,
  });
}

/**
 * Wofür eine Adresse in einem Zähler steht: IPv4 für sich, IPv6 als /64. Ein Anschluss hat bei
 * IPv6 mindestens ein ganzes /64, mit der vollen Adresse hätte er beliebig viele Versuche.
 */
export function rateKey(ip: string): string {
  const bytes = ipToBytes(ip.replace(/%.*$/, ''));
  if (!bytes) return ip;
  if (bytes.length === 4) return bytes.join('.');
  const groups = [0, 2, 4, 6].map((at) => ((bytes[at] << 8) | bytes[at + 1]).toString(16));
  return `${groups.join(':')}::/64`;
}

async function persist(): Promise<void> {
  const c = counters();
  c.writing = true;
  c.dirty = false;
  c.lastPersist = Date.now();
  const target = file();
  const temporary = `${target}.tmp`;
  try {
    const content = JSON.stringify(Object.fromEntries([...c.entries].map(([key, timestamps]) => [key, { timestamps }])));
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    // Die Schlüssel tragen eingegebene E-Mail-Adressen: nur für den eigenen Benutzer lesbar.
    // Umbenannt und nicht überschrieben: ein Absturz hinterlässt keine halbe Datei.
    await fs.promises.writeFile(temporary, content, { mode: 0o600 });
    await fs.promises.rename(temporary, target);
  } catch (err) {
    console.error('[rate-limit] Zähler nicht gespeichert:', err instanceof Error ? err.message : err);
  } finally {
    c.writing = false;
    if (c.dirty) schedulePersist();
  }
}

function schedulePersist(): void {
  const c = counters();
  c.dirty = true;
  if (c.timer || c.writing) return;
  c.timer = setTimeout(
    () => {
      c.timer = null;
      void persist();
    },
    Math.max(0, c.lastPersist + PERSIST_EVERY_MS - Date.now())
  );
}

function cleanup(now: number): void {
  const c = counters();
  if (now - c.lastCleanup < CLEANUP_EVERY_MS) return;
  c.lastCleanup = now;
  for (const [key, timestamps] of c.entries) {
    // Das längste Fenster ist ein Tag.
    const recent = timestamps.filter((at) => now - at < DAY_MS);
    if (recent.length === 0) c.entries.delete(key);
    else c.entries.set(key, recent);
  }
}

/**
 * Platz für einen neuen Schlüssel. Es geht zuerst, was die wenigsten Versuche trägt, darunter
 * das Älteste: sonst schöbe jemand mit vielen einzelnen Versuchen den Zähler hinaus, der ihn
 * gerade sperrt.
 */
function makeRoom(entries: Map<string, number[]>): void {
  if (entries.size < MAX_KEYS) return;
  const last = (timestamps: number[]) => timestamps[timestamps.length - 1] ?? 0;
  const leastFirst = [...entries].sort(([, a], [, b]) => a.length - b.length || last(a) - last(b));
  for (const [key] of leastFirst.slice(0, Math.ceil(MAX_KEYS / 10))) entries.delete(key);
}

function add(key: string, timestamps: number[]): void {
  const { entries } = counters();
  if (!entries.has(key)) makeRoom(entries);
  entries.set(key, timestamps);
  schedulePersist();
}

/** Höchstens `limit` Aufrufe im gleitenden Fenster. Ein abgelehnter zählt nicht mit. */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): { success: boolean; remaining: number; retryAfter?: number } {
  const now = Date.now();
  cleanup(now);
  const recent = (counters().entries.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= limit) {
    return { success: false, remaining: 0, retryAfter: Math.ceil((recent[0] + windowMs - now) / 1000) };
  }
  add(key, [...recent, now]);
  return { success: true, remaining: limit - recent.length - 1 };
}

export function failuresBlocked(key: string, limit: number, windowMs: number): { blocked: boolean; retryAfter?: number } {
  const now = Date.now();
  cleanup(now);
  const recent = (counters().entries.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length < limit) return { blocked: false };
  return { blocked: true, retryAfter: Math.ceil((recent[recent.length - limit] + windowMs - now) / 1000) };
}

export function recordFailure(key: string): void {
  const now = Date.now();
  const recent = (counters().entries.get(key) ?? []).filter((at) => now - at < DAY_MS);
  add(key, [...recent, now].slice(-MAX_FAILURES));
}

export function clearFailures(key: string): void {
  if (counters().entries.delete(key)) schedulePersist();
}

/** Nur für Tests: die Zähler leben im Prozess. */
export function resetCounters(): void {
  counters().entries.clear();
}
