import type { NetworkKind } from '../geoip/network-sources';
import type { Operator } from '../geoip/operators';
import { msgid } from '../i18n/translate';
import type { AddressStanding } from './address-standing';
import type { Counted, TrafficFilter } from './access-log';
import type { RequestEntry } from './log-view';
import type { Rejection } from './rejections';

/**
 * Die Einzelheiten der Statistik: was die Route liefert und wie sich die Ebenen im
 * Fenster aufeinander beziehen. Rein, damit Fenster und Tests es benutzen können.
 */

export interface TrafficDetail {
  collectedAt: string;
  lines: number;
  requests: number;
  bytes: number;
  avgMs: number | null;
  from: string | null;
  to: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  classes: Record<'http2xx' | 'http3xx' | 'http4xx' | 'http5xx' | 'httpOther', number>;
  hours: { hour: string; count: number }[];
  /** `hours` zählt je Minute: der Zeitraum ist kurz. */
  byMinute: boolean;
  /** Das Log beginnt erst hier, nach dem Anfang des gewählten Zeitraums. `null`: es deckt ihn ab. */
  logStart: string | null;
  uniqueIps: number;
  uniquePaths: number;
  ips: (Counted & { country: string | null })[];
  /** `null`: keine Länder-Tabelle. Adressen ohne Land stehen unter `NO_COUNTRY`. */
  countries: Counted[] | null;
  backends: (Counted & { errors: number })[];
  /** `host`, wo das Ziel genau eine Domain hat. */
  paths: (Counted & { backend: string; host: string | null })[];
  statusCodes: Counted[];
  methods: Counted[];
  /** Die neuesten Anfragen, neueste zuerst. */
  entries: (RequestEntry & { rejection: Rejection | null })[];
  /** Zu der Adresse oder dem Land, auf das eingegrenzt ist: der Eintrag der Sperre, oder `null`, wenn keine gilt. */
  blockedBy: string | null;
  /** Was die Schutzregeln über die Adresse sagen, auf die eingegrenzt ist. */
  standing: AddressStanding | null;
  /** Woher die Adresse kommt, auf die eingegrenzt ist. `null` darin heißt unbekannt, ohne `kinds` sagt keine Liste etwas. */
  origin: { country: string | null; operator: Operator | null; kinds: NetworkKind[] } | null;
}

/** Was im Log als Ziel steht und keines ist: HAProxy selbst, die Anmeldung, die Seite für fremde Namen. */
const OWN_TARGETS: Record<string, string> = {
  public_https: msgid('Von HAProxy beantwortet'),
  public_http: msgid('Von HAProxy beantwortet'),
  strix_sni: msgid('Von HAProxy beantwortet'),
  default_404: msgid('Unbekannte Domain'),
  strix_login: msgid('Anmeldung vor Websites'),
};

/** Der Name eines Ziels, wie ihn jemand versteht. Als Schlüssel für `t()`, `null`: der Name selbst. */
export function ownTargetName(backend: string): string | null {
  return OWN_TARGETS[backend] ?? null;
}

/** Wonach sich eingrenzen lässt. */
export type Dimension = 'backend' | 'path' | 'ip' | 'country' | 'status' | 'method';

/** Eine Eingrenzung. Ein Pfad gehört zu seinem Ziel: `/` gibt es auf jeder Website. Ein Zeitraum kommt aus einem Diagramm. */
export interface Pin {
  dim: Dimension | 'time';
  value: string;
  backend?: string;
}

export function filterOf(pins: readonly Pin[], scope?: string): TrafficFilter {
  const filter: TrafficFilter = scope ? { backend: scope } : {};
  for (const pin of pins) {
    filter[pin.dim] = pin.value;
    if (pin.backend) filter.backend = pin.backend;
  }
  return filter;
}

/** Die Klassen der Zeitreihe: `4xx` steht für alle Codes darin, `other` für alles außerhalb von 2xx bis 5xx. */
export const STATUS_CLASSES: Record<string, string> = {
  http2xx: '2xx',
  http3xx: '3xx',
  http4xx: '4xx',
  http5xx: '5xx',
  httpOther: 'other',
};

function isStatusClass(status: string | undefined): boolean {
  return status !== undefined && Object.values(STATUS_CLASSES).includes(status);
}

/** Was es zu den Eingrenzungen noch aufzuteilen gibt: eine Adresse hat nur ein Land. */
export function openDimensions(filter: TrafficFilter): Dimension[] {
  return (['backend', 'path', 'ip', 'country', 'status', 'method'] as const).filter((dim) => {
    // Eine Klasse lässt sich noch in ihre Codes aufteilen.
    if (dim === 'status' && isStatusClass(filter.status)) return true;
    if (filter[dim]) return false;
    return !(dim === 'country' && filter.ip);
  });
}

const STATUS_NAMES: Record<string, string> = {
  '2xx': msgid('Erfolgreich'),
  '3xx': msgid('Weitergeleitet'),
  '4xx': msgid('Anfragefehler'),
  '5xx': msgid('Serverfehler'),
  '-1': msgid('Keine Antwort'),
  '200': msgid('Erfolgreich'),
  '201': msgid('Angelegt'),
  '202': msgid('Angenommen'),
  '204': msgid('Erfolgreich, ohne Inhalt'),
  '206': msgid('Teil einer Datei'),
  '301': msgid('Dauerhaft umgezogen'),
  '302': msgid('Weitergeleitet'),
  '303': msgid('Weitergeleitet'),
  '304': msgid('Unverändert'),
  '307': msgid('Weitergeleitet'),
  '308': msgid('Dauerhaft umgezogen'),
  '400': msgid('Ungültige Anfrage'),
  '401': msgid('Anmeldung erforderlich'),
  '403': msgid('Kein Zugriff'),
  '404': msgid('Seite nicht gefunden'),
  '405': msgid('Nicht erlaubt'),
  '408': msgid('Zeitüberschreitung'),
  '410': msgid('Nicht mehr vorhanden'),
  '413': msgid('Zu groß'),
  '429': msgid('Zu viele Anfragen'),
  '499': msgid('Vom Besucher abgebrochen'),
  '500': msgid('Interner Fehler'),
  '501': msgid('Nicht unterstützt'),
  '502': msgid('Fehlerhafte Antwort'),
  '503': msgid('Gerade nicht erreichbar'),
  '504': msgid('Zeitüberschreitung'),
};

/** Was ein Statuscode heißt, als Schlüssel für `t()`. `null`: ein seltener. */
export function statusName(code: string): string | null {
  return STATUS_NAMES[code] ?? null;
}

/** Die Farbe der Statusklasse, dieselbe wie in den Diagrammen. */
export function statusColor(code: string): string {
  return /^[2-5]/.test(code) ? `var(--viz-${code[0]}xx)` : 'var(--text-tertiary)';
}

/** Die Marke eines Status in einer Liste. Ohne Status kam keine Antwort. */
export function statusBadge(status: number | null): string {
  if (status === null || status >= 500) return 'badge-danger';
  if (status >= 400) return 'badge-warning';
  return status >= 200 && status < 300 ? 'badge-success' : 'badge-neutral';
}
