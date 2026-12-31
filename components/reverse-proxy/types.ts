import type {
  HaproxyScope,
  HaproxyScopeInfo,
  HaproxyService,
  HeaderDirection,
  ServiceHealth,
} from '@/lib/haproxy/config';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import type { TrialPort } from '@/lib/haproxy/trial-ports';
import type { SurfaceTarget } from '@/lib/haproxy/protected';
import type { CertificateSource, Exposure } from '@/lib/types';

/**
 * HAProxy mit dem, was gerade in seiner `haproxy.cfg` steht.
 * Die Antwort von `/api/haproxy/services` — es gibt keine Collection dahinter,
 * gelesen wird bei jedem Aufruf direkt aus der Datei.
 *
 * Die Route liefert eine Liste mit genau einem Eintrag.
 */
export interface ProxyRow {
  $id: string;
  name: string;
  host: string;
  version: string | null;
  acmeReady: boolean;
  /** Gesetzt, solange HAProxy zur Probe auf anderen Ports lauscht. */
  trialPorts?: TrialPort[];
  /** Die eingerichteten DNS-Anbieter. Leer heißt: keine
   *  Wildcard ausstellbar, denn HTTP-01 kann sie nicht. */
  dnsHooks: string[];
  /** Die Domains mit einem CNAME-Weg. Ihr Zertifikat braucht keinen DNS-Anbieter. */
  delegated: string[];
  /** Intern oder öffentlich. Bei `internal` geht jedes Zertifikat über DNS-01. */
  exposure: Exposure;
  /** `upload`: Strix beantragt nie selbst, ein Ziel braucht ein vorhandenes Zertifikat. */
  certificateSource: CertificateSource;
  /** Ein eigener ACME-Server erreicht Strix über Port 80: HTTP-01 auch intern. */
  httpChallenge: boolean;
  /** Die Domains jeder gültigen PEM-Datei auf der Maschine. */
  presentCertificates: string[][];
  /** Die Namen der hinterlegten Zertifizierungsstellen. Fehlt das Feld (andere Routen), ist keine bekannt. */
  backendCas?: string[];
  services: HaproxyService[];
  /** Das Ziel, über das die Adresse von Strix läuft. Es und seine Gruppe lassen
   *  sich nicht entfernen (`lib/haproxy/protected.ts`). `null`: es gibt keins. */
  surface: SurfaceTarget | null;
  /** Die TCP-Weiterleitungen derselben Datei: `listen`-Abschnitte in `mode tcp`.
   *  Sie stehen in denselben Marker-Blöcken und deshalb in derselben
   *  Liste wie die Dienste. */
  streams: HaproxyStream[];
  /** Die Gruppen, aus den Marker-Paaren der Datei gelesen. */
  scopes: HaproxyScopeInfo[];
  /** Von wo aus gerade zugegriffen wird, als Vorschlag für die erlaubten Adressen. */
  clientIp: string | null;
  /** Die Header, die das Frontend schon für alle Ziele setzt, je Richtung. */
  globalHeaders: Record<HeaderDirection, string[]>;
  /** Wen die Bot-Prüfung trifft. `off`: Experimentelles ist aus, dann wirkt sie auch dort nicht, wo sie am Ziel steht. */
  botCheck?: 'all' | 'targets' | 'off';
  /** `timeout tunnel` aus dem `defaults`-Block, oder `null`: dann gilt es nicht für alle. */
  defaultsTunnel: string | null;
  /** Was HAProxy über die Ziele weiß, je Dienst-ID. Ein fehlender Eintrag heißt
   *  „nicht bekannt" und nicht „in Ordnung". */
  health: Record<string, ServiceHealth>;
  /** Die Einträge, bei denen gerade die Reserve einspringt. Fehlt das Feld (andere Routen), ist nichts bekannt. */
  onReserve?: string[];
  error: string | null;
}

