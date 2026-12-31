/**
 * Was sich am Reverse-Proxy tun lässt, als Funktionen: der eine Weg, den die
 * Oberfläche (`/api/haproxy/**`), die interne API (`/api/internal/haproxy/**`)
 * und der MCP-Server (`lib/mcp/`) gehen.
 *
 * Hier und nicht in den Routen: eine Kopie je Aufrufer wäre die Stelle, an der
 * eine Schutzregel fehlt (Ziel der Oberfläche, Schalter für Experimentelles),
 * die man an einer der Routen später ergänzt. Eine Route prüft Sitzung oder
 * Token, liest Rumpf und Adresse und ruft hier eine Funktion.
 *
 * ── Was die Aufrufer mitgeben ──
 *
 *   - `actor`: wer schreibt. Gebaut wird er beim Aufrufer mit
 *     `haproxyActor(serviceActor(service), request)` oder aus der Sitzung, damit in
 *     jeder Datei, die schreibt, sichtbar steht, wer in Lauf und Audit genannt wird.
 *   - `t`: die Sprache der Texte, die als Text in einer Antwort stehen
 *     (`unreachable`, `reason`, `error` eines Laufs). Die Route nimmt die der
 *     Anfrage (`getT()`), der MCP-Server seine eigene (`lib/mcp/locale.ts`).
 *
 * Geworfen wird `ApiError`. `handleError` macht daraus die Antwort, der MCP-Server ein Werkzeug-Ergebnis
 * mit `isError`.
 */

import { ApiError } from '../api';
import { msg, type Translatable, type Params } from '../i18n/translate';
import { getDocument, listDocuments, Query } from '../db';
import { COLLECTIONS, type HaproxyAction, type HaproxyRun, type RunStatus, type Server } from '../types';
import { challengeFor, getSettings } from '../settings';
import {
  checkStreamPort,
  precheckCreate,
  precheckDelete,
  precheckScope,
  precheckSettings,
  precheckStreamCreate,
  precheckStreamDelete,
  precheckStreamUpdate,
  precheckUpdate,
  probeProxy,
  readCertificates,
  readGlobalSettings,
  serviceNotEditable,
  streamNotEditable,
  type ProxyProbe,
} from './provision';
import { mergeServicePatch, mergeStreamPatch } from './patch';
import { previewService, type CustomPreview } from './custom-check';
import { readCustomInput, sameCustomLines, type CustomLines } from './custom-lines';
import { parseSteps, startHaproxyRun, stepsAsLog, type HaproxyActor } from './runner';
import { geoipTable } from '../geoip/store';
import { lookupCountry } from '../geoip/format';
import { lockoutReason, proxyProtocolWarning, type Caller } from './protection-guard';
import {
  HaproxyConfigError,
  readGlobalSettingsPatch,
  settingsEditable,
  validateCreateInput,
  validateGlobalSettings,
  validateNewService,
  validateScopeName,
  type CreateServiceInput,
  type HaproxyService,
} from './config';
import { maskShield } from './experimental-features';
import { DEFAULT_SHIELD } from './shield';
import { readServiceRequest } from './password-lock';
import { listGroups } from '../auth/groups';
import { findUserByEmail } from '../auth/users';
import { readStreamInput, validateNewStream, validateStreamInput, type CreateStreamInput, type HaproxyStream } from './streams';
import { surfaceTarget } from './protected';
import { certificateUsers } from './certs';
import { localServer } from '../helpers';
import {
  proxyView,
  readDnsOrders,
  resolveProxy,
  serviceView,
  servicesOf,
  streamView,
  streamsOf,
  type ProxyView,
  type ServiceView,
  type StreamView,
} from './internal';

/** Übersetzen in der Sprache des Aufrufers. */
export type Translate = (text: Translatable, params?: Params) => string;

interface Unreachable {
  serverId: string;
  serverName: string;
  error: string;
}

/** Ein `HaproxyConfigError` aus der Vorabprüfung ist ein Konflikt, kein 500er. */
async function asConflict<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof HaproxyConfigError) throw new ApiError(err, 409);
    throw err;
  }
}

