import { onlyOnce } from '@/lib/answers';
import { requireSession, requireCsrf } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getT } from '@/lib/i18n/server';
import { getClientIP } from '@/lib/audit';
import { baseConfigOptions, probeProxy, readPemCoverage, readBackendCas } from '@/lib/haproxy/provision';
import { createServiceRun } from '@/lib/haproxy/api-actions';
import { diffBaseConfig } from '@/lib/haproxy/base-config-diff';
import { getSettings, challengeFor } from '@/lib/settings';
import {
  withoutLockSecret,
  parseGlobalHeaders,
  parseDefaultsTunnel,
  parseGlobalSettings,
  onReserve,
  parseScopes,
  serviceHealth,
  type HaproxyService,
  type HaproxyScopeInfo,
  type HeaderDirection,
  type ServiceHealth,
} from '@/lib/haproxy/config';
import type { HaproxyStream } from '@/lib/haproxy/streams';
import { fromTrialPorts, trialPorts, type TrialPort } from '@/lib/haproxy/trial-ports';
import { maskSecrets, withoutSecrets } from '@/lib/haproxy/config-secrets';
import { surfaceTarget, type SurfaceTarget } from '@/lib/haproxy/protected';
import { localServer } from '@/lib/helpers';
import type { CertificateSource, Exposure } from '@/lib/types';

/**
 * Die Reverse-Proxy-Ziele.
 *
 * Es gibt keine Collection dahinter, und das ist die Entscheidung, an der alles
 * hängt: die Wahrheit ist `/etc/haproxy/haproxy.cfg`. Eine Spiegelung in der
 * Datenbank wäre eine zweite Quelle, die genau dann falsch ist, wenn jemand die
 * Datei von Hand angefasst hat — also in dem Moment, in dem man sie am
 * dringendsten braucht. Der Preis ist eine Runde Kommandos je Aufruf.
 *
 * Die Antwort ist eine Liste mit genau einem Eintrag: Seiten, Historie und
 * Metriken führen den Server unter seiner `serverId` (`LOCAL_SERVER_ID`).
 */

interface ProxyRow {
  $id: string;
  name: string;
  host: string;
  version: string | null;
  acmeReady: boolean;
  /** Die eingerichteten DNS-Anbieter. Das Formular braucht sie, sobald eine
   *  Wildcard im Spiel ist: HTTP-01 stellt sie nicht aus, und welcher Hook die
   *  Zone bedient, steht nur in Strix. Leer heißt: keine Wildcard möglich,
   *  und der Dialog sagt das, statt es beim Speichern zu melden. */
  dnsHooks: string[];
  /** Die Domains mit einem CNAME-Weg. Damit rechnet das Formular `planChallenge` wie die Route. */
  delegated: string[];
  /** Intern oder öffentlich. Bei `internal` geht jedes Zertifikat über DNS-01,
   *  und das Formular zeigt die Auswahl des Hooks auch ohne Wildcard. */
  exposure: Exposure;
  /** `upload`: Strix beantragt nie selbst, ein Ziel braucht ein vorhandenes Zertifikat. */
  certificateSource: CertificateSource;
  /** Ein eigener ACME-Server erreicht Strix über Port 80: HTTP-01 auch intern. */
  httpChallenge: boolean;
  /** Die Domains jeder gültigen PEM-Datei. Deckt eine davon ein Ziel ab, wird nichts beantragt. */
  presentCertificates: string[][];
  /** Die Namen der hinterlegten Zertifizierungsstellen, für die Auswahl im Dialog (`backendTls: 'ca:<name>'`). */
  backendCas: string[];
  services: HaproxyService[];
  /**
   * Das Ziel, über das die Adresse von Strix läuft, und seine Gruppe. Beide
   * lassen sich nicht entfernen (`lib/haproxy/protected.ts`), und die Seite
   * zeigt das, statt einen Knopf anzubieten, der dann scheitert. `null`: es
   * gibt keins, oder die Adresse ist nicht eingerichtet.
   */
  surface: SurfaceTarget | null;
  /** Die Gruppen: die Marker-Paare der Konfiguration. */
  scopes: HaproxyScopeInfo[];
  /** Von wo aus gerade zugegriffen wird, als Vorschlag für die erlaubten Adressen. `null`: unbekannt. */
  clientIp: string | null;
  /** Die Header, die das Frontend schon für alle Ziele setzt. Das Formular
   *  sagt damit, ob ein Header am Ziel den globalen ersetzt (Anfrage) oder
   *  von ihm überschrieben wird (Antwort), siehe `parseGlobalHeaders`. */
  globalHeaders: Record<HeaderDirection, string[]>;
  /** Wen die Bot-Prüfung trifft: alle, nur Ziele mit eigenem Schalter, oder niemanden (Experimentelles ist aus). */
  botCheck: 'all' | 'targets' | 'off';
  /** `timeout tunnel` aus dem `defaults`-Block, siehe `parseDefaultsTunnel`. */
  defaultsTunnel: string | null;
  /**
   * Die TCP-Weiterleitungen derselben Datei.
   *
   * Hier und nicht in einer eigenen GET-Route: es ist dieselbe `haproxy.cfg`
   * und dieselbe Runde Kommandos. Eine zweite Route hieße, die Seite müsste
   * zweimal fragen, um eine Liste zu zeigen — und ihre beiden Hälften wären ab
   * dann verschieden alt. Geschrieben wird getrennt (`/api/haproxy/streams`),
   * weil sich dort die Vorgänge unterscheiden.
   */
  streams: HaproxyStream[];
  /** Was HAProxy über die Ziele weiß, je Dienst-ID. Fehlt ein Eintrag, ist
   *  nichts bekannt: keine Antwort am Stats-Socket oder kein Healthcheck.
   *  Die TCP-Weiterleitungen stehen mit drin: ein `listen`-Abschnitt taucht in
   *  `show stat` unter seinem Namen auf wie jedes Backend. */
  health: Record<string, ServiceHealth>;
  /** Die Einträge, bei denen gerade die Reserve einspringt. */
  onReserve: string[];
  /** Wie viele Zeilen der Grundkonfiguration in der Datei fehlen
   *  (`base-config-diff.ts`). Die Karte von HAProxy verweist dann auf
   *  Zertifikate, Ausstellung. Aus demselben Text gerechnet, ohne Runde. */
  baseConfigMissing: number;
  /** Gesetzt, solange HAProxy zur Probe auf anderen Ports lauscht (`trial-ports.ts`). */
  trialPorts: TrialPort[];
  error: string | null;
}