/**
 * Die Gruppen, nach denen sich die Liste „Ziele“ filtern lässt. Die Aufteilung ist
 * keine Erfindung der Oberfläche — es sind die Marker-Blöcke der Konfiguration.
 *
 * Sie ist nicht aufgezählt: welche es gibt, sagt die Datei. Eine feste Liste
 * hier wäre die zweite Quelle daneben, und eine neue Gruppe bräuchte einen
 * Commit. Eine frische Installation hat keine.
 *
 * Für alles außerhalb der Marker gibt es keine Gruppe: das
 * sind Einträge, die dieses Werkzeug ohnehin nicht anfasst. Dass es sie gibt,
 * bleibt trotzdem sichtbar (`unmanagedCount`) — ein Dienst, der nirgends
 * auftaucht, ist der Grund, aus dem später eine Domain doppelt vergeben wird.
 */
export interface ScopePage {
  /** Der Teil in der Adresse: /reverse-proxy?gruppe=<slug>. */
  slug: string;
  /** Der Name im Marker. */
  scope: HaproxyScope;
  title: string;
  /** Ob sie sich wieder entfernen ließe. */
  removable: boolean;
  /** Gesetzt, wenn in ihr das Ziel der Oberfläche liegt: dann bleibt sie stehen. */
  surface: SurfaceTarget | null;
}

/** Die Gruppen: die Marker-Blöcke der Konfiguration. */
export function scopePages(proxies: ProxyRow[]): ScopePage[] {
  const pages = new Map<string, ScopePage>();
  for (const proxy of proxies) {
    for (const scope of proxy.scopes) {
      const key = scope.name.toUpperCase();
      const surface = proxy.surface?.scope?.toUpperCase() === key ? proxy.surface : null;
      const existing = pages.get(key);
      if (existing) {
        existing.removable = existing.removable && scope.removable;
        existing.surface = existing.surface ?? surface;
        continue;
      }
      pages.set(key, {
        slug: scope.slug,
        scope: scope.name,
        title: scope.label,
        removable: scope.removable,
        surface,
      });
    }
  }
  return [...pages.values()];
}

/** Die Gruppe, die „Ziel anlegen“ selbst anlegt, wenn es noch keine gibt. */
const DEFAULT_SCOPE = 'STANDARD';

/** Wo sich etwas anlegen lässt: in der Gruppe der Oberfläche legt niemand von Hand an. */
export function writableGroups(proxies: ProxyRow[]): ScopePage[] {
  return scopePages(proxies).filter((page) => !page.surface);
}

/** Wie die Gruppe heißt, die „Ziel anlegen“ anlegt. `DEFAULT_SCOPE` kann der Oberfläche gehören. */
export function newGroupName(proxies: ProxyRow[]): string {
  const taken = new Set(scopePages(proxies).map((page) => page.scope.toUpperCase()));
  let name = DEFAULT_SCOPE;
  for (let n = 2; taken.has(name); n++) name = `${DEFAULT_SCOPE}_${n}`;
  return name;
}

/**
 * Die Gruppen, die ein Formular zur Wahl stellt. Unvollständige (nur einer der beiden Marker) nicht: der
 * Block landete sonst irgendwo. Die der Oberfläche auch nicht, außer der Eintrag liegt schon darin
 * (`current`; `refuseSurfaceScopeEntry`, dieselbe Regel wie die Route).
 */
export function selectableScopes(proxies: ProxyRow[], serverId: string, current: string | null | undefined): HaproxyScopeInfo[] {
  const proxy = proxies.find((p) => p.$id === serverId);
  const surface = proxy?.surface?.scope?.toUpperCase() ?? null;
  return (proxy?.scopes ?? []).filter(
    ({ name, complete }) => complete && (surface === null || name.toUpperCase() !== surface || current?.toUpperCase() === surface)
  );
}