/** Die Runde an HAProxy, oder der Grund, warum es keine gab: beim Auflisten eine Auskunft und kein Fehler. */
async function probeOrReason(server: Server, t: Translate): Promise<ProxyProbe | string> {
  try {
    const probe = await probeProxy(server);
    return probe.configReadable ? probe : t('Die HAProxy-Konfiguration ist nicht lesbar.');
  } catch (err) {
    return err instanceof Error ? err.message : t('HAProxy ist nicht erreichbar.');
  }
}

const unreachable = (server: Server, error: string): Unreachable => ({ serverId: server.$id, serverName: server.name, error });

/* ── Proxy und Gruppen ── */

export async function listProxies(t: Translate): Promise<ProxyView[]> {
  const row = await proxyView(localServer());
  return [{ ...row, error: row.error === null ? null : t(row.error) }];
}

export async function listScopes(t: Translate) {
  return (await listProxies(t)).map((row) => ({
    serverId: row.id,
    serverName: row.name,
    scopes: row.scopes,
    error: row.error,
  }));
}

export interface ScopeChangeResult {
  name: string;
  runs: { runId: string; serverId: string; serverName: string }[];
}

/**
 * Gruppe anlegen oder entfernen. Vorabgeprüft wird, BEVOR der Lauf startet,
 * sonst endete ein Tippfehler als Zeile in der Historie statt als Antwort.
 * Die Gruppe mit dem Ziel der Oberfläche bleibt stehen (`protected.ts`).
 */
export async function changeScope(
  rawName: unknown,
  action: 'scope-add' | 'scope-remove',
  actor: HaproxyActor
): Promise<ScopeChangeResult> {
  const name = String(rawName ?? '').trim();
  if (action === 'scope-add') {
    // Dieselbe Funktion wie im Formular, damit nicht zwei Regelwerke entstehen.
    const invalid = validateScopeName(name);
    if (invalid) throw new ApiError(invalid);
  } else if (!name) {
    throw new ApiError(msg('Es wurde keine Gruppe angegeben.'));
  }

  const server = localServer();
  const protection = { publicUrl: (await getSettings()).publicUrl };
  await asConflict(() =>
    action === 'scope-add' ? precheckScope(server, name, 'add') : precheckScope(server, name, 'remove', protection)
  );

  const started = await startHaproxyRun({ server, action, serviceId: name, protection, actor });
  return { name, runs: [{ runId: started.$id, serverId: server.$id, serverName: server.name }] };
}

/* ── Ziele (Dienste) ── */

export interface ServiceList {
  services: ServiceView[];
  /** Eigenes Feld und keine Ausnahme: eine leere Liste hieße sonst „es gibt
   *  keine Einträge" statt „nicht lesbar", und darauf würde ein Aufrufer etwas
   *  anlegen, das es längst gibt. */
  unreachable: Unreachable[];
}

export async function listServices(
  filter: { serverId?: string | null; scope?: string | null; domain?: string | null },
  t: Translate
): Promise<ServiceList> {
  const server = await resolveProxy(filter.serverId);
  const domain = filter.domain?.trim().toLowerCase() || null;
  const scope = filter.scope?.trim().toUpperCase() || null;

  // Für `surface` am Eintrag: über welches Ziel die Adresse von Strix läuft.
  const protection = { publicUrl: (await getSettings()).publicUrl };
  const probe = await probeOrReason(server, t);
  if (typeof probe === 'string') return { services: [], unreachable: [unreachable(server, probe)] };

  const services = servicesOf(server, probe, protection).filter((service) => {
    if (scope && (service.scope ?? '').toUpperCase() !== scope) return false;
    // Exakter Vergleich und keine Teilzeichenkette: `kunde.example` bedient nicht
    // `fremdekunde.example`, obwohl der Name darin vorkommt.
    if (domain && !service.domains.some((d) => d.toLowerCase() === domain)) return false;
    return true;
  });
  return { services: services.sort((a, b) => a.id.localeCompare(b.id, 'de')), unreachable: [] };
}

async function readableProbeOf(server: Server) {
  const probe = await probeProxy(server);
  if (!probe.configReadable) {
    throw new ApiError(
      msg('Die HAProxy-Konfiguration auf "{server}" ist nicht lesbar.', { server: server.name }),
      502
    );
  }
  return probe;
}

