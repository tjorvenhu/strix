/**
 * Der geteilte Teil von `/api/internal/haproxy/**` — die Reverse-Proxy-API für
 * andere Dienste.
 *
 * ── Warum es sie gibt ──
 *
 * Ein Deploy-Skript oder eine Pipeline braucht für ein neues Projekt eine
 * Domain am Reverse-Proxy. Ohne diesen Weg wäre das ein Dialog, den jemand von
 * Hand ausfüllt. Die Richtung ist **Aufrufer → Strix**, nie umgekehrt.
 *
 * ── Was hier NICHT noch einmal entsteht ──
 *
 * Kein zweiter Weg auf `haproxy.cfg`. Die Routen unter `/api/internal` rufen
 * dieselben Funktionen wie der Dialog (`api-actions.ts`).
 *
 * Der einzige Unterschied ist der Aufrufer: ein Token statt einer Sitzung, und
 * damit `serviceActor` im Audit und in der Historie. Wer im Nachhinein fragt,
 * wer diese Domain angelegt hat, liest den Namen des Tokens und nicht eine
 * E-Mail-Adresse, die es nie gab.
 *
 * ── Eine Maschine, als Liste ──
 *
 * Strix verwaltet genau ein HAProxy (`localServer()`). `serverId`, `serverName`
 * und die Listen in den Antworten gehören trotzdem zur Schnittstelle: ein
 * Aufrufer findet darin immer genau einen Eintrag und muss keine Kennung
 * mitschicken.
 */

import { ApiError } from '../api';
import { msg, msgid } from '../i18n/translate';
import type { AccessLevel } from '../access';
import { getClientIP } from '../audit';
import { autoDnsDomains, domainsWithoutZone } from '../dns/sync';
import { selectedDnsDomains } from '../dns/zones';
import { probeProxy, type ProxyProbe } from './provision';
import {
  parseScopes,
  onReserve,
  scopeSlug,
  serviceHealth,
  type BackendTls,
  type HeaderRule,
  type HaproxyService,
  type HaproxyScopeInfo,
  type BackendServerState,
  type ServiceHealth,
} from './config';
import type { ClientCert } from './client-cert';
import type { CountryRule } from './countries';
import type { HealthcheckOptions } from './healthcheck';
import type { PathRewrite } from './path-rewrite';
import type { SendProxy } from './send-proxy';
import { isOpenToAll, type HaproxyStream } from './streams';
import type { UserHeaders } from './user-headers';
import { trialPorts, type TrialPort } from './trial-ports';
import { surfaceTarget, type SurfaceProtection, type SurfaceTarget } from './protected';
import type { HaproxyActor } from './runner';
import type { Server } from '../types';
import { localServer } from '../helpers';

/**
 * Die Maschine, auf der der Aufruf landet.
 *
 * Ohne Angabe die lokale: ein Aufrufer muss keine Kennung kennen, die es nur
 * einmal gibt. Eine genannte `serverId` wird trotzdem geprüft und nicht
 * ignoriert. Ein Aufrufer, der eine fremde Kennung schickt, meint einen
 * anderen Server, und ihm hier stillschweigend zu antworten hieße,
 * seine Domain an der falschen Stelle anzulegen.
 */
export async function resolveProxy(serverId: unknown): Promise<Server> {
  const wanted = String(serverId ?? '').trim();
  const local = localServer();

  if (wanted && wanted !== local.$id) {
    throw new ApiError(
      msg('Kein Reverse-Proxy mit der ID "{wanted}". Strix verwaltet genau einen: "{id}". serverId kann weggelassen werden.', {
        wanted,
        id: local.$id,
      }),
      404
    );
  }
  return local;
}

/** Wo `serverId` steht: im Rumpf, wenn es einen gibt, sonst in der Adresse. */
export function wantedServer(request: Request, body?: { serverId?: unknown }): string | null {
  const fromBody = body?.serverId;
  if (fromBody !== undefined && fromBody !== null) return String(fromBody);
  return new URL(request.url).searchParams.get('serverId');
}

/**
 * Der Aufrufer als Actor für Lauf und Audit.
 *
 * `HaproxyActor` heißt sein zweites Feld `email`, weil es beim Menschen eine
 * ist; hier steht der Name des Dienstes darin. Das ist kein Notbehelf, sondern
 * genau das, was `serviceActor` überall sonst auch tut — die Zeile in der
 * Historie soll den Namen des Tokens tragen und nicht `service:68a3f1c2`.
 *
 * `serviceActor` wird bewusst NICHT hier drin aufgerufen, sondern in der Route
 * hineingereicht: so steht in jeder schreibenden Routendatei sichtbar, dass sie
 * den Dienst ins Audit schreibt.
 */
