/**
 * Die Liste „Ziele“, ohne React: aus der gelesenen Konfiguration werden Zeilen, gefiltert, gezählt
 * und sortiert. Liste und Karten zeigen dieselben Zeilen.
 */

import { routeBackendFor, serviceKind, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import { hasCountries } from '@/lib/haproxy/countries';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { msgid } from '@/lib/i18n';
import { trafficOf, type TargetTraffic, type TargetTrafficView } from '@/lib/haproxy/target-traffic';
import type { TargetKind } from './TargetKindDialog';
import { belongsToStrix, type ProxyRow, type ScopePage } from './types';

/** Eine Weiterleitung hat kein Ziel, das antworten könnte, und ein pausiertes fragt niemand. */
type TargetState = ServiceHealth | 'redirect' | 'paused';

export const streamKind = (stream: Pick<HaproxyStream, 'domains'>): TargetKind => (stream.domains.length > 0 ? 'passthrough' : 'stream');

export interface TargetRow {
  id: string;
  scope: string;
  kind: TargetKind;
  proxy: ProxyRow;
  service: HaproxyService | null;
  stream: HaproxyStream | null;
  /** Die Hauptdomain. Bei einem Port ohne Namen leer: ihren Namen („Port 5432“) übersetzt die Liste. */
  name: string;
  otherNames: string[];
  destinations: string[];
  state: TargetState;
  /** Die Reserve ist eingesprungen: es läuft, aber kein gewöhnliches Ziel antwortet. */
  onReserve: boolean;
  /** Ob etwas davor steht, das Besucher aufhält: Sperre, Länder, Bot-Prüfung, Liste der Absender. */
  protected: boolean;
  /** Ob nicht jeder hineindarf: gesperrt, ganz oder für einzelne Domains, oder nur für bestimmte Absender. */
  locked: boolean;
  /** `null`: dazu gibt es keine Messung. */
  traffic: TargetTraffic | null;
}

export type StateFilter = 'all' | 'up' | 'trouble' | 'protected';
export type TargetSort = 'name' | 'requests' | 'response' | 'errors';
export const TARGET_SORTS: readonly TargetSort[] = ['name', 'requests', 'response', 'errors'];

/** Wonach sortiert ist. `reversed`: andersherum als üblich, also Z vor A und das Kleinste zuerst. */
export interface TargetOrder {
  by: TargetSort;
  reversed: boolean;
}

/** Wie die Liste geteilt ist: nach Zugriff, nach Gruppe oder gar nicht. */
export type TargetGrouping = 'access' | 'group' | 'none';
export const TARGET_GROUPINGS: readonly TargetGrouping[] = ['access', 'group', 'none'];

const isOnReserve = (proxy: ProxyRow, id: string): boolean => proxy.onReserve?.includes(id) ?? false;

export function isTrouble(row: Pick<TargetRow, 'state'>): boolean {
  return row.state === 'down' || row.state === 'partial';
}

/** Selbst gesperrt oder von der gesperrten Wildcard eines anderen Ziels getroffen. */
function isLocked(service: HaproxyService): boolean {
  return service.lockedDomains.length > 0 || service.lockedBy.length > 0;
}

function guarded(service: HaproxyService, proxy: ProxyRow): boolean {
  return (
    isLocked(service) ||
    hasCountries(service) ||
    (!service.redirect && (proxy.botCheck === 'all' || (service.botCheck && proxy.botCheck !== 'off')))
  );
}

/** Alle Ziele und TCP-Weiterleitungen in einer Gruppe, ohne das Ziel der Oberfläche. */
export function targetRows(proxy: ProxyRow, traffic: TargetTrafficView | null): TargetRow[] {
  const measured = (ids: string[]) => (traffic ? trafficOf(traffic, ids) : null);
  const services = proxy.services
    .filter((service) => service.scope !== null && !belongsToStrix(proxy, service))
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
      onReserve: !service.paused && isOnReserve(proxy, service.id),
      protected: guarded(service, proxy),
      locked: isLocked(service),
      traffic: measured([service.id, ...service.routes.map((route) => routeBackendFor(service.id, route.name))]),
    }));
  const streams = proxy.streams
    .filter((stream) => stream.scope !== null)
    .map((stream): TargetRow => ({
      id: stream.id,
      scope: stream.scope as string,
      kind: streamKind(stream),
      proxy,
      service: null,
      stream,
      name: stream.name || (stream.domains[0] ?? ''),
      otherNames: stream.name ? stream.domains : stream.domains.slice(1),
      destinations: stream.servers.map((server) => server.target),
      state: proxy.health[stream.id] ?? 'unknown',
      onReserve: isOnReserve(proxy, stream.id),
      protected: stream.allowedSources.length > 0 || stream.portal !== null || hasCountries(stream),
      locked: stream.allowedSources.length > 0 || stream.portal !== null,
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

/**
 * Die Hauptdomain und was davorsteht: `shop.example.org` ist `example.org` und `shop`. Endungen wie
 * `co.uk` erkennt sie an den zwei kurzen Teilen, eine Liste aller Endungen braucht es dafür nicht.
 */
function domainParts(name: string): [base: string, rest: string] {
  const labels = name.split('.');
  const suffix = labels.length > 2 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3 ? 3 : 2;
  return [labels.slice(-suffix).join('.'), labels.slice(0, -suffix).join('.')];
}

/** Erst nach Hauptdomain, dann nach dem Rest: alle Adressen einer Domain stehen beisammen, sie selbst zuerst. */
function byName(a: TargetRow, b: TargetRow): number {
  // Eine durchgereichte Domain steht bei den Domains, Ports stehen dahinter.
  const [left, right] = [a, b].map((row) => row.stream !== null && row.stream.domains.length === 0);
  if (left && right) return (a.stream!.port ?? 0) - (b.stream!.port ?? 0);
  if (left || right) return left ? 1 : -1;
  const [one, other] = [a, b].map((row) => domainParts(row.stream?.domains[0] ?? row.name));
  return one[0].localeCompare(other[0], 'de') || one[1].localeCompare(other[1], 'de');
}

const VALUE: Record<Exclude<TargetSort, 'name'>, (row: TargetRow) => number | null> = {
  requests: (row) => row.traffic?.requests ?? null,
  response: (row) => row.traffic?.responseMs ?? null,
  errors: (row) => row.traffic?.errorShare ?? null,
};

/** Was gestört ist, steht immer oben, Unbekanntes immer am Ende, auch andersherum sortiert. */
export function sortTargets(rows: readonly TargetRow[], { by, reversed }: TargetOrder): TargetRow[] {
  const direction = reversed ? -1 : 1;
  return [...rows].sort((a, b) => {
    const trouble = Number(isTrouble(b)) - Number(isTrouble(a));
    if (trouble !== 0) return trouble;
    if (by === 'name') return direction * byName(a, b);
    const [left, right] = [VALUE[by](a), VALUE[by](b)];
    if (left === null || right === null) return Number(left === null) - Number(right === null) || byName(a, b);
    return direction * (right - left) || byName(a, b);
  });
}

/** Der nächste Zustand nach einem Klick auf einen Spaltenkopf: erst die übliche Richtung, dann umgekehrt. */
export function nextOrder(order: TargetOrder, by: TargetSort): TargetOrder {
  return { by, reversed: order.by === by && !order.reversed };
}

export interface TargetSection {
  key: string;
  /** Die Überschrift, eine Gruppe oder ein Text aus `ACCESS_SECTIONS`. `null`: die Liste ist nicht geteilt. */
  title: string | null;
  rows: TargetRow[];
}

/** Gestörtes bleibt auch geteilt ganz oben: ein Ausfall soll nicht unter „Offen“ verschwinden. */
const ACCESS_SECTIONS: { key: string; title: string; test: (row: TargetRow) => boolean }[] = [
  { key: 'trouble', title: msgid('Gestört'), test: isTrouble },
  { key: 'locked', title: msgid('Gesperrt'), test: (row) => !isTrouble(row) && row.locked },
  { key: 'open', title: msgid('Offen'), test: (row) => !isTrouble(row) && !row.locked },
];

/** Sortiert und geteilt. Leere Abschnitte fallen weg, und einer allein braucht keine Überschrift. */
export function targetSections(
  rows: readonly TargetRow[],
  order: TargetOrder,
  grouping: TargetGrouping,
  groups: readonly ScopePage[]
): TargetSection[] {
  const whole: TargetSection[] = [{ key: 'all', title: null, rows: sortTargets(rows, order) }];
  if (grouping === 'none') return whole;
  const inGroup = (row: TargetRow, group: ScopePage) => row.scope.toUpperCase() === group.scope.toUpperCase();
  const parts =
    grouping === 'access'
      ? ACCESS_SECTIONS.map(({ key, title, test }) => ({ key, title, rows: rows.filter(test) }))
      : [
          ...groups.map((group) => ({ key: `group:${group.scope}`, title: group.title, rows: rows.filter((row) => inGroup(row, group)) })),
          { key: 'rest', title: msgid('Weitere'), rows: rows.filter((row) => !groups.some((group) => inGroup(row, group))) },
        ];
  const filled = parts.filter((part) => part.rows.length > 0).map((part) => ({ ...part, rows: sortTargets(part.rows, order) }));
  return filled.length > 1 ? filled : whole;
}