export async function getService(id: string, serverId?: string | null): Promise<ServiceView> {
  const server = await resolveProxy(serverId);
  const probe = await readableProbeOf(server);

  const service = probe.services.find((entry) => entry.id === id);
  if (!service) {
    throw new ApiError(
      msg('Auf "{server}" gibt es kein Ziel mit der ID "{id}".', { server: server.name, id }),
      404
    );
  }

  const surface = surfaceTarget(probe.services, { publicUrl: (await getSettings()).publicUrl });
  return serviceView(server, service, probe.serverStates, surface);
}

/** Was eine schreibende Funktion zurückgibt: der Lauf, den der Aufrufer abfragt. */
export interface ServiceRunStarted {
  runId: string;
  serverId: string;
  serviceId: string;
}

/** In die Datei kommt die Kennung. Genannt werden Konten auch mit ihrer E-Mail-Adresse und Benutzergruppen mit ihrem Namen. */
export async function withUserIds(given: Record<string, unknown>): Promise<Record<string, unknown>> {
  const body = { ...given };
  const named = (fields: string[]) => fields.filter((field) => Array.isArray(body[field]) && (body[field] as unknown[]).length > 0);

  const groupFields = named(['lockGroups', 'portalGroups']);
  const groups = groupFields.length > 0 ? await listGroups() : [];
  for (const field of groupFields) {
    body[field] = (body[field] as unknown[]).map((entry) => {
      const name = String(entry).trim();
      const group = groups.find(({ $id }) => $id === name) ?? groups.find((other) => other.name.toLowerCase() === name.toLowerCase());
      if (!group) throw new ApiError(msg('Eine Benutzergruppe „{name}“ gibt es nicht.', { name }));
      return group.$id;
    });
  }
  for (const field of named(['lockUsers', 'portalUsers'])) {
    body[field] = await Promise.all(
      (body[field] as unknown[]).map(async (entry) => {
        const name = String(entry).trim();
        if (!name.includes('@')) return name;
        const user = await findUserByEmail(name);
        if (!user) throw new ApiError(msg('Für {email} gibt es kein Konto.', { email: name }));
        return user.$id;
      })
    );
  }
  return body;
}

/**
 * Ein Ziel anlegen. Der Rumpf ist der von `POST /services` (siehe
 * docs/reverse-proxy-api.md), samt `dnsHook` und `dnsDomains`.
 *
 * Was sich ohne Schreibvorgang beantworten lässt, kommt als Fehler zurück:
 * belegte Dienst-ID, fremde Domain, fehlender Zertifikatsordner, Wildcard ohne DNS-Anbieter.
 */
export async function createServiceRun(
  body: Record<string, unknown>,
  actor: HaproxyActor
): Promise<ServiceRunStarted> {
  const server = await resolveProxy(body.serverId);

  // Mit dem Passwort der Sperre, falls eins mitkam (lib/haproxy/password-lock.ts).
  const draft = readServiceRequest(guardCustomLines(await withUserIds(body), null, actor));
  const invalid = validateNewService(draft);
  if (invalid) throw new ApiError(invalid);

  // Nicht Teil der Eingabe: der Hook steht in keiner Zeile der Konfiguration.
  const dnsHook = String(body.dnsHook ?? '').trim() || null;
  // Intern oder öffentlich: davon hängt ab, ob HTTP-01 überhaupt geht (`challenge.ts`).
  const settings = await getSettings();
  const challenge = challengeFor(settings, dnsHook);

  const input = await asConflict(() => precheckCreate(server, draft, challenge, { publicUrl: settings.publicUrl }));

  const run = await startHaproxyRun({
    server,
    action: 'create',
    serviceId: input.id,
    input,
    challenge,
    dns: await readDnsOrders(body.dnsDomains, input.domains),
    actor,
  });

  return { runId: run.$id, serverId: server.$id, serviceId: input.id };
}

/**
 * Eigene Zeilen ändert nur, wer „Alles“ darf: mit ihnen lässt sich jede Datei ausliefern, die HAProxy
 * lesen kann. Wer es nicht darf, kann das Ziel trotzdem ändern. Der Rumpf verliert die Zeilen dann, statt
 * den Stand von eben zu tragen: im Lauf gelten die, die dort stehen.
 */