export function haproxyActor(
  actor: { userId: string; userEmail: string },
  request: Request,
  access?: AccessLevel
): HaproxyActor {
  return { userId: actor.userId, email: actor.userEmail, ip: getClientIP(request), ...(access ? { access } : {}) };
}

/**
 * Welche Domains einen DNS-Eintrag bekommen.
 *
 * Drei Formen, und alle drei sind Ansagen des Aufrufers:
 *   - fehlt      → keine. Wie im Dialog, wenn niemand einen Haken setzt.
 *   - `'auto'`   → jede Domain, für die es hier eine Zone gibt (`autoDnsDomains`). Die übrigen
 *                  nennt der Lauf: der Aufrufer sieht die Zonen nicht.
 *   - Liste      → genau diese, geschnitten mit den Domains des Dienstes.
 *
 * Der Schnitt ist derselbe Riegel wie im Browser-Weg (`selectedDnsDomains`):
 * ohne ihn ließe sich über die Dienst-Route ein Eintrag in einer beliebigen
 * verwalteten Zone anlegen, ohne dass am Proxy irgendetwas damit zu tun hätte.
 */
export async function readDnsOrders(value: unknown, domains: string[]): Promise<{ ensure: string[]; unmanaged?: string[] }> {
  if (value === 'auto') return { ensure: await autoDnsDomains(domains), unmanaged: await domainsWithoutZone(domains) };
  return { ensure: selectedDnsDomains(value, domains) };
}

/**
 * Ein Ziel, wie es ein anderer Dienst liest.
 *
 * `weight: null` heißt **keine `weight`-Angabe** und nicht 1. Ein Aufrufer, der
 * ein GET macht, etwas ändert und zurückschickt, würde sonst eine Zahl in jede
 * Zeile schreiben, in der vorher keine stand — der Diff wäre voll von
 * Änderungen, die niemand angefordert hat.
 */
interface ServerEntry {
  name: string;
  target: string;
  check: boolean;
  weight: number | null;
  /** Eine Reserve: bekommt erst dann etwas, wenn keins der übrigen Ziele antwortet. */
  backup: boolean;
}

function serverEntry(s: {
  name: string;
  target: string;
  check: boolean;
  weight: number | null;
  backup?: boolean;
}): ServerEntry {
  return { name: s.name, target: s.target, check: s.check, weight: s.weight, backup: s.backup === true };
}

/**
 * Ein Dienst, wie ihn ein anderer Dienst liest.
 *
 * Flach und ohne die Felder, die nur die Oberfläche braucht: `aclName` und
 * `auto` sind Innenleben der Konfiguration. `editable`, `removable` und
 * `shadowedBy` stehen dagegen mit drin, weil sie Antworten auf Fragen sind, die
 * ein Aufrufer VOR seinem nächsten Aufruf hat — ein PATCH auf einen Eintrag mit
 * `editable: false` wird abgelehnt, und das soll er vorher wissen können.
 */