type Reading = Omit<ProxyRow, '$id' | 'name' | 'host' | 'exposure' | 'certificateSource' | 'httpChallenge' | 'clientIp'>;

/** Nicht gelesen heißt: nichts bekannt. */
const UNREAD: Omit<Reading, 'error'> = {
  version: null,
  acmeReady: false,
  dnsHooks: [],
  delegated: [],
  presentCertificates: [],
  backendCas: [],
  services: [],
  surface: null,
  streams: [],
  scopes: [],
  globalHeaders: { request: [], response: [] },
  botCheck: 'off',
  defaultsTunnel: null,
  health: {},
  onReserve: [],
  baseConfigMissing: 0,
  trialPorts: [],
};

export async function GET(request: Request) {
  try {
    const { access } = await requireSession(request);
    const { t } = await getT();

    const server = localServer();
    const settings = await getSettings();
    const seen = getClientIP(request);

    // Ein Fehler steht in der Zeile und wirft nicht: HAProxy, das gerade nicht
    // antwortet, ist eine Auskunft.
    const read = async (): Promise<Reading> => {
      const [probe, presentCertificates, authorities] = await Promise.all([
        probeProxy(server),
        readPemCoverage(server),
        readBackendCas(server),
      ]);
      const { version, acmeReady, dnsHooks, delegated, raw } = probe;
      if (!probe.configReadable) {
        return { ...UNREAD, version, acmeReady, dnsHooks, delegated, error: t('Die HAProxy-Konfiguration ist nicht lesbar.') };
      }
      return {
        version,
        acmeReady,
        dnsHooks,
        delegated,
        presentCertificates,
        backendCas: (authorities ?? []).map((ca) => ca.name),
        // Ohne Hash und Cookie-Wert der Passwortsperre: der Cookie-Wert
        // ist der Durchlass selbst und gehört nicht in den Browser.
        services: probe.services.map(access === 'read' ? withoutSecrets : withoutLockSecret),
        surface: surfaceTarget(probe.services, { publicUrl: settings.publicUrl }),
        streams: access === 'read' ? probe.streams.map((stream) => ({ ...stream, extras: stream.extras.map(maskSecrets) })) : probe.streams,
        scopes: parseScopes(raw),
        globalHeaders: parseGlobalHeaders(raw),
        botCheck: !settings.experimental ? 'off' : parseGlobalSettings(raw).shield?.bot === 'always' ? 'all' : 'targets',
        defaultsTunnel: parseDefaultsTunnel(raw),
        health: Object.fromEntries([
          ...probe.services.map((service) => [service.id, serviceHealth(service, probe.serverStates)]),
          // Dieselbe Rechnung: ein `listen`-Abschnitt hat keine Pfad-Regeln,
          // sonst ist er für `show stat` ein Proxy wie jeder andere.
          ...probe.streams.map((stream) => [stream.id, serviceHealth({ id: stream.id, routes: [] }, probe.serverStates)]),
        ]),
        onReserve: [...probe.services, ...probe.streams].filter((entry) => onReserve(entry, probe.serverStates)).map((entry) => entry.id),
        baseConfigMissing: diffBaseConfig(fromTrialPorts(raw), baseConfigOptions(raw)).drifts.filter(
          (drift) => drift.kind === 'missing'
        ).length,
        trialPorts: trialPorts(raw),
        error: null,
      };
    };

    const row: ProxyRow = {
      clientIp: seen === 'unknown' ? null : seen,
      $id: server.$id,
      name: server.name,
      host: server.host,
      exposure: settings.exposure,
      certificateSource: settings.certificateSource,
      httpChallenge: challengeFor(settings, null).httpReachable,
      ...(await read().catch((err: unknown) => ({
        ...UNREAD,
        error: err instanceof Error ? err.message : t('HAProxy ist nicht erreichbar.'),
      }))),
    };
    return ok([row]);
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Ein Ziel anlegen.
 *
 * Die Antwort trägt die ID des Laufs und die Dienst-ID. Alles, was Zeit kostet
 * — Zertifikat, Prüfung, Reload — läuft abgekoppelt weiter
 * (lib/haproxy/runner.ts), sichtbar in der Pille unten rechts.
 *
 * Die Dienst-ID schickt das Formular nicht mit: sie ergibt sich aus der
 * Hauptdomain und wird in der Vorabprüfung vergeben, wo die Datei vorliegt
 * (`precheckCreate`).
 *
 * Was sich ohne Schreibvorgang beantworten lässt, bleibt trotzdem synchron: ein
 * belegter Name oder eine fremde Domain gehört ins Formular zurück und nicht in
 * die Historie.
 */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const actor = { userId: session.userId, email: session.email, ip: getClientIP(request), access: session.access };
    const { runId, serviceId } = await createServiceRun(await jsonBody(request), actor);
    return ok({ runId, serviceId });
  } catch (err) {
    return handleError(err);
  }
});