function guardCustomLines(body: Record<string, unknown>, current: CustomLines | null, actor: HaproxyActor): Record<string, unknown> {
  if (actor.access === 'all') return body;
  const partly = body.customBackend !== undefined || body.customFrontend !== undefined;
  const given = readCustomInput(partly ? { customBackend: current?.backend, customFrontend: current?.frontend, ...body } : body);
  if (given !== undefined && !sameCustomLines(given, current)) {
    throw new ApiError(msg('Eigene HAProxy-Zeilen ändert nur, wer „Alles“ darf.'), 403);
  }
  const { custom: _custom, customBackend: _backend, customFrontend: _frontend, ...rest } = body;
  return rest;
}

/** Wer eine Sperre beschreibt, ohne eine Domain zu nennen, meint nicht „keine Sperre“. */
const LOCK_WITHOUT_DOMAINS = () =>
  new ApiError(msg('Nennen Sie in lockedDomains, welche Domains gesperrt werden. Bisher ist dieses Ziel offen.'));

/** Von wo und aus welchem Land jemand gerade zugreift: niemand soll sich mit einer Sperre selbst treffen. */
async function callerOf({ ip }: HaproxyActor): Promise<Caller | undefined> {
  return ip ? { ip, country: lookupCountry(await geoipTable(), ip) } : undefined;
}

/** Der Aufruf kommt aus einem Formular der Oberfläche. */
export interface FromForm {
  /** Von wo der Mensch davor zugreift: er soll sich nicht selbst aussperren (`refuseSurfaceLockout`). */
  clientIp: string | null;
}

/**
 * Ein Ziel ändern. Der Rumpf ist ein Teil-Patch: was darin fehlt, bleibt
 * (`patch.ts`). Ausgerechnet wird er zweimal, hier für die Antwort und im Lauf
 * unter dem Lock: dazwischen kann sich das Ziel geändert haben.
 *
 * Ein Formular (`form`) zeigt alles und schickt den ganzen Eintrag. Dort heißt
 * ein fehlendes Feld, dass es leer ist.
 */
export async function updateServiceRun(
  id: string,
  body: Record<string, unknown>,
  actor: HaproxyActor,
  form?: FromForm
): Promise<ServiceRunStarted> {
  const server = await resolveProxy(body.serverId);

  const named = await withUserIds(body);
  const known = form && actor.access === 'all' ? null : ((await readableProbeOf(server)).services.find((service) => service.id === id) ?? null);
  const patch = guardCustomLines(named, known?.custom ?? null, actor);
  const whole = (): CreateServiceInput => {
    const sent = readServiceRequest(patch);
    // Ohne `id` behält der Eintrag seine: aus der Domain ergibt sie sich nur beim Anlegen.
    const next = sent.id === '' ? { ...sent, id } : sent;
    const invalid = validateCreateInput(next);
    if (invalid) throw new ApiError(invalid);
    return next;
  };
  const resolve = (current: HaproxyService): CreateServiceInput => {
    const merged = mergeServicePatch(current, patch);
    const locks = merged.lockPassword || [merged.allowedIps, merged.lockUsers, merged.lockGroups, merged.portalUsers, merged.portalGroups, merged.openPaths, merged.bypassIps, merged.deniedPaths].some((list) => Array.isArray(list) && list.length > 0);
    if (locks && patch.lockedDomains === undefined && current.lockedDomains.length === 0) throw LOCK_WITHOUT_DOMAINS();
    const next = readServiceRequest(merged);
    const invalid = validateCreateInput(next);
    if (invalid) throw new ApiError(invalid);
    return next;
  };
  const patched = (): CreateServiceInput => {
    if (!known) {
      throw new ApiError(msg('Auf "{server}" gibt es kein Ziel mit der ID "{id}".', { server: server.name, id }), 404);
    }
    if (!known.editable) throw new ApiError(serviceNotEditable(id, known.extras), 409);
    return resolve(known);
  };
  const input = form ? whole() : patched();

  const dnsHook = String(body.dnsHook ?? '').trim() || null;
  const settings = await getSettings();
  const challenge = challengeFor(settings, dnsHook);
  // Das Ziel, über das die Oberfläche läuft, behält deren Domain (`protected.ts`).
  const protection = {
    publicUrl: settings.publicUrl,
    ...(form ? { clientIp: form.clientIp } : {}),
    ...(input.blockedCountries || input.allowedCountries ? { caller: await callerOf(actor) } : {}),
  };

  await asConflict(() => precheckUpdate(server, id, input, challenge, protection));

  const run = await startHaproxyRun({
    server,
    action: 'update',
    serviceId: id,
    input,
    ...(form ? {} : { resolve }),
    challenge,
    protection,
    dns: {
      ...(await readDnsOrders(body.dnsDomains, input.domains)),
      // Was aus der Domainliste herausfällt, verliert auch seinen DNS-Eintrag, wenn er unserer ist.
      release: true,
    },
    actor,
  });

  return { runId: run.$id, serverId: server.$id, serviceId: input.id };
}