export interface ServiceView extends CountryRule, HealthcheckOptions {
  serverId: string;
  serverName: string;
  id: string;
  scope: string | null;
  /** Der Adressteil der Gruppe, für einen Link in die Oberfläche. */
  scopeSlug: string | null;
  domains: string[];
  lockedDomains: string[];
  /**
   * Wie die gesperrten Domains gesperrt sind: `ip` über die Adresse (`allowedIps`),
   * `password` mit einer Passwortabfrage, `null` ohne gesperrte Domain.
   *
   * Nur die Art. Hash und Cookie-Wert der Passwortsperre gehen nicht hinaus:
   * der Cookie-Wert ist der Durchlass selbst.
   */
  lockMode: 'ip' | 'password' | 'users' | null;
  /** Kennungen der erlaubten Konten, mit `lockMode: 'users'`. */
  lockUsers: string[];
  /** Kennungen der erlaubten Benutzergruppen, bei `lock: 'users'`. */
  lockGroups: string[];
  /** Die Adressen und Netze, die hineindürfen, mit `lockMode: 'ip'`. */
  allowedIps: string[];
  /** Ausnahmen von der Sperre. Geprüft in der Reihenfolge `bypassIps`, `deniedPaths`, `openPaths`. */
  openPaths: string[];
  bypassIps: string[];
  deniedPaths: string[];
  /** Kennungen der Konten und Benutzergruppen, deren angemeldete Adressen durchkommen (Captive Portal). */
  portalUsers: string[];
  portalGroups: string[];
  /** Dieses Ziel ist die Seite des Captive Portals. */
  portalPage: boolean;
  /** Eigene HAProxy-Zeilen: im Backend des Ziels, und `http-request`-Regeln nur für seine Domains. */
  customBackend: string[];
  customFrontend: string[];
  /** Unter welchen Namen das Ziel den angemeldeten Benutzer bekommt. `null`: gar nicht. */
  userHeaders: UserHeaders | null;
  servers: ServerEntry[];
  /** Gesetzt heißt: der Eintrag leitet weiter, statt etwas zu bedienen. Dann
   *  sind `servers` und `routes` leer. */
  redirect: { to: string; keepPath: boolean; permanent: boolean } | null;
  /** Die Ziele einer Pfad-Regel tragen kein `weight`: sie verteilen nichts, sie
   *  trennen. Siehe `RouteServerInput`. */
  routes: {
    name: string;
    paths: string[];
    servers: { name: string; target: string; check: boolean }[];
    check: boolean;
    backendTls: BackendTls;
    /** Wie beim Ziel, eigen je Regel. */
    backendVerifyHost: string | null;
    sendProxy: SendProxy | null;
    rewrite: PathRewrite | null;
  }[];
  /** Das Verteilverfahren. `null` heißt: keine `balance`-Zeile, es gilt der
   *  `defaults`-Block der Maschine. Nicht „roundrobin" — was dort steht, weiß
   *  auch dieser Aufruf nicht. */
  balance: string | null;
  /** Sitzungsbindung über einen Cookie. */
  sticky: boolean;
  /** Feste Header an den Besucher und an das Ziel, und ob offene Verbindungen
   *  lange bleiben (`timeout tunnel 1h`). Was früher `preset` hieß, steht hier
   *  als das, was es in der Datei immer war: zwei Header bzw. das Timeout. */
  responseHeaders: HeaderRule[];
  requestHeaders: HeaderRule[];
  tunnel: boolean;
  /** Jeder Besucher dieses Ziels löst zuerst die Bot-Prüfung. */
  botCheck: boolean;
  /** Fehler dieses Ziels zählen nicht als auffälliges Verhalten. */
  guardExempt: boolean;
  /** Besucher sehen die Wartungsseite statt des Ziels. */
  paused: boolean;
  /** HAProxy packt Textantworten auf dem Weg zum Besucher. */
  compression: boolean;
  /** Der Anfang des Pfads, den das Ziel statt des aufgerufenen bekommt. `null`: es bekommt den aufgerufenen. */
  rewrite: PathRewrite | null;
  healthcheck: boolean;
  /** Wie HAProxy die Ziele anspricht: `off` HTTP, `insecure` HTTPS ohne
   *  Prüfung des Zertifikats, `verify` HTTPS gegen die CAs des Systems,
   *  `ca:<name>` gegen eine hinterlegte Zertifizierungsstelle. */
  backendTls: BackendTls;
  /** Der feste Name, gegen den das Zertifikat der Ziele geprüft wird. `null`:
   *  die Domain der Anfrage. */
  backendVerifyHost: string | null;
  /** Ob das Ziel die Adresse des Besuchers über das PROXY-Protokoll bekommt, und in welcher Fassung. */
  sendProxy: SendProxy | null;
  /** Client-Zertifikate (mTLS) an allen Domains des Ziels. `null`: HAProxy fragt nach keinem. */
  clientCert: ClientCert | null;
  editable: boolean;
  removable: boolean;
  /**
   * Über dieses Ziel läuft die Adresse von Strix (`protected.ts`). Dann wird ein
   * DELETE abgelehnt, auch bei `removable: true`, und ein PATCH, nach dem das
   * Ziel die Domain der Oberfläche nicht mehr trägt.
   */
  surface: boolean;
  /** Die ID des Eintrags, dessen Weiche diesem den Verkehr wegnimmt. */
  shadowedBy: string | null;
  /** Die IDs der Ziele, deren gesperrte Wildcard auch dieses trifft. `lockMode: null` heißt dann
   *  nicht, dass es offen ist. */
  lockedBy: string[];
  /** Was der Bearbeiten-Weg nicht abbilden kann. Leer ist der Normalfall. */
  extras: string[];
  /** Was HAProxy über die Ziele sagt. `unknown` heißt: keine Antwort am
   *  Stats-Socket oder kein Healthcheck, nie „alles unten". */
  health: ServiceHealth;
  /** Kein gewöhnliches Ziel antwortet, die Reserve ist eingesprungen. */
  onReserve: boolean;
}