/** Mit welcher Gruppe ein Formular beginnt: die erste gewünschte, die zur Wahl steht, sonst die erste der Liste. */
export function firstSelectable(options: readonly { name: string }[], wanted: readonly (string | null | undefined)[]): string {
  const found = wanted.find((name) => options.some((option) => option.name === name));
  return found ?? options[0]?.name ?? '';
}

/**
 * Die Gruppen, von denen die Seite „Ziele“ spricht: leer heißt, sie nennt keine.
 *
 * Die Gruppe der Oberfläche und des Captive Portals gehört nicht dazu, sie ist Strixs eigene Sache. Liegt in ihr noch
 * anderes, bleibt sie stehen: sonst fände niemand dessen Gruppe. Gibt es daneben nur
 * `DEFAULT_SCOPE`, hat noch niemand eine angelegt. Eine einzelne Gruppe mit eigenem Namen
 * zählt dagegen: wer sie angelegt hat, sucht sie auch.
 */
export function visibleGroups(proxies: ProxyRow[]): ScopePage[] {
  const groups = scopePages(proxies).filter((page) => {
    const services = servicesInScope(proxies, page.scope);
    const own = services.filter(({ proxy, service }) => belongsToStrix(proxy, service)).length;
    return own === 0 || services.length + streamsInScope(proxies, page.scope).length > own;
  });
  return groups.length > 1 || groups.some((page) => page.scope.toUpperCase() !== DEFAULT_SCOPE) ? groups : [];
}

export function scopePageFor(proxies: ProxyRow[], slug: string): ScopePage | undefined {
  return scopePages(proxies).find((page) => page.slug === slug);
}

/**
 * Das Ziel, über das Strix selbst erreichbar ist, und die Seite des Captive Portals stehen unter
 * „Ziele“ nirgends: sie gehören Strix, und wer dort aufräumt, hat sie nicht gemeint. Bearbeitet
 * werden sie unter „Allgemein“ und „Captive Portal“.
 */
export function belongsToStrix(proxy: ProxyRow, service: HaproxyService): boolean {
  return proxy.surface?.serviceId === service.id || service.portalPage;
}

/** Alle Dienste einer Gruppe. */
export function servicesInScope(
  proxies: ProxyRow[],
  scope: HaproxyScope
): { proxy: ProxyRow; service: HaproxyService }[] {
  // Nach Namen: in der Datei rückt ein geändertes Ziel ans Ende, auf der Seite soll es stehen bleiben.
  const nameOf = (service: HaproxyService) => service.domains[0] ?? service.id;
  return proxies.flatMap((proxy) =>
    proxy.services
      .filter((service) => service.scope?.toUpperCase() === scope.toUpperCase())
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
      .map((service) => ({ proxy, service }))
  );
}

/** Dasselbe für die TCP-Weiterleitungen. Sie liegen in denselben Gruppen und
 *  stehen auf derselben Seite, nur unter eigener Überschrift. */
export function streamsInScope(
  proxies: ProxyRow[],
  scope: HaproxyScope
): { proxy: ProxyRow; stream: HaproxyStream }[] {
  return proxies.flatMap((proxy) =>
    proxy.streams
      .filter((stream) => stream.scope?.toUpperCase() === scope.toUpperCase())
      .map((stream) => ({ proxy, stream }))
  );
}

/** Einträge außerhalb jedes Marker-Blocks. Sie haben keine Seite mehr, aber die
 *  Übersicht nennt ihre Anzahl. Die TCP-Weiterleitungen zählen mit: ein
 *  `listen`-Abschnitt, den niemand sieht, ist der Grund, aus dem später ein
 *  Port doppelt vergeben wird. */
export function unmanagedCount(proxies: ProxyRow[]): number {
  return proxies.reduce(
    (sum, proxy) =>
      sum +
      proxy.services.filter((service) => service.scope === null).length +
      proxy.streams.filter((stream) => stream.scope === null).length,
    0
  );
}