/**
 * Was aus einem Ziel mit eigenen Zeilen würde, ohne etwas zu ändern: Beanstandungen von HAProxy je Zeile,
 * worauf zu achten ist, und der Unterschied an der Datei. `id` ist `null` beim Anlegen, `form` wie bei
 * `updateServiceRun`.
 */
export async function previewServiceRun(id: string | null, body: Record<string, unknown>, form: boolean): Promise<CustomPreview> {
  const patch = await withUserIds(body);
  const current = id === null ? null : ((await readableProbeOf(localServer())).services.find((service) => service.id === id) ?? null);
  if (id !== null && !current) throw new ApiError(msg('Das Ziel gibt es nicht mehr.'), 404);
  const draft = readServiceRequest(current && !form ? mergeServicePatch(current, patch) : patch);
  const input = id !== null && draft.id === '' ? { ...draft, id } : draft;
  // Beim Anlegen gibt es keine Zeilen zu erben, beim Ändern stehen sie schon da.
  return previewService(id, input.custom === undefined && current?.custom ? { ...input, custom: current.custom } : input);
}

/**
 * Ein Ziel entfernen. `removeDns` fehlt heißt: die DNS-Einträge bleiben
 * stehen. Entfernt wird ohnehin nur, was Strix selbst gesetzt hat. Das Ziel der
 * Oberfläche lässt sich nicht entfernen (409).
 */
export async function deleteServiceRun(
  id: string,
  options: { serverId?: string | null; removeDns?: boolean },
  actor: HaproxyActor
): Promise<ServiceRunStarted> {
  const server = await resolveProxy(options.serverId);
  const protection = { publicUrl: (await getSettings()).publicUrl };

  // Liest den Dienst, wie er JETZT dasteht: Domains und Ziele gehen
  // denormalisiert in die Historie, danach gibt es sie nirgends mehr.
  const current = await asConflict(() => precheckDelete(server, id, protection));

  const run = await startHaproxyRun({
    server,
    action: 'delete',
    serviceId: id,
    service: current,
    protection,
    dns: { release: options.removeDns === true },
    actor,
  });

  return { runId: run.$id, serverId: server.$id, serviceId: id };
}

/* ── TCP-Weiterleitungen ── */

export interface StreamList {
  streams: StreamView[];
  unreachable: Unreachable[];
}

export async function listStreams(
  filter: { serverId?: string | null; scope?: string | null },
  t: Translate
): Promise<StreamList> {
  const server = await resolveProxy(filter.serverId);
  const scope = filter.scope?.trim().toUpperCase() || null;
  const probe = await probeOrReason(server, t);
  if (typeof probe === 'string') return { streams: [], unreachable: [unreachable(server, probe)] };

  const streams = streamsOf(server, probe).filter((stream) => !scope || (stream.scope ?? '').toUpperCase() === scope);
  return { streams: streams.sort((a, b) => a.id.localeCompare(b.id, 'de')), unreachable: [] };
}

/**
 * Ist ein Port frei? `haproxy -c` bindet keine Sockets: ein belegter Port kommt
 * durch die Prüfung und scheitert erst beim Reload. `free: true` mit gesetztem
 * `reason` heißt „ließ sich nicht feststellen" und ist keine Zusage.
 */