export function serviceView(
  server: Server,
  service: HaproxyService,
  states: readonly BackendServerState[],
  surface: SurfaceTarget | null
): ServiceView {
  return {
    serverId: server.$id,
    serverName: server.name,
    id: service.id,
    scope: service.scope,
    scopeSlug: service.scope ? scopeSlug(service.scope) : null,
    domains: service.domains,
    lockedDomains: service.lockedDomains,
    lockMode:
      service.lockedDomains.length === 0 ? null : service.userLock ? 'users' : service.passwordLock ? 'password' : 'ip',
    lockUsers: service.userLock?.users ?? [],
    lockGroups: service.userLock?.groups ?? [],
    allowedIps: service.allowedIps,
    openPaths: service.openPaths,
    bypassIps: service.bypassIps,
    deniedPaths: service.deniedPaths,
    portalUsers: service.portal?.users ?? [],
    portalGroups: service.portal?.groups ?? [],
    portalPage: service.portalPage,
    customBackend: service.custom?.backend ?? [],
    customFrontend: service.custom?.frontend ?? [],
    userHeaders: service.userHeaders,
    servers: service.servers.map(serverEntry),
    redirect: service.redirect ? { ...service.redirect } : null,
    routes: service.routes.map((route) => ({
      name: route.name,
      paths: route.paths,
      servers: route.servers.map((s) => ({ name: s.name, target: s.target, check: s.check })),
      check: route.check,
      backendTls: route.backendTls,
      backendVerifyHost: route.backendVerifyHost,
      sendProxy: route.sendProxy,
      rewrite: route.rewrite,
    })),
    balance: service.balance,
    sticky: service.sticky,
    responseHeaders: service.responseHeaders,
    requestHeaders: service.requestHeaders,
    tunnel: service.tunnel,
    botCheck: service.botCheck,
    guardExempt: service.guardExempt,
    paused: service.paused,
    compression: service.compression,
    rewrite: service.rewrite,
    blockedCountries: service.blockedCountries,
    allowedCountries: service.allowedCountries,
    healthcheck: service.healthcheck,
    healthcheckPath: service.healthcheckPath,
    healthcheckHost: service.healthcheckHost,
    healthcheckStatus: service.healthcheckStatus,
    backendTls: service.backendTls,
    backendVerifyHost: service.backendVerifyHost,
    sendProxy: service.sendProxy,
    clientCert: service.clientCert,
    editable: service.editable,
    removable: service.removable,
    surface: surface?.serviceId === service.id,
    shadowedBy: service.shadowedBy,
    lockedBy: service.lockedBy,
    extras: service.extras,
    health: serviceHealth(service, states),
    onReserve: onReserve(service, states),
  };
}

/** Die Dienste einer Maschine aus einer bereits gelesenen Probe. */
export function servicesOf(
  server: Server,
  probe: ProxyProbe,
  protection: SurfaceProtection
): ServiceView[] {
  const surface = surfaceTarget(probe.services, protection);
  return probe.services.map((service) =>
    serviceView(server, service, probe.serverStates, surface)
  );
}

/**
 * Eine TCP-Weiterleitung, wie sie ein anderer Dienst liest.
 *
 * Flach wie `ServiceView` und mit denselben drei Auskünften über den nächsten
 * Aufruf: `editable`, `removable` und `extras`. Was hier fehlt und dort steht,
 * fehlt aus einem Grund — es gibt keine Domains, kein Zertifikat, keinen
 * DNS-Eintrag und keine Sperre einzelner Domains.
 *
 * `port: null` heißt **unbekannt** und nicht 0: der Abschnitt trägt keine
 * lesbare `bind`-Zeile. Dann ist er auch nicht bearbeitbar.
 */
export interface StreamView extends CountryRule {
  serverId: string;
  serverName: string;
  id: string;
  scope: string | null;
  scopeSlug: string | null;
  /** Der frei gewählte Name. Leer: keiner. */
  name: string;
  port: number | null;
  /** Gesetzt heißt: TLS dieser Domains wird auf Port 443 durchgereicht. */
  domains: string[];
  sendProxy: SendProxy | null;
  servers: ServerEntry[];
  balance: string | null;
  check: boolean;
  /** Von welchen festen Adressen der Port erreichbar ist. */
  allowedSources: string[];
  /** Kennungen der Konten und Benutzergruppen, deren angemeldete Adressen ihn erreichen (Captive Portal). */
  portalUsers: string[];
  portalGroups: string[];
  /** Jeder erreicht den Port: weder feste noch angemeldete Adressen sind verlangt. */
  openToAll: boolean;
  editable: boolean;
  removable: boolean;
  extras: string[];
  health: ServiceHealth;
  /** Wie beim Ziel: die Reserve ist eingesprungen. */
  onReserve: boolean;
}

