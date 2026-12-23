/**
 * Die Liste „Ziele“, ohne React: aus der gelesenen Konfiguration werden Zeilen, gefiltert, gezählt
 * und sortiert. Liste und Karten zeigen dieselben Zeilen.
 */

import { routeBackendFor, serviceKind, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { trafficOf, type TargetTraffic, type TargetTrafficView } from '@/lib/haproxy/target-traffic';
import type { TargetKind } from './TargetKindDialog';
import { isSurface, type ProxyRow, type ScopePage } from './types';

/** Eine Weiterleitung hat kein Ziel, das antworten könnte, und ein pausiertes fragt niemand. */
export type TargetState = ServiceHealth | 'redirect' | 'paused';

export interface TargetRow {
  id: string;
  scope: string;
  kind: TargetKind;
  proxy: ProxyRow;
  service: HaproxyService | null;
  stream: HaproxyStream | null;
  /** Die Hauptdomain. Bei einer TCP-Weiterleitung leer: ihren Namen („Port 5432“) übersetzt die Liste. */
  name: string;
  otherNames: string[];
  destinations: string[];
  state: TargetState;
  /** Ob etwas davor steht, das Besucher aufhält: Sperre, Bot-Prüfung, Liste der Absender. */
  protected: boolean;
  /** `null`: dazu gibt es keine Messung. */
  traffic: TargetTraffic | null;
}

export type StateFilter = 'all' | 'up' | 'trouble' | 'protected';
export type TargetSort = 'name' | 'requests' | 'response' | 'errors' | 'group';

export const TARGET_SORTS: readonly TargetSort[] = ['name', 'requests', 'response', 'errors', 'group'];

export function isTrouble(row: Pick<TargetRow, 'state'>): boolean {
  return row.state === 'down' || row.state === 'partial';
}

function guarded(service: HaproxyService, proxy: ProxyRow): boolean {
  return (
    service.lockedDomains.length > 0 ||
    (!service.redirect && (proxy.botCheck === 'all' || (service.botCheck && proxy.botCheck !== 'off')))
  );
}

/** Alle Ziele und TCP-Weiterleitungen in einer Gruppe, ohne das Ziel der Oberfläche. */
export function targetRows(proxy: ProxyRow, traffic: TargetTrafficView | null): TargetRow[] {
  const measured = (ids: string[]) => (traffic ? trafficOf(traffic, ids) : null);
  const services = proxy.services
    .filter((service) => service.scope !== null && !isSurface(proxy, service))
    .map((service): TargetRow => ({
      id: service.id,
      scope: service.scope as string,
      kind: serviceKind(service),
      proxy,
      service,
      stream: null,
      name: service.domains[0] ?? service.id,
      otherNames: service.domains.slice(1),
      destinations: service.redirect
        ? [service.redirect.to]
        : service.servers.map((server) => `${server.tls === 'off' ? 'http' : 'https'}://${server.target}`),
      state: service.redirect ? 'redirect' : service.paused ? 'paused' : (proxy.health[service.id] ?? 'unknown'),
      protected: guarded(service, proxy),
      traffic: measured([service.id, ...service.routes.map((route) => routeBackendFor(service.id, route.name))]),
    }));
  const streams = proxy.streams
    .filter((stream) => stream.scope !== null)
    .map((stream): TargetRow => ({
      id: stream.id,
      scope: stream.scope as string,
      kind: 'stream',
      proxy,
      service: null,
      stream,
      name: '',
      otherNames: [],
      destinations: stream.servers.map((server) => server.target),
      state: proxy.health[stream.id] ?? 'unknown',
      protected: stream.allowedSources.length > 0,
      traffic: measured([stream.id]),
    }));
  return [...services, ...streams];
}

export interface TargetCounts {
  all: number;
  up: number;
  /** Wie viele HAProxy prüft. „7 von 7“ darf keine mitzählen, von denen niemand etwas weiß. */
  checked: number;
  trouble: number;
  down: number;
  protected: number;
}

export function countTargets(rows: readonly TargetRow[]): TargetCounts {
  const count = (test: (row: TargetRow) => boolean) => rows.filter(test).length;
  const up = count((row) => row.state === 'up');
  const trouble = count(isTrouble);
  return {
    all: rows.length,
    up,
    checked: up + trouble,
    trouble,
    down: count((row) => row.state === 'down'),
    protected: count((row) => row.protected),
  };
}

export function matchesState(row: TargetRow, filter: StateFilter): boolean {
  if (filter === 'up') return row.state === 'up';
  if (filter === 'trouble') return isTrouble(row);
  if (filter === 'protected') return row.protected;
  return true;
}

/** Gesucht wird in allem, was die Zeile zeigt, und in den Zielen der Pfade. */
export function matchesQuery(row: TargetRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [
    row.id,
    row.name,
    ...row.otherNames,
    ...row.destinations,
    String(row.stream?.port ?? ''),
    ...(row.service?.routes ?? []).flatMap((route) => [...route.paths, ...route.servers.map((server) => server.target)]),
  ].some((text) => text.toLowerCase().includes(needle));
}

function byName(a: TargetRow, b: TargetRow): number {
  if (a.stream && b.stream) return (a.stream.port ?? 0) - (b.stream.port ?? 0);
  // Ports stehen hinter den Domains.
  if (a.stream || b.stream) return a.stream ? 1 : -1;
  return a.name.localeCompare(b.name, 'de');
}

const VALUE: Record<Exclude<TargetSort, 'name' | 'group'>, (row: TargetRow) => number | null> = {
  requests: (row) => row.traffic?.requests ?? null,
  response: (row) => row.traffic?.responseMs ?? null,
  errors: (row) => row.traffic?.errorShare ?? null,
};

/** Was gestört ist, steht immer oben. Danach das Größte zuerst, Unbekanntes am Ende. */
export function sortTargets(rows: readonly TargetRow[], sort: TargetSort): TargetRow[] {
  return [...rows].sort((a, b) => {
    const trouble = Number(isTrouble(b)) - Number(isTrouble(a));
    if (trouble !== 0) return trouble;
    if (sort !== 'name' && sort !== 'group') {
      const difference = (VALUE[sort](b) ?? -1) - (VALUE[sort](a) ?? -1);
      if (difference !== 0) return difference;
    }
    return byName(a, b);
  });
}

export interface TargetSection {
  /** `null`: die Liste ist nicht nach Gruppen geteilt. */
  group: ScopePage | null;
  rows: TargetRow[];
}

/** Sortiert und, bei „Gruppe“, je Gruppe unter ihrer Überschrift. */
export function targetSections(rows: readonly TargetRow[], sort: TargetSort, groups: readonly ScopePage[]): TargetSection[] {
  if (sort !== 'group') return [{ group: null, rows: sortTargets(rows, sort) }];
  const inGroup = (row: TargetRow, group: ScopePage) => row.scope.toUpperCase() === group.scope.toUpperCase();
  const rest = rows.filter((row) => !groups.some((group) => inGroup(row, group)));
  return [
    ...groups.map((group) => ({ group, rows: sortTargets(rows.filter((row) => inGroup(row, group)), sort) })),
    { group: null, rows: sortTargets(rest, sort) },
  ].filter((section) => section.rows.length > 0);
}