export async function checkPort(
  rawPort: unknown,
  options: { serverId?: string | null; exclude?: string | null },
  t: Translate
) {
  const port = Number(String(rawPort ?? '').trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ApiError(msg('port muss eine ganze Zahl zwischen {min} und {max} sein.', { min: 1, max: 65535 }));
  }
  const server = await resolveProxy(options.serverId);
  const exclude = options.exclude?.trim() || undefined;
  return {
    serverId: server.$id,
    serverName: server.name,
    port,
    ...(await checkStreamPort(server, port, exclude, t)),
  };
}

export async function getStream(id: string, serverId?: string | null): Promise<StreamView> {
  const server = await resolveProxy(serverId);
  const probe = await readableProbeOf(server);

  const stream = probe.streams.find((entry) => entry.id === id);
  if (!stream) {
    throw new ApiError(
      msg('Auf "{server}" gibt es keine TCP-Weiterleitung mit der Kennung "{id}".', { server: server.name, id }),
      404
    );
  }
  return streamView(server, stream, probe.serverStates);
}

export interface StreamRunStarted {
  runId: string;
  serverId: string;
  streamId: string;
}

/** Ohne `allowedSources` ist der Port von überall erreichbar. */
export async function createStreamRun(
  body: Record<string, unknown>,
  actor: HaproxyActor
): Promise<StreamRunStarted> {
  const server = await resolveProxy(body.serverId);

  const draft = readStreamInput(await withUserIds(body));
  const invalid = validateNewStream(draft);
  if (invalid) throw new ApiError(invalid);

  const protection = { publicUrl: (await getSettings()).publicUrl };
  const input = await asConflict(() => precheckStreamCreate(server, draft, protection));

  const run = await startHaproxyRun({
    server,
    action: 'stream-create',
    serviceId: input.id,
    streamInput: input,
    // Nur eine durchgereichte Domain hat einen Namen im DNS.
    ...(input.domains?.length ? { dns: await readDnsOrders(body.dnsDomains, input.domains) } : {}),
    actor,
  });
  return { runId: run.$id, serverId: server.$id, streamId: input.id };
}

/** Ein Teil-Patch wie bei den Zielen, aus einem Formular (`form`) der ganze Eintrag. */
export async function updateStreamRun(
  id: string,
  body: Record<string, unknown>,
  actor: HaproxyActor,
  form = false
): Promise<StreamRunStarted> {
  const server = await resolveProxy(body.serverId);
  const patch = await withUserIds(body);

  const whole = (): CreateStreamInput => {
    const sent = readStreamInput(patch);
    // Auch wenn der Port sich ändert: abgeleitet wird die Kennung nur beim Anlegen.
    const next = sent.id === '' ? { ...sent, id } : sent;
    const invalid = validateStreamInput(next);
    if (invalid) throw new ApiError(invalid);
    return next;
  };

  const resolve = (current: HaproxyStream): CreateStreamInput => {
    const next = readStreamInput(mergeStreamPatch(current, patch));
    const invalid = validateStreamInput(next);
    if (invalid) throw new ApiError(invalid);
    return next;
  };
  const patched = async (): Promise<CreateStreamInput> => {
    const known = (await readableProbeOf(server)).streams.find((stream) => stream.id === id);
    if (!known) {
      throw new ApiError(
        msg('Auf "{server}" gibt es keine TCP-Weiterleitung mit der Kennung "{id}".', { server: server.name, id }),
        404
      );
    }
    if (!known.editable) throw new ApiError(streamNotEditable(known), 409);
    return resolve(known);
  };
  const input = form ? whole() : await patched();

  const protection = { publicUrl: (await getSettings()).publicUrl };
  await asConflict(() => precheckStreamUpdate(server, id, input, protection));

  const run = await startHaproxyRun({
    server,
    action: 'stream-update',
    serviceId: id,
    streamInput: input,
    ...(form ? {} : { resolveStream: resolve }),
    actor,
  });
  return { runId: run.$id, serverId: server.$id, streamId: input.id };
}