export function streamView(
  server: Server,
  stream: HaproxyStream,
  states: readonly BackendServerState[]
): StreamView {
  return {
    serverId: server.$id,
    serverName: server.name,
    id: stream.id,
    scope: stream.scope,
    scopeSlug: stream.scope ? scopeSlug(stream.scope) : null,
    name: stream.name,
    port: stream.port,
    domains: stream.domains,
    sendProxy: stream.sendProxy,
    servers: stream.servers.map(serverEntry),
    balance: stream.balance,
    check: stream.check,
    allowedSources: stream.allowedSources,
    portalUsers: stream.portal?.users ?? [],
    portalGroups: stream.portal?.groups ?? [],
    openToAll: isOpenToAll(stream),
    blockedCountries: stream.blockedCountries,
    allowedCountries: stream.allowedCountries,
    editable: stream.editable,
    removable: stream.removable,
    extras: stream.extras,
    // Ein `listen`-Abschnitt taucht in `show stat` unter seinem Namen auf wie jedes Backend, hat aber keine Pfad-Regeln.
    health: serviceHealth({ id: stream.id, routes: [] }, states),
    onReserve: onReserve(stream, states),
  };
}

/** Die TCP-Weiterleitungen einer Maschine aus einer bereits gelesenen Probe. */
export function streamsOf(server: Server, probe: ProxyProbe): StreamView[] {
  return probe.streams.map((stream) => streamView(server, stream, probe.serverStates));
}

/**
 * Was eine Maschine über sich sagt, ohne ihre Dienste.
 *
 * Der Aufruf, mit dem eine Pipeline anfängt: sie braucht `serverId`, die
 * Gruppen (`scope` ist ein Pflichtfeld beim Anlegen), und die Auskunft, ob
 * überhaupt ein Zertifikat ausgestellt werden kann. Ein `acmeReady: false`
 * hinterher ist ein Lauf, der auf halbem Weg stehen bleibt.
 */
export interface ProxyView {
  id: string;
  name: string;
  host: string;
  version: string | null;
  acmeReady: boolean;
  dnsHooks: string[];
  scopes: HaproxyScopeInfo[];
  serviceCount: number;
  /** Wie viele TCP-Weiterleitungen dort stehen. Getrennt gezählt: sie beantworten
   *  eine andere Frage („welche Ports sind offen") und brauchen kein Zertifikat. */
  streamCount: number;
  /** Gesetzt, solange HAProxy zur Probe auf anderen Ports lauscht: dann kommen Besucher noch nicht hier an. */
  trialPorts: TrialPort[];
  error: string | null;
}

export async function proxyView(server: Server): Promise<ProxyView> {
  const base = { id: server.$id, name: server.name, host: server.host };
  try {
    const probe = await probeProxy(server);
    if (!probe.configReadable) {
      return {
        ...base,
        version: probe.version,
        acmeReady: probe.acmeReady,
        dnsHooks: probe.dnsHooks,
        scopes: [],
        serviceCount: 0,
        streamCount: 0,
        trialPorts: [],
        // Deutscher Schlüssel: die Route übersetzt ihn mit `t()`.
        error: msgid('Die HAProxy-Konfiguration ist nicht lesbar.'),
      };
    }
    return {
      ...base,
      version: probe.version,
      acmeReady: probe.acmeReady,
      dnsHooks: probe.dnsHooks,
      scopes: parseScopes(probe.raw),
      serviceCount: probe.services.length,
      streamCount: probe.streams.length,
      trialPorts: trialPorts(probe.raw),
      error: null,
    };
  } catch (err) {
    // Wie in der Oberfläche: HAProxy, das gerade nicht antwortet, ist eine
    // Auskunft in der Zeile und kein Fehler des Aufrufs.
    return {
      ...base,
      version: null,
      acmeReady: false,
      dnsHooks: [],
      scopes: [],
      serviceCount: 0,
      streamCount: 0,
      trialPorts: [],
      error: err instanceof Error ? err.message : msgid('HAProxy ist nicht erreichbar.'),
    };
  }
}
