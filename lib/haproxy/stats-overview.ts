/**
 * Die Zeitreihe des Reverse-Proxys für einen Zeitraum, samt Summen und der
 * Abschnitte, die darin Verkehr hatten.
 *
 * Nur lesend, und nur aus der Datenbank: der Lauf, der sie füllt, hängt am
 * Scheduler (`stats-collect.ts`). HAProxy selbst wird hier nicht gefragt,
 * sonst dauerte jeder Aufruf so lange wie eine Abfrage des Stats-Sockets.
 * Gelesen wird über `stats-history.ts`, gerechnet in `stats-series.ts`. Gebraucht von der Statistik-Seite
 * (`app/api/haproxy/stats`) und vom MCP-Server.
 */

import { OLD_NAMES } from '@/bin/legacy-name.mjs';
import { readRecentMetrics, type MetricSlot } from '../db/metrics-query';
import { localServer } from '../helpers';
import { HAPROXY_METRICS_RETENTION_DAYS } from './stats-collect';
import { readHistory } from './stats-history';
import { foldInBackends, stepFor, sumUp, toPoints, type Point } from './stats-series';
import { foldSlots, TARGET_TRAFFIC_HOURS, type TargetTrafficView } from './target-traffic';
import { liveStats, LIVE_WINDOW_MINUTES, type LiveStats } from './stats-live';

/** Abschnitte, die Strix selbst braucht und die kein Ziel sind. Auch unter früheren Namen: die Zahlen bleiben 14 Tage. */
const OWN_SECTIONS = new RegExp(
  `^(default_404|acme_challenge|(${['strix', ...OLD_NAMES.map(({ name }) => name)].join('|')})_(bans|watch|caught|login|https))$`
);

export interface StatsOverview {
  hours: number;
  bucketMinutes: number;
  series: Point[];
  /** Wie viele Messpunkte dahinterstehen. Nach dem Start von Strix gibt es genau
   *  einen, und der ist ein Zählerstand und kein Zeitraum: die Momentanwerte
   *  stehen dann schon da, jede Differenz erst nach der zweiten Runde. */
  samples: number;
  totals: Record<string, number | null>;
  services: { scope: string; serverId: string; requests: number; serverName: string }[];
  proxies: { $id: string; name: string }[];
}

/** Weiter zurück gibt es keine Messung: ein längerer Zeitraum nennte seine Summe falsch. */
export function clampHours(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(24 * HAPROXY_METRICS_RETENTION_DAYS, Math.max(1, Math.floor(value)));
}

/** `?hours=` (Vorgabe 24) und `?scope=` aus der Adresse. */
export function statsQuery(request: Request): { hours: number; scope?: string } {
  const query = new URL(request.url).searchParams;
  return { hours: Number(query.get('hours') ?? 24), scope: query.get('scope')?.trim() || undefined };
}

export async function readStatsOverview(options: { hours: number; scope?: string }): Promise<StatsOverview> {
  const hours = clampHours(options.hours);
  const { scope } = options;
  const slots = await readHistory(hours);
  const pointsOf = (kind: MetricSlot['kind'], section: string | null) =>
    toPoints(slots.filter((slot) => slot.kind === kind && slot.scope === section));

  /*
   * MIT `scope` ist die BACKEND-Zeile gemeint, und die Einschränkung ist
   * Pflicht: ein `listen`-Abschnitt (die TCP-Weiterleitungen) taucht unter
   * EINEM Namen mit beiden Sammelzeilen auf. Ohne `kind` käme jede seiner
   * Sitzungen doppelt in die Summe.
   *
   * Ohne `scope` sind BEIDE Sorten nötig: die Flussgrößen kommen aus den
   * Frontends (Begründung bei `foldInBackends`), die vier reinen
   * Backend-Spalten aus den Backends.
   */
  const series = scope
    ? pointsOf('backend', scope)
    : foldInBackends(pointsOf('frontend', null), pointsOf('backend', null), pointsOf('backend', 'default_404'));

  // Aus der Zeitreihe und nicht aus der laufenden Konfiguration: ein Dienst,
  // der gestern gelöscht wurde, hat gestern Verkehr gehabt.
  const requests = new Map<string, number>();
  for (const slot of slots) {
    if (slot.kind !== 'backend' || slot.scope === null || OWN_SECTIONS.test(slot.scope)) continue;
    requests.set(slot.scope, (requests.get(slot.scope) ?? 0) + (slot.requests ?? 0));
  }

  const server = localServer();
  return {
    hours,
    bucketMinutes: stepFor(hours).width / 60_000,
    series,
    samples: series.length,
    totals: sumUp(series),
    services: [...requests]
      .map(([name, count]) => ({ scope: name, serverId: server.$id, requests: count, serverName: server.name }))
      .sort((a, b) => b.requests - a.requests),
    proxies: [{ $id: server.$id, name: server.name }],
  };
}

/**
 * Die Live-Kennzahlen (Übersicht und Statistik-Seite). Eine halbe Stunde
 * Zeilen, beide Sorten, und zwei Takte mehr: die älteste Runde im Fenster
 * braucht eine Vorgängerin, sonst ist die Länge ihres Fensters unbekannt.
 */
export async function readLiveStats(options: { scope?: string } = {}): Promise<LiveStats> {
  const now = Date.now();
  const since = new Date(now - (LIVE_WINDOW_MINUTES + 2) * 60_000).toISOString();
  return liveStats(await readRecentMetrics(since, options.scope), now, options.scope);
}

/** Der Verkehr der letzten 24 Stunden je Abschnitt, für die Liste „Ziele“. */
export async function readTargetTraffic(): Promise<TargetTrafficView> {
  const now = Date.now();
  const since = now - TARGET_TRAFFIC_HOURS * 3_600_000;
  const { width } = stepFor(TARGET_TRAFFIC_HOURS);
  return {
    since: new Date(since).toISOString(),
    backends: foldSlots(await readHistory(TARGET_TRAFFIC_HOURS, now), since, width),
  };
}