export async function deleteStreamRun(
  id: string,
  options: { serverId?: string | null },
  actor: HaproxyActor
): Promise<StreamRunStarted> {
  const server = await resolveProxy(options.serverId);
  // Port und Ziele gehen denormalisiert in die Historie.
  const stream = await asConflict(() => precheckStreamDelete(server, id));

  const run = await startHaproxyRun({
    server,
    action: 'stream-delete',
    serviceId: id,
    stream,
    actor,
  });
  return { runId: run.$id, serverId: server.$id, streamId: id };
}

/* ── Läufe ── */

export const RUN_STATUSES: RunStatus[] = ['running', 'success', 'warning', 'error', 'cancelled'];

/** Die Allow-Liste des `?action=`-Filters. Was hier fehlt, wird still ignoriert
 *  und liefert ungefiltert alles: jede neue Art von Vorgang gehört hinein. */
export const RUN_ACTIONS: HaproxyAction[] = [
  'create',
  'update',
  'delete',
  'settings',
  'scope-add',
  'scope-remove',
  'stream-create',
  'stream-update',
  'stream-delete',
  'certificate',
  'import',
  'version-restore',
  'takeover',
  'trial-end',
];

export interface RunFilter {
  serverId?: string | null;
  serviceId?: string | null;
  status?: string | null;
  action?: string | null;
  mine?: boolean;
  limit?: number | string | null;
  offset?: number | string | null;
}

/**
 * Die Historie als Zeilen, die jüngste zuerst, je Seite höchstens `max`. `mine` grenzt auf die
 * Vorgänge über ein Token ein (API und MCP), gefiltert über `triggeredByTokenId` und nicht über
 * den Namen: ein Mensch und ein Token stehen beide mit ihrem Namen in `triggeredBy`.
 */
export function findRuns(filter: RunFilter, page: { size: number; max: number }): Promise<HaproxyRun[]> {
  const { serverId, serviceId, status, action } = filter;
  return listDocuments<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, [
    ...(serverId ? [Query.equal('serverId', serverId)] : []),
    // Auch die Kennung einer TCP-Weiterleitung steht in dieser Spalte.
    ...(serviceId ? [Query.equal('serviceId', serviceId)] : []),
    ...(filter.mine ? [Query.isNotNull('triggeredByTokenId')] : []),
    ...(status && RUN_STATUSES.includes(status as RunStatus) ? [Query.equal('status', status)] : []),
    ...(action && RUN_ACTIONS.includes(action as HaproxyAction) ? [Query.equal('action', action)] : []),
    Query.orderDesc('startedAt'),
    Query.limit(Math.min(Math.max(Number(filter.limit ?? page.size) || page.size, 1), page.max)),
    Query.offset(Math.max(Number(filter.offset ?? 0) || 0, 0)),
  ]);
}

/** Die Historie, wie API und MCP sie zeigen. */
export async function listRuns(filter: RunFilter) {
  const runs = await findRuns(filter, { size: 25, max: 100 });
  return runs.map((run) => ({
    id: run.$id,
    serverId: run.serverId,
    serverName: run.serverName,
    action: run.action,
    serviceId: run.serviceId,
    renamedTo: run.renamedTo,
    // Bei einer TCP-Weiterleitung steht hier der Port statt der Domains.
    domains: run.domains,
    targets: run.targets,
    status: run.status,
    phase: run.phase,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    duration: run.duration,
    error: run.error,
    steps: parseSteps(run.steps),
    triggeredBy: run.triggeredBy,
  }));
}

export type RunView = Awaited<ReturnType<typeof getRun>>;

/**
 * Der Stand eines Vorgangs. **`status: 'error'` heißt nicht, dass nichts
 * passiert ist**: was durchkam, sagen die Schritte.
 */
export async function getRun(id: string, t: Translate) {
  let run: HaproxyRun;
  try {
    run = await getDocument<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, id);
  } catch {
    throw new ApiError(msg('Reverse-Proxy-Vorgang nicht gefunden.'), 404);
  }

  const steps = parseSteps(run.steps);
  return {
    id: run.$id,
    serverId: run.serverId,
    serverName: run.serverName,
    action: run.action,
    serviceId: run.serviceId,
    renamedTo: run.renamedTo,
    status: run.status,
    phase: run.phase,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    duration: run.duration,
    error: run.error === null ? null : t(run.error),
    steps,
    log: stepsAsLog(steps, t),
  };
}

/* ── Einstellungen ── */

export async function getProxySettings(serverId?: string | null) {
  const server = await resolveProxy(serverId);
  const { settings, dnsHooks } = await readGlobalSettings(server);
  return {
    serverId: server.$id,
    serverName: server.name,
    httpsLines: settings.httpsLines,
    formerExempt: settings.formerExempt,
    protection: settings.protection,
    shield: settings.shield,
    proxyProtocolFrom: settings.proxyProtocolFrom,
    editable: settingsEditable(settings),
    dnsHooks,
  };
}

/**
 * Der einzige Teil-Patch: was nicht im Rumpf steht, bleibt stehen
 * (`readGlobalSettingsPatch`).
 */
export async function patchProxySettings(
  body: Record<string, unknown>,
  actor: HaproxyActor,
  /** `internal`: der Aufruf kommt vom Schalter für Experimentelles selbst. */
  options: { internal?: boolean } = {}
) {
  const server = await resolveProxy(body.serverId);
  // Der Ist-Stand ist die Grundlage des Patches. Der Lauf liest ihn im Lock
  // noch einmal samt Prüfsummenvergleich.
  const { settings } = await readGlobalSettings(server);
  const input = readGlobalSettingsPatch(body, settings);
  if ('error' in input) throw new ApiError(input.error);

  const invalid = validateGlobalSettings(input);
  if (invalid) throw new ApiError(invalid);

  if (input.shield && !options.internal) {
    const { experimental } = await getSettings();
    if (JSON.stringify(maskShield(input.shield, experimental, DEFAULT_SHIELD)) !== JSON.stringify(input.shield)) {
      throw new ApiError(msg('Diese Schutzregel ist ausgeschaltet. Einschalten: Allgemein, „Experimentelle Funktionen“.'), 409);
    }
  }

  // Wie in der Oberfläche: wer sich mit der Sperre selbst träfe, käme danach
  // auch über die API nicht mehr herein, um sie zurückzunehmen.
  const caller = input.protection && (await callerOf(actor));
  const lockout = input.protection && caller ? lockoutReason(input.protection, caller) : null;
  if (lockout) throw new ApiError(lockout, 409);

  if (input.proxyProtocolFrom && body.confirmProxyProtocol !== true) {
    const warning = proxyProtocolWarning(settings.proxyProtocolFrom ?? [], input.proxyProtocolFrom, actor.ip ?? null);
    if (warning) throw new ApiError(warning, 409);
  }

  await asConflict(() => precheckSettings(server, input));

  const run = await startHaproxyRun({
    server,
    action: 'settings',
    serviceId: 'globale-einstellungen',
    // Der Lauf rechnet den Patch unter der Sperre noch einmal aus (`patch`).
    settings: { ...input, patch: body },
    actor,
  });
  return {
    runId: run.$id,
    serverId: server.$id,
    protection: input.protection ?? settings.protection,
  };
}

/* ── Zertifikate ── */

/** Was Strix führt, samt der Dienste, die es benutzen. Nur lesend. */
export async function listCertificates(serverId: string | null | undefined, t: Translate) {
  const server = await resolveProxy(serverId);
  const base = { serverId: server.$id, serverName: server.name };
  try {
    const probe = await probeProxy(server);
    // Ohne den Zertifikatsordner gibt es keine Liste, und die leere hieße sonst „keine
    // Zertifikate" statt „nicht gefragt".
    const certificates = probe.acmeReady ? readCertificates() : [];
    return [
      {
        ...base,
        acmeReady: probe.acmeReady,
        dnsHooks: probe.dnsHooks,
        certificates: certificates.map((cert) => ({
          ...cert,
          // Leer heißt: von Hand ausgestellt oder von einem gelöschten Dienst übrig.
          usedBy: certificateUsers(cert, probe.services).map((service) => service.id),
        })),
        error: null,
      },
    ];
  } catch (err) {
    return [
      {
        ...base,
        acmeReady: false,
        dnsHooks: [],
        certificates: [],
        error: err instanceof Error ? err.message : t('HAProxy ist nicht erreichbar.'),
      },
    ];
  }
}
