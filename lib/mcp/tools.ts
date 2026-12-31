/**
 * Die Werkzeuge des MCP-Servers: Name, Beschreibung, Schema, Hinweise und die
 * Funktion, die sie aufrufen.
 *
 * ── Was hier steht und was nicht ──
 *
 * Kein Werkzeug hat eigene Logik. Jedes ruft eine Funktion, die auch eine
 * Route unter `/api/internal` ruft: `lib/haproxy/api-actions.ts` für den
 * Reverse-Proxy, dazu die `*-actions.ts` und `actions.ts` der übrigen Bereiche
 * (Updates, Sicherung, Einstellungen, Zertifikate, Grundkonfiguration,
 * Fehlerseiten, GeoIP) und die Lesefunktionen der Seiten (`systemOverview`,
 * `readStatsOverview`, `checkZones`, `readHaproxyLog`, `readAuditLog`). Damit gelten dieselben
 * Prüfungen, dieselbe Vorabprüfung, derselbe Schutz des Ziels der Oberfläche
 * und dasselbe Protokoll, ohne dass sie hier ein zweites Mal stehen. Die
 * Tabelle, welche Route zu welchem Werkzeug gehört, steht in docs/mcp.md.
 *
 * Die Schemas prüfen nur die Form (Typen, Aufzählungen). Was eine gültige
 * Domain oder ein freier Port ist, entscheidet die Bibliothek, mit derselben
 * Meldung wie bei der API.
 *
 * ── Warum Englisch ──
 *
 * Beschreibungen und Schemas liest ein Sprachmodell, nicht ein Mensch in der
 * Oberfläche. Sie sind deshalb englisch und stehen nicht im Wörterbuch
 * (docs/i18n.md, „Was nicht übersetzt wird": Felder und Werte der API). Die
 * Meldungen, die ein Werkzeug zurückgibt, kommen dagegen aus der Bibliothek
 * und sind übersetzt (`lib/mcp/locale.ts`).
 *
 * ── Rechte ──
 *
 * Ein Client sieht nur die Werkzeuge, die sein Key benutzen darf
 * (`lib/access.ts`): `area` sagt, wozu eines gehört, `readOnlyHint`, ob
 * es schreibt. Ohne `area` braucht es das Recht „Alles“ (oder „Nur lesen“, wenn
 * es nur liest).
 * Schreibende Werkzeuge reichen `ctx.actor` in den Lauf, damit Historie und
 * Audit den Namen des Tokens tragen.
 */

import { z } from 'zod';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { Locale } from '../i18n';
import type { HaproxyActor } from '../haproxy/runner';
import { HAPROXY_BALANCE, isBackendTls } from '../haproxy/config';
import { CUSTOM_LINES_MAX } from '../haproxy/custom-lines';
import { LOCK_PATHS_MAX } from '../haproxy/lock-exceptions';
import { STREAM_BALANCE, STREAM_NAME_MAX } from '../haproxy/streams';
import { createPortal, portalNames, portalOverview, removeGrants, removePortal, updatePortal } from '../portal/actions';
import { PORTAL_MINUTES } from '../portal/rules';
import {
  RUN_ACTIONS,
  RUN_STATUSES,
  changeScope,
  checkPort,
  createServiceRun,
  createStreamRun,
  deleteServiceRun,
  deleteStreamRun,
  getProxySettings,
  getRun,
  getService,
  getStream,
  listCertificates,
  listProxies,
  previewServiceRun,
  listRuns,
  listServices,
  listStreams,
  patchProxySettings,
  updateServiceRun,
  updateStreamRun,
  type RunView,
  type Translate,
} from '../haproxy/api-actions';
import { systemOverview } from '../system/overview';
import { readStatsOverview } from '../haproxy/stats-overview';
import { createDelegation, listDelegations, removeDelegation, viewDelegationById } from '../dns/delegation-actions';
import { PUBLIC_ACME_DNS } from '../dns/delegation-rules';
import { DNS_PROVIDER_INFOS } from '../dns/provider-info';
import { checkZones } from '../dns/zone-check';
import { UPDATE_COMPONENTS, checkUpdatesNow, getUpdateRun, startComponentUpdate, updatesOverview } from '../updates/actions';
import { backupOverview, changeBackupSettings, getBackupRun, startBackupRun } from '../backup/actions';
import { getSyncRun, startSyncRun, syncOverview } from '../sync/actions';
import {
  changeCertificateSettings,
  changeSettings,
  readServiceSettingsInput,
  sendTestMailAs,
  settingsOverview,
} from '../settings-actions';
import { EXPOSURES, CERTIFICATE_SOURCES } from '../settings';
import { ENTERPRISE_FEATURES } from '../enterprise-features';
import { EXPERIMENTAL_FEATURES } from '../haproxy/experimental-features';
import { BLOCKLIST_IDS, ORIGIN_LISTS } from '../haproxy/shield';
import { checkAddressMove } from '../address-move';
import { reissueCertificate, removeCertificate } from '../haproxy/certificate-actions';
import {
  listCertificateAuthorities,
  removeCertificateAuthority,
  saveCertificateAuthority,
} from '../haproxy/ca-actions';
import {
  applyBaseConfig,
  changeBaseSettings,
  readBaseConfigRows,
  readErrorPageRows,
  redeployErrorPages,
} from '../haproxy/maintenance-actions';
import { getConfigVersionDiff, listConfigVersions, startConfigRestore } from '../haproxy/config-versions';
import { readHaproxyLog } from '../haproxy/log-read';
import { readRejections } from '../haproxy/rejections-read';
import { readOrigins } from '../haproxy/origins-read';
import { checkTarget } from '../haproxy/target-help';
import { LOG_FILTERS } from '../haproxy/log-view';
import { AUDIT_ACTOR_TYPES, AUDIT_PAGE_MAX, readAuditLog, readAuditQuery } from '../audit-log/read';
import { AUDIT_AREAS } from '../audit-log/labels';
import { haproxyContainer, restartHaproxy } from '../system/haproxy-container';
import { geoipOverview } from '../geoip/fetch';
import { changeGeoipAutoRefresh, refreshGeoipNow } from '../geoip/actions';
import { LOCALES } from '../i18n/locale';
import { NOTIFICATION_EVENT_TYPES } from '../types';
import type { AccessArea } from '../access';

export interface ToolContext {
  /** Wer schreibt: der Name des Tokens, für Lauf und Audit. */
  actor: HaproxyActor;
  locale: Locale;
  t: Translate;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  input: z.ZodRawShape;
  annotations: ToolAnnotations;
  /** Schreibt etwas (startet einen Lauf). Gegenstück zu `readOnlyHint`. */
  writes: boolean;
  /** Wozu es gehört, für das Recht des Keys (`lib/access.ts`). */
  area: AccessArea;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

function defineTool<S extends z.ZodRawShape>(def: {
  name: string;
  title: string;
  description: string;
  input: S;
  annotations: Omit<ToolAnnotations, 'title'>;
  /** Ohne Angabe `system`: dann sieht es ein Key für den Reverse-Proxy nicht. */
  area?: AccessArea;
  run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<unknown>;
}): ToolDefinition {
  return {
    name: def.name,
    title: def.title,
    description: def.description,
    input: def.input,
    annotations: { title: def.title, ...def.annotations },
    writes: def.annotations.readOnlyHint !== true,
    area: def.area ?? 'system',
    run: def.run as ToolDefinition['run'],
  };
}

/** Wie lange `get_run` höchstens wartet. Unter den üblichen Timeouts der
 *  Clients für einen Werkzeugaufruf (60 s), damit die Antwort ankommt. */
export const MAX_WAIT_SECONDS = 50;
const POLL_MS = 2000;

/** Hinweis an das Modell nach einem gestarteten Lauf. */
const NEXT_STEP =
  'The change runs in the background (DNS, certificate, haproxy -c, reload) and can take up to 20 minutes with a slow DNS provider. ' +
  'Call get_run with this runId and waitSeconds=50, repeatedly, until status is no longer "running". ' +
  'status "error" does not mean nothing happened: read steps.';

function started<T extends object>(result: T) {
  return { ...result, next: NEXT_STEP };
}

/* ── Gemeinsame Teile der Schemas ── */

const READ_ONLY: Omit<ToolAnnotations, 'title'> = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const serverEntry = z.object({
  name: z
    .string()
    .optional()
    .describe('Server name inside the backend. May be empty: then server1, server2, ...'),
  target: z.string().describe('host:port of the upstream, e.g. "10.0.0.12:3000".'),
  weight: z
    .number()
    .int()
    .min(0)
    .max(256)
    .nullable()
    .optional()
    .describe(
      'Share relative to the other servers, 0 to 256. Omit or null: no weight line, HAProxy default applies (NOT 1). ' +
        '0 drains a server without dropping its sticky sessions.'
    ),
  backup: z
    .boolean()
    .optional()
    .describe(
      'true: reserve server, used only while no other server answers (with several, the first that answers). ' +
        'Needs healthcheck (targets) or check (TCP forwards), at least one server without backup, and no weight. Default false.'
    ),
});

const rewrite = z
  .object({
    from: z.string().describe('Path prefix the visitor calls, e.g. "/app". "/" means every path.'),
    to: z.string().describe('Prefix the upstream gets instead, e.g. "/shop". "/" removes the prefix.'),
  })
  .nullable()
  .optional()
  .describe(
    'Rewrites the start of the path on the way to the upstream: {"from":"/app","to":"/"} turns /app/x into /x and /app into /. ' +
      'Matches whole path segments only (/apple stays). Locks, open and denied paths and path rules still see the path the visitor called. ' +
      'Responses are not changed: redirects, cookies and links created by the app keep the path it knows. Omit or null: no rewriting.'
  );

/** Die beiden Listen, am Ziel, an einer Weiterleitung und für alle dieselben. */
const countryFields = (scope: string) => ({
  blockedCountries: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(`Countries whose visitors are rejected ${scope}, ISO 3166 alpha-2 codes like ["RU", "CN"]. Replaces the list. Addresses without a known country pass.`),
  allowedCountries: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(
      `Only visitors from these countries get through ${scope}. Not together with blockedCountries: sending one non-empty list replaces the other. ` +
        'Private addresses (LAN, VPN) always pass, public addresses without a known country do not. [] turns it off.'
    ),
});

/** Dieselbe Allow-Liste wie `validateCreateInput`; das Schema sagt es nur früher. */
const backendTls = z
  .string()
  .refine(isBackendTls, {
    message: 'Expected "off", "insecure", "verify" or "ca:<name>" (name from list_certificate_authorities).',
  })
  .optional()
  .describe(
    'How HAProxy talks to the upstream. Omit or "off": plain HTTP. "insecure": HTTPS without checking the certificate ' +
      '(self-signed, e.g. Proxmox on 8006, TrueNAS). "verify": HTTPS, certificate checked against the system CAs ' +
      '(needs HAProxy 2.6+). "ca:<name>": HTTPS, certificate checked against a stored certificate authority, ' +
      'for upstreams with a certificate from an internal CA (names from list_certificate_authorities, e.g. "ca:intern-root"). ' +
      'All HTTPS modes send the request Host as SNI; when checking, the upstream certificate must be valid for the requested domain.'
  );

const backendVerifyHost = z
  .string()
  .nullable()
  .optional()
  .describe(
    'Name the upstream certificate is checked against instead of the requested domain, e.g. "app01.intern.example". ' +
      'For upstreams whose certificate only names their internal hostname (typical with an internal CA). ' +
      'HAProxy then sends this name as SNI (also for the health check) and verifies the certificate against it; ' +
      'the Host header sent to the upstream stays the requested domain. Lowercase hostname, no wildcard, no port, no IP address. ' +
      'Only with backendTls "verify" or "ca:<name>"; ignored and not stored with "off" and "insecure". Omit or null: the requested domain.'
  );

const confirmProxyProtocol = z
  .boolean()
  .optional()
  .describe('Needed when the change could cut your own connection (409 explains why). Ask the user first.');

const sendProxy = z
  .enum(['v1', 'v2'])
  .nullable()
  .optional()
  .describe(
    'Send the PROXY protocol to the upstream so it learns the real client address: "v2" (binary, usual) or "v1" (text). ' +
      'The upstream must expect it, otherwise it answers no request anymore. Omit or null: off.'
  );

const routeEntry = z.object({
  name: z.string().describe('Rule name, a-z 0-9 _, e.g. "terminal".'),
  paths: z
    .array(z.string())
    .describe('Path prefixes starting with "/", no spaces, each path only once across all rules, e.g. ["/terminal"].'),
  servers: z
    .array(serverEntry.omit({ weight: true, backup: true }))
    .describe('Upstreams for these paths. No weight and no reserve: a path rule separates traffic, it does not balance it.'),
  check: z
    .boolean()
    .optional()
    .describe('Plain TCP check on these upstreams (no HTTP check: a WebSocket endpoint does not answer GET / with 200).'),
  backendTls: backendTls.describe(
    'Own setting per rule, not inherited from the target: off, insecure, verify or ca:<name> (see backendTls of the target).'
  ),
  backendVerifyHost: backendVerifyHost.describe(
    'Own setting per rule, not inherited from the target (see backendVerifyHost of the target).'
  ),
  sendProxy,
  rewrite: rewrite.describe('Own setting per rule, not inherited from the target (see rewrite of the target), e.g. {"from":"/terminal","to":"/"}.'),
});

const headerRule = z.object({
  name: z.string().describe('Header name: letters, digits, hyphen. Hop-by-hop headers (Connection, Upgrade, ...) are rejected.'),
  value: z.string().describe('Literal printable ASCII up to 1024 chars. %[src] etc. is sent as text, not evaluated.'),
});

/** Die Felder eines Ziels, wie `POST /services` sie nimmt (docs/reverse-proxy-api.md). */
/** Angemeldete Adressen, an Zielen und an TCP-Weiterleitungen. */
const portalFields = {
  portalUsers: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(
      'Strix accounts (email address or account ID) whose signed-in addresses get through, in addition to fixed IPs and to any other lock. ' +
        'They sign in at the captive portal (get_portal); the whole internet connection they come from is let through, so the service must keep its own login. ' +
        'Closed for everyone while nobody is signed in or no portal is set up. [] or null removes them.'
    ),
  portalGroups: z
    .array(z.string())
    .nullable()
    .optional()
    .describe('Like portalUsers, for the members of these Strix user groups (name or ID).'),
};

const serviceFields = {
  scope: z
    .string()
    .describe('Scope (group) the target lives in, as listed by get_proxy, e.g. "KUNDEN". Required.'),
  domains: z
    .array(z.string())
    .min(1)
    .describe(
      'Lower-case domains, at least one. domains[0] is the main domain (PEM file name, Host header of the health check). ' +
        'Wildcards are written "*.example.com".'
    ),
  servers: z
    .array(serverEntry)
    .optional()
    .describe('Upstreams. Required unless redirect is set. More than one means load balancing.'),
  redirect: z
    .object({
      to: z.string().describe('Absolute URL with scheme, e.g. "https://example.com". No spaces, # or quotes.'),
      keepPath: z.boolean().optional().describe('true appends path and query (/prices -> .../prices).'),
      permanent: z.boolean().optional().describe('true = 301, otherwise 302.'),
    })
    .nullable()
    .optional()
    .describe('Redirect the domains instead of proxying them. Excludes servers, routes, headers, tunnel, balance, sticky and backendTls.'),
  routes: z
    .array(routeEntry)
    .optional()
    .describe('Path rules: same domain, different upstream (e.g. Coolify: UI on 8000, terminal on 6002).'),
  balance: z
    .enum(HAPROXY_BALANCE)
    .nullable()
    .optional()
    .describe('Load balancing algorithm. Omit or null: no balance line, the defaults section applies (not roundrobin).'),
  sticky: z
    .boolean()
    .optional()
    .describe('Session affinity via a cookie set by HAProxy. Needed for apps that keep sessions in memory.'),
  lockedDomains: z
    .array(z.string())
    .optional()
    .describe(
      'Domains of this target that are locked: open only to allowedIps (HTTP 403 for everyone else), to lockUsers after signing in, ' +
        'to portalUsers from their signed-in addresses, or with lockPassword. Name at least one of them.'
    ),
  allowedIps: z
    .array(z.string())
    .optional()
    .describe('IPs or CIDR ranges that may reach lockedDomains, for this target only. Needed unless lockPassword, lockUsers or portalUsers is set.'),
  lockPassword: z
    .string()
    .optional()
    .describe('8 to 128 characters. Locks lockedDomains with a password prompt instead of allowedIps. Only a hash is stored.'),
  lockUsers: z
    .array(z.string())
    .optional()
    .describe(
      'Strix accounts (email address or account ID) that may reach lockedDomains after signing in; everyone else sees a login page. ' +
        'Not together with lockPassword. [] or null removes this lock type. Apps that do not sign in through a browser cannot get in, ' +
        'except through openPaths or bypassIps.'
    ),
  lockGroups: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(
      'Strix user groups (name or ID) whose members may reach lockedDomains after signing in, together with or instead of lockUsers. ' +
        'Not the scopes of targets. [] or null removes them.'
    ),
  openPaths: z
    .array(z.string())
    .max(LOCK_PATHS_MAX)
    .nullable()
    .optional()
    .describe(
      'Paths of lockedDomains that are open to everyone, for any method and WebSocket: exact ("/health") or everything below ("/api/*", which matches neither /api nor /apifoo). ' +
        'Works with every lock type. A path with "..", "//", "%2e" or "%2f" stays locked. [] or null removes them.'
    ),
  bypassIps: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(
      'IPs or CIDR ranges that always get through, including to deniedPaths. With lockUsers or lockPassword they skip the login, everyone else still gets it. ' +
        'With allowedIps only useful together with deniedPaths. Not a replacement for allowedIps, which is a lock type of its own. [] or null removes them.'
    ),
  deniedPaths: z
    .array(z.string())
    .max(LOCK_PATHS_MAX)
    .nullable()
    .optional()
    .describe(
      'Paths of lockedDomains that always return 403, even after signing in or from allowedIps, except for bypassIps. Same notation as openPaths, wins over openPaths. ' +
        '"/admin/*" includes /admin itself and any upper/lower case. As soon as one is set, requests with ".." or broken encoding get 403 too. ' +
        'Works with every lock type, not on the surface target. [] or null removes them.'
    ),
  ...portalFields,
  customBackend: z
    .array(z.string())
    .max(CUSTOM_LINES_MAX)
    .nullable()
    .optional()
    .describe(
      'Raw HAProxy directives for the backend of this target, one per entry, for what no other field covers, e.g. ["timeout server 5m"]. ' +
        'No sections, servers, mode, bind, Lua, environment variables or names Strix uses itself. Needs a key with full access. ' +
        'Try them with preview_service first. [] or null removes them.'
    ),
  customFrontend: z
    .array(z.string())
    .max(CUSTOM_LINES_MAX)
    .nullable()
    .optional()
    .describe(
      'Raw http-request rules that run after the lock of this target, e.g. ["http-request deny if { path_beg /old }"]. ' +
        'Strix limits every rule to the domains of this target. They cannot change the Host. Needs a key with full access.'
    ),
  responseHeaders: z
    .array(headerRule)
    .max(20)
    .optional()
    .describe('Fixed headers sent to the visitor, e.g. [{"name":"X-Frame-Options","value":"SAMEORIGIN"}].'),
  requestHeaders: z.array(headerRule).max(20).optional().describe('Fixed headers sent to the upstream.'),
  tunnel: z
    .boolean()
    .optional()
    .describe('true writes "timeout tunnel 1h": keeps WebSocket, terminal and live views open. Default false.'),
  botCheck: z
    .boolean()
    .optional()
    .describe(
      'Every new visitor of this service must solve a small proof of work in the browser first. Blocks clients without JavaScript, ' +
        'including wanted ones (apps, APIs, search engines): leave it off for services used by apps. Ignored with redirect.'
    ),
  sendProxy,
  clientCert: z
    .object({
      ca: z.string().describe('Name of the certificate authority that issued the client certificates (from list_certificate_authorities).'),
      required: z
        .boolean()
        .optional()
        .describe('Default true: without a valid certificate no connection is made. false: HAProxy asks for one and lets everybody through. Must be false for the service through which Strix itself is reached.'),
      header: z.string().nullable().optional().describe('Request header that carries the common name of the certificate to the upstream, e.g. "X-SSL-Client-CN". Strix removes it from visitor requests. null: not sent.'),
    })
    .nullable()
    .optional()
    .describe(
      'Client certificates (mTLS) for all domains of this service, in addition to any lock. null turns it off. ' +
        'With required=true every client without a certificate is cut off, including apps and monitoring. Ignored with redirect.'
    ),
  userHeaders: z
    .union([
      z.boolean(),
      z.object({
        user: z.string().nullable().optional().describe('Header with the user, default "Remote-User". Strix sends the email address.'),
        email: z.string().nullable().optional().describe('Header with the email address, default "Remote-Email".'),
        name: z.string().nullable().optional().describe('Header with the display name (UTF-8), default "Remote-Name".'),
        groups: z.string().nullable().optional().describe('Header with the names of the Strix user groups, comma separated, default "Remote-Groups".'),
      }),
    ])
    .nullable()
    .optional()
    .describe(
      'Tell the service who is signed in, as request headers (trusted header / proxy authentication). Only with lockUsers or lockGroups. ' +
        'true uses the default names, null inside the object leaves one out, null or false turns it off. Strix removes these headers from every visitor request. ' +
        'WARNING: the service must only be reachable through Strix, anyone reaching it directly could pose as any user. Ignored with redirect.'
    ),
  guardExempt: z
    .boolean()
    .optional()
    .describe(
      'Errors of this service do not count as suspicious behaviour (shield.guard). For apps that answer many normal requests with 404 or 401. Ignored with redirect.'
    ),
  paused: z
    .boolean()
    .optional()
    .describe(
      'true: visitors get a maintenance page (503) instead of this service, everything else about it stays configured. Default false. ' +
        'Not possible for the service through which Strix itself is reached. Ignored with redirect.'
    ),
  healthcheck: z
    .boolean()
    .optional()
    .describe('HTTP health check against domains[0]. Default false. Ignored when redirect is set, or when domains[0] is a wildcard and healthcheckHost is missing.'),
  healthcheckPath: z
    .string()
    .nullable()
    .optional()
    .describe('Path the health check calls, as the upstream knows it (rewrite does not apply), e.g. "/health". Default "/".'),
  healthcheckHost: z
    .string()
    .nullable()
    .optional()
    .describe('Host header of the health check, e.g. "app.example.com" or "localhost:8080". Omit or null: domains[0]. Required for a check when domains[0] is a wildcard.'),
  healthcheckStatus: z
    .string()
    .nullable()
    .optional()
    .describe('Status codes that count as healthy, codes and ranges with commas, e.g. "200-399,401". Default "200-499": only 5xx or no answer takes the server out.'),
  compression: z
    .boolean()
    .optional()
    .describe(
      'HAProxy compresses text responses (HTML, CSS, JavaScript, JSON, SVG) for browsers that accept gzip. Responses that are already compressed, images, server-sent events and WebSocket stay untouched. ' +
        'Costs CPU, and should stay off where a page shows secrets next to visitor input (BREACH). Default false. Ignored with redirect.'
    ),
  rewrite,
  ...countryFields('at this target, in addition to any lock (openPaths and bypassIps do not lift it)'),
  backendTls,
  backendVerifyHost,
  dnsDomains: z
    .union([z.literal('auto'), z.array(z.string())])
    .optional()
    .describe(
      'Which domains get a DNS record (CNAME to the zone apex). Omit: DNS is not touched. ' +
        '"auto": every domain that has a connected zone (see list_dns_zones), except the zone apex itself. ' +
        'A list: exactly these, intersected with domains.'
    ),
  dnsHook: z
    .string()
    .optional()
    .describe('DNS provider for DNS-01 (from get_proxy dnsHooks, e.g. "dns_cf"). Only needed when more than one is set up.'),
};

const streamFields = {
  scope: z.string().describe('Scope (group), as listed by get_proxy. Required.'),
  port: z
    .number()
    .int()
    .min(1)
    .max(65535)
    .optional()
    .describe('Public port on this server. 22, 80, 443 and 8888 are refused. Check with check_port first. Leave it out with domains.'),
  domains: z
    .array(z.string())
    .optional()
    .describe(
      'TLS passthrough instead of an own port: HAProxy reads only the server name (SNI) on port 443 and passes the encrypted connection for these domains on. ' +
        'The upstream needs its own valid certificate; locks, headers and protection rules are not possible. Wildcards are written "*.example.com". ' +
        'A domain belongs either to a service or to a passthrough. Cannot be changed into a port later.'
    ),
  sendProxy,
  name: z
    .string()
    .max(STREAM_NAME_MAX)
    .optional()
    .describe('Display name, e.g. "SSH file server". Shown instead of the port. Empty: the forward is shown as its port.'),
  servers: z.array(serverEntry).min(1).describe('Upstreams, e.g. [{"target":"10.0.0.50:5432"}].'),
  balance: z
    .enum(STREAM_BALANCE)
    .nullable()
    .optional()
    .describe('Load balancing algorithm. "uri" does not exist in TCP mode. Omit or null: defaults section applies.'),
  check: z.boolean().optional().describe('TCP connect check on the upstreams. Default false.'),
  allowedSources: z
    .array(z.string())
    .optional()
    .describe(
      'IPs or CIDR ranges allowed to connect, e.g. ["10.0.0.0/8"]. ' +
        'EMPTY, OR OMITTED ON CREATE, MEANS: REACHABLE FROM EVERYWHERE, unless portalUsers or portalGroups is set.'
    ),
  ...portalFields,
  ...countryFields('at this port, in addition to allowedSources'),
};

/** Dieselben Felder beim Ändern: keines ist Pflicht, was fehlt, bleibt (`lib/haproxy/patch.ts`). */
const servicePatch = z.object(serviceFields).partial().shape;
const streamPatch = z.object(streamFields).partial().shape;
const PATCH_RULE =
  'Partial update: send only what should change. A field you omit keeps its current value, a field you send is set, ' +
  'including null and []. Where a field description says "Omit: ...", that describes creation. ' +
  'servers and routes replace the whole list, but an entry you name again keeps the parts you leave out. ';

/** Ein Lauf, bis er fertig ist oder die Wartezeit um ist. */
async function waitFor<T extends { status: string }>(read: () => Promise<T>, waitSeconds: number): Promise<T> {
  const until = Date.now() + Math.min(Math.max(waitSeconds, 0), MAX_WAIT_SECONDS) * 1000;
  let run = await read();
  while (run.status === 'running' && Date.now() + POLL_MS <= until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    run = await read();
  }
  return run;
}

function waitForRun(runId: string, waitSeconds: number, t: Translate): Promise<RunView> {
  return waitFor(() => getRun(runId, t), waitSeconds);
}

/** Der Actor für Funktionen außerhalb des Reverse-Proxys, die ins Protokoll schreiben. */
function auditActor(actor: HaproxyActor) {
  return { userId: actor.userId, userEmail: actor.email, ...(actor.ip ? { ip: actor.ip } : {}) };
}

const waitSecondsInput = z
  .number()
  .int()
  .min(0)
  .max(MAX_WAIT_SECONDS)
  .optional()
  .describe(`Wait up to this many seconds for the run to finish. Default 0 (return at once).`);

/** Hinweis an das Modell nach einem gestarteten Update. */
const UPDATE_NEXT =
  'The update runs in the background. Call get_update_run with this runId and waitSeconds=50 until status is no longer "running". ' +
  'For component "strix" the Strix container replaces itself: this MCP connection fails for about a minute, ' +
  'then call get_update_run again; the new container closes the run when it starts.';

/** Ein Lauf in der Übersicht, ohne seine Schritte: die liefern get_update_run und get_backup_run. */
function runSummary<T extends { $id: string; steps: unknown }>(run: T) {
  const { steps: _steps, ...rest } = run;
  void _steps;
  return rest;
}

/* ── Die Werkzeuge ── */

export const TOOLS: ToolDefinition[] = [
  defineTool({
    name: 'get_proxy',
    area: 'proxy',
    title: 'HAProxy overview',
    description:
      'Start here. Returns the one HAProxy that Strix manages: version, scopes (groups) with their names, ' +
      'configured DNS providers, acmeReady and the number of targets and TCP forwards. ' +
      'You need a scope name from this list to create a target or a TCP forward. ' +
      'acmeReady=false means certificates cannot be issued, so targets with domains cannot be created. ' +
      'error set means the configuration could not be read.',
    input: {},
    annotations: READ_ONLY,
    run: async (_args, ctx) => (await listProxies(ctx.t))[0] ?? null,
  }),

  defineTool({
    name: 'list_services',
    area: 'proxy',
    title: 'List targets',
    description:
      'Lists the reverse proxy targets (HTTP services: domains -> upstream servers). ' +
      'Filter by scope or by exact domain (no substring match: "example.com" does not match "app.example.com"). ' +
      'Always check "unreachable" before concluding from an empty list: it means the configuration could not be read. ' +
      'Each target carries editable/removable/surface flags and health (up, down, partial, unknown). ' +
      'onReserve=true: no regular server answers and a backup server has taken over.',
    input: {
      scope: z.string().optional().describe('Only targets in this scope, e.g. "KUNDEN".'),
      domain: z.string().optional().describe('Only targets serving exactly this domain, e.g. "shop.example.com".'),
    },
    annotations: READ_ONLY,
    run: (args, ctx) => listServices({ scope: args.scope, domain: args.domain }, ctx.t),
  }),

  defineTool({
    name: 'get_service',
    area: 'proxy',
    title: 'Get target',
    description:
      'Returns one target with all its fields. Use it before update_service to see the current values, then send only what should change. ' +
      'editable=false means update_service will be refused (see extras). ' +
      'surface=true means Strix itself is reached through this target: it cannot be deleted and must keep the Strix domain.',
    input: { id: z.string().describe('Target ID (= backend name), e.g. "shop_example_com".') },
    annotations: READ_ONLY,
    run: (args) => getService(args.id),
  }),

  defineTool({
    name: 'create_service',
    area: 'proxy',
    title: 'Create target',
    description:
      'Creates a reverse proxy target: domains routed to upstream servers, with a Let\'s Encrypt certificate and optionally DNS records. ' +
      'Side effects: may create DNS records at the DNS provider, requests a certificate, rewrites haproxy.cfg and reloads HAProxy. ' +
      'Returns { runId, serviceId } immediately; the work runs in the background, poll get_run. ' +
      'Input errors that need no write (ID taken, domain already served by another target, certificate folder missing, wildcard without DNS provider) ' +
      'come back immediately as an error. ' +
      'Minimal example: {"scope":"KUNDEN","domains":["shop.example.com"],"servers":[{"target":"10.0.0.12:3000"}],"healthcheck":true,"dnsDomains":"auto"}.',
    input: {
      ...serviceFields,
      id: z
        .string()
        .optional()
        .describe('Optional target ID, a-z 0-9 _. Omit it: derived from domains[0] (shop.example.com -> shop_example_com) and returned as serviceId.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    run: async (args, ctx) => started(await createServiceRun(args, ctx.actor)),
  }),

  defineTool({
    name: 'update_service',
    area: 'proxy',
    title: 'Update target',
    description:
      'Changes a target. ' + PATCH_RULE +
      'Sending redirect turns a target into a redirect and drops servers, routes, headers and everything else a redirect cannot have; ' +
      'sending servers turns a redirect back into a target. ' +
      'Domains removed from the list lose their DNS record if Strix created it. ' +
      'Refused when editable=false, and for the surface target when the Strix domain would be removed. ' +
      'Side effects: may change DNS records, may request a certificate, rewrites haproxy.cfg and reloads HAProxy. Returns { runId }; poll get_run.',
    input: {
      id: z.string().describe('CURRENT target ID.'),
      newId: z.string().optional().describe('Set only to rename the target (renames ACL and backend). Omit to keep the ID.'),
      ...servicePatch,
      passwordLock: z
        .literal('unchanged')
        .nullable()
        .optional()
        .describe('Omit: keep the current lock type. "unchanged": require that the existing password stays. null: switch the lock to allowedIps.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: async ({ id, newId, ...rest }, ctx) =>
      started(await updateServiceRun(id, { ...rest, id: newId ?? '' }, ctx.actor)),
  }),

  defineTool({
    name: 'preview_service',
    title: 'Preview custom lines',
    description:
      'Checks customBackend and customFrontend with HAProxy without changing anything, together with the other fields you send. ' +
      'problems name the field (area) and the entry (line, from 0) HAProxy rejects, other is anything it rejects elsewhere, ' +
      'warnings say what could get around a lock, diff is the change to haproxy.cfg (null while something is wrong).',
    input: { id: z.string().optional().describe('Target ID to preview a change. Omit it for a new target.'), ...servicePatch },
    // Ändert nichts und ist trotzdem kein Lesen: was HAProxy beanstandet, kann Zeilen fremder Dateien nennen.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async ({ id, ...rest }, ctx) => {
      const { problems, warnings, ...preview } = await previewServiceRun(id ?? null, rest, false);
      return { ...preview, problems: problems.map((entry) => ({ ...entry, text: ctx.t(entry.text) })), warnings: warnings.map((entry) => ctx.t(entry)) };
    },
  }),

  defineTool({
    name: 'delete_service',
    area: 'proxy',
    title: 'Delete target',
    description:
      'Removes a target from haproxy.cfg and reloads HAProxy: its domains stop being served. ' +
      'The certificate is removed unless another target still uses it (e.g. a shared wildcard). ' +
      'DNS records stay unless removeDns=true, and even then only records Strix created itself are removed. ' +
      'The surface target (through which Strix itself is reached) cannot be deleted. Returns { runId }; poll get_run.',
    input: {
      id: z.string().describe('Target ID.'),
      removeDns: z.boolean().optional().describe('Also remove the DNS records Strix created for its domains. Default false.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    run: async (args, ctx) =>
      started(await deleteServiceRun(args.id, { removeDns: args.removeDns === true }, ctx.actor)),
  }),

  defineTool({
    name: 'list_streams',
    area: 'proxy',
    title: 'List TCP forwards',
    description:
      'Lists TCP forwards: a port on this server passed through to upstream servers (no HTTP, no certificate). With domains set it is a TLS passthrough on port 443. ' +
      'allowedSources empty means reachable from everywhere. Check "unreachable" before trusting an empty list.',
    input: { scope: z.string().optional().describe('Only forwards in this scope.') },
    annotations: READ_ONLY,
    run: (args, ctx) => listStreams({ scope: args.scope }, ctx.t),
  }),

  defineTool({
    name: 'get_stream',
    area: 'proxy',
    title: 'Get TCP forward',
    description: 'Returns one TCP forward with all its fields. Use it before update_stream to see the current values, then send only what should change.',
    input: { id: z.string().describe('Forward ID (= name of the listen section), e.g. "tcp_5432".') },
    annotations: READ_ONLY,
    run: (args) => getStream(args.id),
  }),

  defineTool({
    name: 'check_port',
    area: 'proxy',
    title: 'Check port',
    description:
      'Tells whether a port is free for a TCP forward: not bound in haproxy.cfg and nobody listens on it. ' +
      'Ask before create_stream: haproxy -c does not bind sockets, so a taken port would only fail on reload. ' +
      'free=true with a reason means "could not be determined", not a promise.',
    input: {
      port: z.number().int().min(1).max(65535).describe('Port to check, e.g. 5432.'),
      exclude: z.string().optional().describe('When changing a forward: its own ID, so it does not conflict with itself.'),
    },
    annotations: READ_ONLY,
    run: (args, ctx) => checkPort(args.port, { exclude: args.exclude }, ctx.t),
  }),

  defineTool({
    name: 'check_target',
    area: 'proxy',
    title: 'Check target',
    description:
      'Tells whether something answers at host:port, seen from HAProxy, and whether it speaks HTTPS. ' +
      'Ask before create_service: https=true means backendTls must not be "off". Changes nothing.',
    input: { target: z.string().describe('Address as in servers[].target, e.g. "10.0.0.20:8080".') },
    annotations: READ_ONLY,
    run: (args) => checkTarget(args.target),
  }),

  defineTool({
    name: 'create_stream',
    area: 'proxy',
    title: 'Create TCP forward',
    description:
      'Creates a TCP forward: HAProxy listens on port and passes connections to servers. With domains instead of port it passes TLS on port 443 through by server name. ' +
      'Without allowedSources the port is open to everyone. This does not open any firewall. ' +
      'Side effects: rewrites haproxy.cfg and reloads HAProxy. Returns { runId, streamId }; poll get_run. ' +
      'Example: {"scope":"KUNDEN","port":5432,"servers":[{"target":"10.0.0.50:5432"}],"check":true,"allowedSources":["10.0.0.0/8"]}.',
    input: {
      ...streamFields,
      id: z.string().optional().describe('Optional ID, a-z 0-9 _. Omit it: tcp_<port>, with domains tls_<domain>, returned as streamId.'),
      dnsDomains: z
        .union([z.literal('auto'), z.array(z.string())])
        .optional()
        .describe('Only with domains: DNS records to create. "auto": every domain with a zone here. Omit: none.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args, ctx) => started(await createStreamRun(args, ctx.actor)),
  }),

  defineTool({
    name: 'update_stream',
    area: 'proxy',
    title: 'Update TCP forward',
    description:
      'Changes a TCP forward. ' + PATCH_RULE +
      'allowedSources: [] makes the port reachable from everywhere, unless portalUsers or portalGroups is set. ' +
      'Side effects: rewrites haproxy.cfg and reloads HAProxy; open connections may drop. Returns { runId }; poll get_run.',
    input: {
      id: z.string().describe('CURRENT forward ID.'),
      newId: z.string().optional().describe('Set only to rename the forward.'),
      ...streamPatch,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async ({ id, newId, ...rest }, ctx) =>
      started(await updateStreamRun(id, { ...rest, id: newId ?? '' }, ctx.actor)),
  }),

  defineTool({
    name: 'delete_stream',
    area: 'proxy',
    title: 'Delete TCP forward',
    description:
      'Removes a TCP forward and reloads HAProxy. The port stops accepting connections and running connections are cut. ' +
      'Returns { runId }; poll get_run.',
    input: { id: z.string().describe('Forward ID.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: async (args, ctx) => started(await deleteStreamRun(args.id, {}, ctx.actor)),
  }),

  defineTool({
    name: 'get_portal',
    area: 'proxy',
    title: 'Captive portal',
    description:
      'The captive portal: a public page where people sign in with their Strix account, after which the public IP they come from is let through for a limited time. ' +
      'page: null until it is set up, paused: switched off. minutes: how long an address stays open after the page was last seen. ' +
      'entries: targets and TCP forwards that let signed-in addresses through (portalUsers, portalGroups); only=true means nobody gets in without the portal. ' +
      'grants: who is let through right now, from which addresses (IPv6 as /64) and until when, on this node only. ' +
      'dns: whether both IPv4 and IPv6 addresses are captured; state "missing" lists the DNS records that are needed.',
    input: { dns: z.boolean().optional().describe('Also look up the DNS names for IPv4 and IPv6. Takes a few seconds. Default false.') },
    annotations: { ...READ_ONLY, openWorldHint: true },
    run: async (args) => {
      const portal = await portalOverview();
      return args.dns && portal.page ? { ...portal, dns: await portalNames() } : portal;
    },
  }),

  defineTool({
    name: 'set_portal',
    area: 'proxy',
    title: 'Set up or change the captive portal',
    description:
      'Creates the captive portal when there is none (domain required), otherwise changes what you send. ' +
      'Creating works like create_service: certificate, haproxy.cfg, reload, and with dnsDomains="auto" the DNS record. ' +
      'If the server has IPv4 and IPv6, Strix adds two names for them afterwards. ' +
      'on=false ends every grant at once; entries that rely on the portal alone are then closed for everyone. See get_portal entries first. ' +
      'Returns { runId } (null when nothing in haproxy.cfg changed), with entries on an existing portal also { accessRunIds }; poll get_run.',
    input: {
      domain: z.string().optional().describe('Public domain of the page, e.g. "vpn.example.org". Its record must point straight at this server, not through a CDN.'),
      minutes: z.union(PORTAL_MINUTES.map((value) => z.literal(value))).optional().describe('Default 60.'),
      on: z.boolean().optional().describe('Only for an existing portal.'),
      entries: z.array(z.string()).optional().describe('IDs of TCP forwards and locked targets (get_portal candidates) that should become reachable through the portal. A forward open to everyone is closed to everyone else afterwards.'),
      users: z.array(z.string()).optional().describe('Accounts (email address or ID) that get through to entries. entries needs users or groups.'),
      groups: z.array(z.string()).optional().describe('User groups (name or ID) that get through to entries.'),
      dnsDomains: serviceFields.dnsDomains,
      dnsHook: serviceFields.dnsHook,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: async (args, ctx) => started((await portalOverview()).page ? await updatePortal(args, ctx.actor) : await createPortal(args, ctx.actor)),
  }),

  defineTool({
    name: 'delete_portal',
    area: 'proxy',
    title: 'Remove the captive portal',
    description:
      'Removes the portal page with its certificate and the DNS records Strix created for it. Every grant ends. ' +
      'Entries that rely on the portal alone stay closed for everyone. Returns { runId }; poll get_run.',
    input: {},
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    run: async (_args, ctx) => started(await removePortal(ctx.actor)),
  }),

  defineTool({
    name: 'delete_portal_grants',
    area: 'proxy',
    title: 'End captive portal grants',
    description:
      'Ends one grant or all of them. Takes effect at once without a reload, and cuts open TCP connections that were only allowed through it. ' +
      'The person can sign in again: block or change the account to prevent that.',
    input: { id: z.string().optional().describe('Grant ID from get_portal. Omit it to end all grants.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (args, ctx) => removeGrants(args.id ?? null, ctx.actor),
  }),

  defineTool({
    name: 'create_scope',
    area: 'proxy',
    title: 'Create scope',
    description:
      'Creates a scope (group): a pair of marker comments in haproxy.cfg that targets and forwards live in. ' +
      'Name: 2 to 24 characters, a-z 0-9 _ -, starting with a letter. There is no rename. ' +
      'Side effects: rewrites haproxy.cfg and reloads HAProxy. Returns { runs: [{ runId }] } with exactly one run; poll get_run.',
    input: { name: z.string().describe('Scope name, e.g. "kunden".') },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (args, ctx) => started(await changeScope(args.name, 'scope-add', ctx.actor)),
  }),

  defineTool({
    name: 'delete_scope',
    area: 'proxy',
    title: 'Delete scope',
    description:
      'Removes an empty scope. Refused while it contains targets or forwards, and always for the scope holding the surface target. ' +
      'Returns { runs: [{ runId }] }; poll get_run.',
    input: { name: z.string().describe('Scope name as listed by get_proxy.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: async (args, ctx) => started(await changeScope(args.name, 'scope-remove', ctx.actor)),
  }),

  defineTool({
    name: 'get_proxy_settings',
    title: 'Get global settings',
    description:
      'Returns what belongs to HAProxy as a whole: the global HTTPS lines (e.g. HSTS), the access protection and the shield. ' +
      'Who may reach a locked target is set on the target (allowedIps of get_service). ' +
      'protection holds blocked IPs/networks, blocked or exclusively allowed countries (ISO codes) and the rate limit per address; null means the block was edited by hand and is read-only. ' +
      'shield holds the built-in rules (attack patterns, suspicious behaviour, public blocklists, bot check).',
    input: {},
    annotations: READ_ONLY,
    run: () => getProxySettings(),
  }),

  defineTool({
    name: 'update_proxy_settings',
    title: 'Update global settings',
    description:
      'Partial update of the global settings: only the fields you send change. ' +

      'blockedIps, blockedCountries, allowedCountries and rateLimit set the access protection for every service, without exceptions. ' +
      'Certificate validation under /.well-known/acme-challenge/ always passes the country rules. ' +
      'Side effects: rewrites haproxy.cfg and reloads HAProxy. Returns { runId }; poll get_run. Example: {"addBlockedIps":["203.0.113.7"]}.',
    input: {

      httpsLines: z
        .array(z.string())
        .optional()
        .describe('Replace the global HTTPS lines, e.g. ["http-response set-header Strict-Transport-Security max-age=31536000"].'),
      proxyProtocolFrom: z
        .array(z.string())
        .optional()
        .describe(
          'Addresses or networks of a load balancer in front of HAProxy. From them HAProxy expects the PROXY protocol (v1 or v2) on ports 80 and 443 and rejects connections without it; ' +
            'from everyone else it is not accepted. Switch the load balancer over at the same time. [] turns it off.'
        ),
      confirmProxyProtocol,
      blockedIps: z.array(z.string()).optional().describe('Replace the list of blocked IPs or CIDR ranges (403 for every service).'),
      addBlockedIps: z.array(z.string()).optional().describe('Block these IPs or CIDR ranges in addition.'),
      removeBlockedIps: z.array(z.string()).optional().describe('Unblock these entries of blockedIps.'),
      addBlockedCountries: z
        .array(z.string())
        .optional()
        .describe('Block these countries in addition. While allowedCountries is set: take them off that list.'),
      removeBlockedCountries: z
        .array(z.string())
        .optional()
        .describe('Unblock these countries. While allowedCountries is set: add them to that list.'),
      ...countryFields('at every service'),
      rateLimit: z
        .object({
          requests: z.number().int().describe('More requests than this per period and address get 429 (10 to 100000).'),
          period: z.enum(['10s', '1m', '10m']),
        })
        .nullable()
        .optional()
        .describe('Rate limit per client address; null turns it off.'),
      shield: z
        .object({
          probes: z.enum(['off', 'log', 'block']).optional().describe('Attack patterns in path, query and user agent. "log" only marks hits in the log.'),
          ban: z
            .object({ hits: z.number().int().describe('2 to 100.'), duration: z.enum(['10m', '1h', '24h']) })
            .nullable()
            .optional()
            .describe('Ban an address after this many hits, until duration has passed since its last hit. Only with probes "block". null turns it off.'),
          guard: z
            .object({
              logins: z.number().int().nullable().describe('Failed logins (401/403 on POST or Basic auth) in 10 minutes, 3 to 1000. null: not counted.'),
              scans: z.number().int().nullable().describe('Missing pages (404) in one minute, 10 to 10000. null: not counted.'),
              duration: z.enum(['10m', '1h', '24h']),
            })
            .nullable()
            .optional()
            .describe('Ban addresses that behave suspiciously. Several people behind one address count together. null turns it off.'),
          lists: z
            .array(z.enum(BLOCKLIST_IDS))
            .optional()
            .describe('Public blocklists, fetched daily, answered with 403: "spamhaus" (hijacked networks), "attackers" (blocklist.de, may hit shared addresses), "tor" (exit nodes), ' +
              '"vpn" (known VPN providers), "hosting" (data centers: also hits webhooks, monitoring and your other servers, add those to freeIps). ' +
              'For "vpn" and "hosting" search engines, iCloud Private Relay, this server and the Strix interface always get through.'),
          checks: z
            .array(z.enum(ORIGIN_LISTS))
            .optional()
            .describe('Softer than lists: visitors on these lists solve the bot check first. Browsers pass by themselves, programs do not. A list is either in lists or in checks.'),
          bot: z
            .enum(['targets', 'surge', 'always'])
            .optional()
            .describe('"targets": only services with botCheck. "surge": everyone while requests per second exceed surgeRate. "always": everyone, breaks apps and APIs.'),
          surgeRate: z.number().int().optional().describe('Requests per second over all services, 10 to 100000.'),
          difficulty: z.enum(['easy', 'normal', 'hard']).optional(),
          freePaths: z.array(z.string()).optional().describe('Path prefixes exempt from all these rules, e.g. ["/api/webhook"].'),
          freeIps: z.array(z.string()).optional().describe('IPs or CIDR ranges exempt from all these rules, up to 50.'),
          addFreePaths: z.array(z.string()).optional().describe('Add path prefixes to freePaths.'),
          addFreeIps: z.array(z.string()).optional().describe('Add addresses to freeIps.'),
        })
        .optional()
        .describe('Built-in protection rules enforced by HAProxy itself. Experimental: they can reject wanted visitors, so change them only when asked to. ' +
            'Fails with 409 while experimental features are switched off (update_settings: experimental). Fields you leave out stay as they are.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args, ctx) => started(await patchProxySettings(args, ctx.actor)),
  }),

  defineTool({
    name: 'get_run',
    area: 'proxy',
    title: 'Get run status',
    description:
      'Status of a background run started by a write tool: status (running, success, warning, error, cancelled), phase, steps and a text log. ' +
      `With waitSeconds (max ${MAX_WAIT_SECONDS}) the call waits until the run is finished or the time is up, so call it with ` +
      `waitSeconds=${MAX_WAIT_SECONDS} until status is not "running"; a certificate can take up to 20 minutes with a slow DNS provider. ` +
      'status "error" does not mean nothing happened: a DNS record or certificate may already exist, the steps say what got through. Nothing is rolled back.',
    input: {
      runId: z.string().describe('runId returned by a write tool.'),
      waitSeconds: waitSecondsInput,
    },
    annotations: READ_ONLY,
    run: (args, ctx) => waitForRun(args.runId, args.waitSeconds ?? 0, ctx.t),
  }),

  defineTool({
    name: 'list_runs',
    area: 'proxy',
    title: 'List runs',
    description:
      'History of reverse proxy runs, newest first. Use it to find a lost runId (filter by serviceId) or to see what changed recently. ' +
      'mine=true: only runs started through a service token (API or MCP).',
    input: {
      serviceId: z.string().optional().describe('Target or forward ID.'),
      status: z.enum(RUN_STATUSES).optional(),
      action: z.enum(RUN_ACTIONS).optional(),
      mine: z.boolean().optional().describe('Only runs started through a service token.'),
      limit: z.number().int().min(1).max(100).optional().describe('Default 25.'),
      offset: z.number().int().min(0).optional(),
    },
    annotations: READ_ONLY,
    run: (args) => listRuns(args),
  }),

  defineTool({
    name: 'list_certificates',
    area: 'proxy',
    title: 'List certificates',
    description:
      'Certificates issued by Strix with their domains, renewal date and usedBy (target IDs). ' +
      'usedBy empty means issued by hand or left over from a deleted target; createdAt null means the request was never issued. ' +
        'Certificates come and go with their targets; leftovers can be removed with delete_certificate, a pending request retried with reissue_certificate.',
    input: {},
    annotations: READ_ONLY,
    run: (_args, ctx) => listCertificates(null, ctx.t),
  }),

  defineTool({
    name: 'get_system_status',
    title: 'System status',
    description:
      'Health of the whole installation in one call: HAProxy container (running, restarts), Docker, Strix version, ' +
      'targets that are down or partially down, certificates expiring soon or overdue for renewal, recent and failed runs, ' +
      'available image updates. null means unknown, not zero.',
    input: {},
    annotations: READ_ONLY,
    run: () => systemOverview(),
  }),

  defineTool({
    name: 'get_traffic_stats',
    title: 'Traffic statistics',
    description:
      'Traffic summary from the stored HAProxy metrics (collected every minute): totals for the period ' +
      '(requests, http2xx..http5xx, errors, denied, bytesInKb/bytesOutKb, average responseMs) and the targets with the most requests. ' +
      'scope here is a backend name (target or forward ID) to drill into one target. null values mean no data, not zero.',
    input: {
      hours: z.number().int().min(1).max(336).optional().describe('Period in hours, 1 to 336 (14 days). Default 24.'),
      target: z.string().optional().describe('Only this target or forward ID (backend name).'),
      top: z.number().int().min(1).max(100).optional().describe('How many busiest targets to list. Default 10.'),
      includeSeries: z.boolean().optional().describe('Also return the time series (can be large). Default false.'),
    },
    annotations: READ_ONLY,
    run: async (args) => {
      const overview = await readStatsOverview({ hours: args.hours ?? 24, scope: args.target });
      return {
        hours: overview.hours,
        bucketMinutes: overview.bucketMinutes,
        samples: overview.samples,
        totals: overview.totals,
        busiest: overview.services.slice(0, args.top ?? 10).map((entry) => ({
          id: entry.scope,
          requests: entry.requests,
        })),
        ...(args.includeSeries ? { series: overview.series } : {}),
      };
    },
  }),

  defineTool({
    name: 'list_dns_zones',
    area: 'proxy',
    title: 'List DNS zones',
    description:
      `DNS zones connected to Strix (${DNS_PROVIDER_INFOS.map((info) => info.label).join(', ')}) and whether their access works right now; asks the provider live. ` +
      'Domains inside these zones can get DNS records automatically (dnsDomains on create_service). ' +
      'Connecting a zone needs a provider token and is only possible in the Strix web interface.',
    input: {},
    annotations: { ...READ_ONLY, idempotentHint: true, openWorldHint: true },
    run: (_args, ctx) => checkZones(ctx.locale),
  }),

  defineTool({
    name: 'list_dns_delegations',
    area: 'proxy',
    title: 'List CNAME delegations for certificates',
    description:
      'Domains whose certificates are validated through a CNAME instead of access to their DNS provider. Each entry has the record a human ' +
      'creates once at the provider (record.name, record.value) and its state right now, asked live: ok, missing, wrong (points elsewhere), ' +
      'blocked (a TXT record is in the way), target (record fine, target unusable) or unknown, with a message saying what to do. ' +
      'An entry covers the domain and the wildcard directly below it. While at least one exists, get_proxy lists "dns_delegation" in dnsHooks; ' +
      'it is used automatically for covered domains.',
    input: {},
    annotations: { ...READ_ONLY, idempotentHint: true, openWorldHint: true },
    run: (_args, ctx) => listDelegations(ctx.locale),
  }),

  defineTool({
    name: 'check_dns_delegation',
    area: 'proxy',
    title: 'Check CNAME delegation',
    description: 'Checks one delegation (id from list_dns_delegations): whether the CNAME exists and leads to its target. Strix runs the same check before every certificate request.',
    input: { id: z.string().describe('ID from list_dns_delegations.') },
    annotations: { ...READ_ONLY, idempotentHint: true, openWorldHint: true },
    run: (args, ctx) => viewDelegationById(args.id, ctx.locale),
  }),

  defineTool({
    name: 'create_dns_delegation',
    title: 'Set up CNAME delegation',
    description:
      'Prepares certificates for a domain whose DNS provider Strix has no access to. Pass exactly one of zone (a zone from list_dns_zones that will hold ' +
      'the TXT records) or server (URL of an acme-dns server). Returns the CNAME record: tell the user to create it at the DNS provider of the domain, then use ' +
      'check_dns_delegation. Nothing changes at the provider by itself. Whoever runs the acme-dns server could have certificates issued for the domain: ' +
      `use the public one (${PUBLIC_ACME_DNS}) only if the user agrees to that.`,
    input: {
      domain: z.string().describe('Domain, e.g. "example.org". Also covers "*.example.org", not "app.example.org".'),
      zone: z.string().optional().describe('Name of a connected zone, e.g. "example.net".'),
      server: z.string().optional().describe('acme-dns server, e.g. "https://auth.example.net".'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: (args, ctx) => createDelegation(args, auditActor(ctx.actor), ctx.locale),
  }),

  defineTool({
    name: 'delete_dns_delegation',
    title: 'Remove CNAME delegation',
    description:
      'Removes a delegation (id from list_dns_delegations). Certificates validated through it can no longer be renewed. The CNAME at the provider stays until someone removes it there.',
    input: { id: z.string().describe('ID from list_dns_delegations.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (args, ctx) => removeDelegation(args.id, auditActor(ctx.actor)),
  }),

  /* ── Updates ── */

  defineTool({
    name: 'get_updates',
    title: 'Updates overview',
    description:
      'Update state of Strix and the components it ships: "strix" follows its registry tag; "haproxy" ' +
      'run in the version this Strix release bundles (tested beforehand) and never follow their own releases. ' +
      'Per component: currentVersion, latestVersion (for bundled components: the bundled version), updateAvailable ' +
      '(for "strix": a new image exists, null means unknown; for bundled components: it differs from the bundled version and Strix will align it), ' +
      'target and relation (bundled only: same, differs, newer = installed by hand and left alone, foreign = own image from .env, left alone), checkedAt and error. ' +
      'Also the recent update runs (without steps), whether one is running, and the automatic update settings. ' +
      'check=true checks first, like "check now" in the web interface; nothing is downloaded or installed.',
    input: {
      check: z.boolean().optional().describe('Ask the Strix registry and Docker before answering. Takes a few seconds. Default false.'),
    },
    annotations: { ...READ_ONLY, openWorldHint: true },
    run: async (args) => {
      const overview = args.check ? await checkUpdatesNow() : await updatesOverview();
      return { ...overview, runs: overview.runs.slice(0, 10).map(runSummary) };
    },
  }),

  defineTool({
    name: 'start_update',
    title: 'Start update',
    description:
      '"strix": installs the new Strix image and replaces the Strix container itself. THIS MCP CONNECTION BREAKS FOR ABOUT A MINUTE; ' +
      'afterwards call get_update_run, the new container closes the run when it starts and then aligns the bundled components. ' +
      'Any other component: brings it to the version bundled with this Strix, only if get_updates shows relation "differs" (409 otherwise). ' +
      '"haproxy" checks the existing configuration with the bundled version first (nothing changes if it is rejected) and replaces the container; ' +
      'the old one comes back if the new one does not start. Open connections drop. ' +
      'Only one update runs at a time (409 otherwise). Returns { runId }.',
    input: {
      component: z.enum(UPDATE_COMPONENTS as [string, ...string[]]).describe('"haproxy" or "strix".'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    run: async (args, ctx) => ({
      ...(await startComponentUpdate(args.component, auditActor(ctx.actor))),
      next: UPDATE_NEXT,
    }),
  }),

  defineTool({
    name: 'get_update_run',
    title: 'Get update run',
    description:
      'Status of an update run started by start_update: status (running, success, error), fromVersion, toVersion, steps and a text log. ' +
      `With waitSeconds (max ${MAX_WAIT_SECONDS}) the call waits until the run is finished or the time is up. ` +
      'During a "strix" update the call itself can fail while the container is replaced; wait a minute and call again.',
    input: {
      runId: z.string().describe('runId returned by start_update.'),
      waitSeconds: waitSecondsInput,
    },
    annotations: READ_ONLY,
    run: (args, ctx) => waitFor(() => getUpdateRun(args.runId, ctx.t), args.waitSeconds ?? 0),
  }),

  /* ── Sicherung ── */

  defineTool({
    name: 'get_backup',
    title: 'Backup overview',
    description:
      'Backup settings (enabled, hostPath = folder on the host, time HH:MM, keep = how many archives stay, ' +
      'encrypted = archives are encrypted with a backup passphrase and end in .tar.gz.gpg), whether backups are available ' +
      '(Strix must run in a container), whether one is running, the recent runs (without steps) and the archives in the folder after the last run. ' +
      'An archive contains the database and the HAProxy files. The backup passphrase is a secret: it can only be set, changed or removed ' +
      'in the web interface and is never returned. passphraseUnreadable = true means it has to be entered there again before backups work.',
    input: {},
    annotations: READ_ONLY,
    run: async () => {
      const overview = await backupOverview();
      return { ...overview, runs: overview.runs.map(runSummary) };
    },
  }),

  defineTool({
    name: 'update_backup_settings',
    title: 'Update backup settings',
    description:
      'Partial update of the backup settings: only the fields you send change. ' +
      'hostPath is an absolute folder on the host (not inside the container); null removes it, which stops backups. ' +
      'Lowering keep means the next backup deletes the oldest archives beyond that number. Returns the backup overview.',
    input: {
      enabled: z.boolean().optional().describe('Daily backup on or off.'),
      hostPath: z.string().nullable().optional().describe('Absolute folder on the host, e.g. "/srv/backups/strix". null: no folder.'),
      time: z.string().optional().describe('Time of the daily backup, HH:MM (24 h, server time).'),
      keep: z.number().int().optional().describe('How many archives to keep, 1 to 365.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (args, ctx) => changeBackupSettings(args, auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'start_backup',
    title: 'Start backup',
    description:
      'Writes a backup archive into the configured folder now (database and HAProxy files). Needs hostPath (get_backup). ' +
      'Old archives beyond keep are removed afterwards, as with the daily backup. Returns { runId }; poll get_backup_run.',
    input: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: async (_args, ctx) => ({
      ...(await startBackupRun(auditActor(ctx.actor))),
      next: 'Call get_backup_run with this runId and waitSeconds=50 until status is no longer "running".',
    }),
  }),

  defineTool({
    name: 'get_backup_run',
    title: 'Get backup run',
    description:
      'Status of a backup run: status, fileName, sizeBytes, steps and a text log. ' +
      `With waitSeconds (max ${MAX_WAIT_SECONDS}) the call waits until the run is finished or the time is up.`,
    input: {
      runId: z.string().describe('runId returned by start_backup.'),
      waitSeconds: waitSecondsInput,
    },
    annotations: READ_ONLY,
    run: (args, ctx) => waitFor(() => getBackupRun(args.runId, ctx.t), args.waitSeconds ?? 0),
  }),

  /* ── Abgleich zwischen Knoten ── */

  defineTool({
    name: 'get_sync',
    title: 'Node sync overview',
    description:
      'High availability: the role of this node (single, primary or replica). On a primary: the replicas with their state ' +
      '(reachable, inSync, lastSyncAt, lastError, warnings). On a replica: the primary it is bound to and when the last state arrived. ' +
      'Plus the recent sync runs (without steps). A primary pushes haproxy.cfg, certificates and error pages to its replicas after every change. ' +
      'On a replica every tool that changes targets, certificates or proxy settings is refused: change them on the primary.',
    input: {},
    annotations: READ_ONLY,
    run: async () => {
      const overview = await syncOverview();
      return { ...overview, runs: overview.runs.map(runSummary) };
    },
  }),

  defineTool({
    name: 'start_sync',
    title: 'Sync replicas now',
    description:
      'Pushes the current state of this primary node to every replica now, even if a replica already carries it. ' +
      'Only works on a primary with at least one replica (see get_sync). Role, pairing key and replicas are managed in the web interface only. ' +
      'Returns { runId }; poll get_sync_run.',
    input: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (_args, ctx) => ({
      ...(await startSyncRun(auditActor(ctx.actor))),
      next: 'Call get_sync_run with this runId and waitSeconds=50 until status is no longer "running".',
    }),
  }),

  defineTool({
    name: 'get_sync_run',
    title: 'Get sync run',
    description:
      'Status of a sync run: direction (send or receive), peers, status, steps and a text log. ' +
      `With waitSeconds (max ${MAX_WAIT_SECONDS}) the call waits until the run is finished or the time is up.`,
    input: {
      runId: z.string().describe('runId returned by start_sync, or the $id of a run from get_sync.'),
      waitSeconds: waitSecondsInput,
    },
    annotations: READ_ONLY,
    run: (args, ctx) => waitFor(() => getSyncRun(args.runId, ctx.t), args.waitSeconds ?? 0),
  }),

  /* ── Einstellungen ── */

  defineTool({
    name: 'get_settings',
    title: 'Strix settings',
    description:
      'Settings of Strix itself: publicUrl (the Strix address), exposure ("internal": every certificate via DNS-01, "public": HTTP-01), ' +
      'certificateSource ("acme" or "upload"), acmeDirectory (null: Let\'s Encrypt), acmeHttpReachable, acmeEmail, dnsWait, ' +
      'automatic updates of Strix (autoUpdate, autoUpdateTime; HAProxy comes with Strix), the SMTP account (smtpPassSet instead of the password), notification recipients and events, mailLocale. ' +
      'notifications tells whether mail is configured and how the last delivery went.',
    input: {},
    annotations: READ_ONLY,
    run: () => settingsOverview(),
  }),

  defineTool({
    name: 'update_settings',
    title: 'Update Strix settings',
    description:
      'Partial update of the Strix settings: only the fields you send change. ' +
      'Not possible here: the Strix address (moving it is a guided process in the web interface), the SMTP server and its password ' +
      '(whoever redirects the mail server receives password reset links), the return domain of sign-in providers, and the certificate source ' +
      '(use update_certificate_settings). Changing exposure changes how future certificates are requested, existing ones stay. ' +
      'A new acmeEmail is registered with the certificate authority; the result is in "acme". Example: {"notifyRecipients":["ops@example.com"]}.',
    input: {
      acmeEmail: z.string().nullable().optional().describe('Contact address for the ACME account (Let\'s Encrypt).'),
      exposure: z.enum(EXPOSURES as [string, ...string[]]).optional().describe('"internal" or "public".'),
      experimental: z
        .union([z.boolean(), z.array(z.enum(EXPERIMENTAL_FEATURES))])
        .optional()
        .describe(
          'Which experimental protection is available. Replaces the list: "patterns" (shield.probes, shield.ban), "behaviour" (shield.guard), "lists" (shield.lists, shield.checks), "bot" (shield.bot, botCheck of targets; shield.checks needs it too). ' +
            'What you leave out is taken out of HAProxy at once, its settings are kept until it is back on. true: all, false or []: none. Starts a proxy run when needed (runId).'
        ),
      enterprise: z
        .union([z.boolean(), z.array(z.enum(ENTERPRISE_FEATURES))])
        .optional()
        .describe(
          'Which enterprise features the web interface shows. Replaces the list; true: all, false or []: none. Only hides and shows: nothing is switched off, a feature that is set up stays visible, and API and MCP can always use all of them.'
        ),
      autoUpdate: z
        .boolean()
        .optional()
        .describe('Whether Strix updates itself once a day at autoUpdateTime. HAProxy comes with Strix and has no switch.'),
      autoUpdateTime: z.string().optional().describe('Time for the automatic update, HH:MM. Differing bundled components are also aligned then.'),
      mailFrom: z.string().nullable().optional().describe('Sender address of notification mails.'),
      notifyRecipients: z.array(z.string()).optional().describe('Replace the list of recipients (max 20 addresses).'),
      notifyEvents: z
        .object(Object.fromEntries(NOTIFICATION_EVENT_TYPES.map((type) => [type, z.boolean().optional()])))
        .optional()
        .describe('Switch single notification events on or off; events not listed keep their state.'),
      mailLocale: z.enum(LOCALES as [string, ...string[]]).optional().describe('Language of notification mails.'),
      dnsWait: z
        .number()
        .int()
        .optional()
        .describe('Seconds to wait after setting the DNS-01 record when the hook is dns_nsupdate or dns_infoblox (5 to 900).'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: (args, ctx) => changeSettings(readServiceSettingsInput(args), auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'update_certificate_settings',
    title: 'Update certificate source',
    description:
      'Where certificates come from: source "acme" (Strix requests them) or "upload" (only uploaded certificates, Strix never requests one). ' +
      'acmeDirectory: URL of an own ACME server, empty or null for Let\'s Encrypt; a new server gets an account registered first, ' +
      'and nothing is saved if that fails. httpReachable: the ACME server reaches Strix on port 80, so HTTP-01 works even for an internal installation. ' +
      'External Account Binding keys are not accepted here (they are secrets): set those in the web interface.',
    input: {
      source: z.enum(CERTIFICATE_SOURCES as [string, ...string[]]).describe('"acme" or "upload".'),
      acmeDirectory: z
        .string()
        .nullable()
        .optional()
        .describe('ACME directory URL, e.g. "https://acme.internal/directory". Omit or null: Let\'s Encrypt.'),
      httpReachable: z.boolean().optional().describe('Only with an own acmeDirectory. Default false.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    run: (args, ctx) => changeCertificateSettings(args, auditActor(ctx.actor), { allowEab: false }),
  }),

  defineTool({
    name: 'send_test_mail',
    title: 'Send test mail',
    description:
      'Sends a test mail through the stored SMTP account to one address. Limited to 5 per 10 minutes. ' +
      'A rejection by the mail server is not an error of this tool: the result has sent=false and the server message.',
    input: { to: z.string().describe('Recipient address.') },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    run: (args, ctx) => sendTestMailAs(args.to, auditActor(ctx.actor), null),
  }),

  defineTool({
    name: 'check_address',
    title: 'Check Strix address',
    description:
      'Checks whether a domain could become the address of Strix: where it resolves, which DNS zone it is in, whether a certificate covers it ' +
      'and how one would be issued. Read-only. The move itself is only possible in the web interface: it changes the address this MCP server ' +
      'is reached through and deletes all passkeys.',
    input: { domain: z.string().describe('Domain, e.g. "strix.example.com".') },
    annotations: { ...READ_ONLY, openWorldHint: true },
    run: (args) => checkAddressMove(args.domain),
  }),

  /* ── HAProxy, Zertifikate, Grundkonfiguration, Fehlerseiten ── */

  defineTool({
    name: 'get_haproxy_container',
    title: 'HAProxy container',
    description:
      'State of the HAProxy container (running, restarts, image, version). logs=true adds its last 200 lines of output ' +
      '(startup errors, configuration warnings), not the access log; that is get_haproxy_log.',
    input: { logs: z.boolean().optional().describe('Include the last 200 lines of container output. Default false.') },
    annotations: READ_ONLY,
    run: (args) => haproxyContainer({ logs: args.logs === true }),
  }),

  defineTool({
    name: 'restart_haproxy',
    title: 'Restart HAProxy',
    description:
      'Restarts the HAProxy container (also starts it if it is stopped) and returns its state two seconds later. ' +
      'All open connections drop. Not needed after a configuration change: every write tool reloads HAProxy itself. ' +
      'Use it when HAProxy is down or hangs.',
    input: {},
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (_args, ctx) => restartHaproxy(auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'get_haproxy_log',
    title: 'HAProxy log',
    description:
      'The last lines of the HAProxy log (requests and system messages), parsed. ' +
      'Without filter and query: exactly the last "lines" lines. With a filter or query: a fixed window of recent lines is searched ' +
      '(window, scanned and matched say how much). exists=false or a follower that is not connected means there is no log, not "no traffic".',
    input: {
      lines: z.number().int().min(1).max(2000).optional().describe('How many entries to return, up to 2000. Default 200.'),
      filter: z.enum(LOG_FILTERS).optional().describe('all, requests, 2xx, 3xx, 4xx, 5xx, system or problems. Default all.'),
      query: z.string().optional().describe('Case-insensitive text search, e.g. a domain or an IP.'),
    },
    annotations: READ_ONLY,
    run: (args) => readHaproxyLog({ lines: args.lines ?? null, filter: args.filter ?? null, q: args.query ?? null }),
  }),

  defineTool({
    name: 'list_rejections',
    title: 'Rejected requests',
    description:
      'Who was turned away in the last 24 hours and why: total, number of addresses, requests per hour, reasons, and one group per client address and reason ' +
      '(blocked address or country, public blocklist, VPN or data center, attack pattern, temporary ban, rate limit, bot check, only for certain addresses), ' +
      'with the matching part, the requested pages, count and last time. banned: addresses temporarily banned right now (null: no such rule). ' +
      'complete=false: the log does not reach back 24 hours, counting starts at since. scanned=0: there is no log to evaluate, so whether anybody was rejected is unknown. truncated=true: the figures are minimum values. ' +
      'The reason is derived from the current settings. ' +
      'Not included: unknown domains, sign-in prompts, errors of the application itself. ' +
      'To let someone through, use update_proxy_settings (shield.addFreeIps, shield.addFreePaths, removeBlockedIps, removeBlockedCountries).',
    input: {},
    annotations: READ_ONLY,
    run: () => readRejections(),
  }),

  defineTool({
    name: 'list_visitor_origins',
    title: 'Where visitors come from',
    description:
      'Visitors of the last 24 hours grouped by what stands behind their address: search (verified search engines), relay (iCloud Private Relay), ' +
      'tor, vpn (known VPN providers), hosting (data centers and clouds), local (own network), other (on no list, usually an ordinary connection). ' +
      'Every address counts once. Per group: addresses, requests, refused (rejected by HAProxy) and the eight busiest addresses with country and network operator. ' +
      'missing: lists not fetched yet, their visitors are counted under other. scanned=0: there is no log, so who visited is unknown. ' +
      'Check this before blocking or checking "vpn", "hosting" or "tor" with update_proxy_settings (shield.lists, shield.checks).',
    input: {},
    annotations: READ_ONLY,
    run: () => readOrigins(),
  }),

  defineTool({
    name: 'list_audit_log',
    title: 'Audit log',
    description:
      'The Strix audit log: who did what and when (sign-ins, changes to targets, certificates, DNS, backups, updates, settings, API keys). ' +
      'Each entry: id, timestamp (UTC), action (e.g. "login_failed"), area, actorType (user, service = API key, system), actor, resource, details, ip, outcome. ' +
      'Default: newest first; pass the returned cursor as "before" for older entries. ' +
      'To collect everything without gaps, pass "after" (or order "asc"): entries then come oldest first and end about two seconds before now; ' +
      'pass the returned cursor as "after" on the next call. more=true means there is another page. ' +
      'Details are stored in German. Retention and forwarding to a SIEM can only be changed in the Strix web interface.',
    input: {
      from: z.string().optional().describe('Only entries at or after this time, ISO 8601, e.g. "2026-11-26T00:00:00Z".'),
      to: z.string().optional().describe('Only entries at or before this time, ISO 8601.'),
      actor: z.enum(AUDIT_ACTOR_TYPES).optional().describe('user, service (API key) or system (scheduler).'),
      area: z.enum(AUDIT_AREAS).optional().describe('Only actions of one area.'),
      query: z.string().optional().describe('Case-insensitive text search in actor, action, resource, details and IP.'),
      limit: z.number().int().min(1).max(AUDIT_PAGE_MAX).optional().describe('Entries per call, up to 1000. Default 50.'),
      before: z.string().optional().describe('Cursor of a previous call: entries older than it (newest first).'),
      after: z.string().optional().describe('Cursor of a previous call: entries newer than it (oldest first).'),
      order: z.enum(['asc', 'desc']).optional().describe('asc: oldest first. desc: newest first (default).'),
    },
    annotations: READ_ONLY,
    run: (args) =>
      readAuditLog(
        readAuditQuery({
          from: args.from,
          to: args.to,
          actor: args.actor,
          area: args.area,
          q: args.query,
          limit: args.limit,
          before: args.before,
          after: args.after,
          order: args.order,
        })
      ),
  }),

  defineTool({
    name: 'delete_certificate',
    area: 'proxy',
    title: 'Delete certificate',
    description:
      'Removes a certificate issued by Strix (by its mainDomain from list_certificates): Strix forgets it, a deployed PEM file is deleted ' +
      'and HAProxy reloads. Refused while a target still uses it or one of its domains is covered by it. ' +
      'Meant for leftovers: usedBy empty, or a request that was never issued. Uploaded certificates can only be removed in the web interface.',
    input: { mainDomain: z.string().describe('Main domain of the certificate, e.g. "*.example.com" or "old.example.com".') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (args, ctx) => removeCertificate({ domain: args.mainDomain }, auditActor(ctx.actor), { allowUploaded: false }),
  }),

  defineTool({
    name: 'reissue_certificate',
    area: 'proxy',
    title: 'Retry certificate request',
    description:
      'Requests a certificate again that Strix knows but that was never issued (createdAt null in list_certificates), ' +
      'typically a wildcard whose DNS challenge failed during setup. Only with its own domains; issued certificates are renewed by Strix itself (409). ' +
      'Returns { runId }; poll get_run, issuing can take up to 20 minutes with a slow DNS provider.',
    input: {
      mainDomain: z.string().describe('Main domain of the pending request.'),
      dnsHook: z.string().optional().describe('DNS provider (from get_proxy dnsHooks). Only needed when more than one is set up.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    run: async (args, ctx) => started(await reissueCertificate(args, ctx.actor)),
  }),

  defineTool({
    name: 'list_certificate_authorities',
    area: 'proxy',
    title: 'List certificate authorities',
    description:
      'Certificate authorities stored for checking upstream certificates (backendTls "ca:<name>"): name, file, their certificates ' +
      '(subject, issuer, notAfter, SHA-256 fingerprint), daysLeft until the earliest expiry, crl (revocation list with nextUpdate and number of revoked certificates) and usedBy ' +
      '(target IDs, checks says for what: "target" upstream certificate, "visitors" client certificates). ' +
      'These are trust anchors for upstreams with a certificate from an internal CA and for client certificates, not certificates served to visitors (see list_certificates).',
    input: {},
    annotations: READ_ONLY,
    run: (_args, ctx) => listCertificateAuthorities(ctx.t),
  }),

  defineTool({
    name: 'upload_certificate_authority',
    area: 'proxy',
    title: 'Store certificate authority',
    description:
      'Stores the certificate of a certificate authority (PEM, one certificate or a bundle of root and intermediates) under a name, ' +
      'so targets can check their upstream certificate against it with backendTls "ca:<name>" or the certificates of visitors with clientCert. Only certificates: a private key is rejected. ' +
      'Rejected as well: expired certificates and a server certificate that is neither a CA nor self-signed. ' +
      'Without replace an existing name is not overwritten (409). With replace=true the file of an existing authority is exchanged; ' +
      'if a target uses it, HAProxy is checked and reloaded (reloaded=true) and upstreams whose certificate the new file no longer confirms answer 503. ' +
      'Synchronous, no run. Returns name, certificates, notAfter, reloaded, usedBy, warnings.',
    input: {
      name: z.string().describe('Lowercase letters, digits and hyphens, up to 40 characters, e.g. "intern-root". It becomes the file name and stays.'),
      certificate: z.string().optional().describe('PEM text starting with -----BEGIN CERTIFICATE-----. Several certificates one after another are a bundle. Leave it out together with replace=true to exchange only the crl.'),
      crl: z
        .string()
        .nullable()
        .optional()
        .describe('Certificate revocation list(s) for client certificates (clientCert), PEM or base64 DER, signed by this authority and still valid. Every CA certificate of the file needs one. null with replace=true removes it. Replace it before crl.info.nextUpdate: an expired list makes HAProxy reject every client certificate.'),
      replace: z.boolean().optional().describe('true: exchange the file of an authority that already exists under this name.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (args, ctx) => saveCertificateAuthority(args, auditActor(ctx.actor), ctx.t),
  }),

  defineTool({
    name: 'delete_certificate_authority',
    area: 'proxy',
    title: 'Remove certificate authority',
    description:
      'Removes a stored certificate authority by name. Refused (409) while a target still checks against it (usedBy in list_certificate_authorities) ' +
      'or haproxy.cfg mentions its file anywhere: switch those targets to another backendTls first.',
    input: { name: z.string().describe('Name from list_certificate_authorities.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (args, ctx) => removeCertificateAuthority(args.name, auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'get_base_config_diff',
    title: 'Base configuration check',
    description:
      'Compares haproxy.cfg with the base configuration Strix would write today (global and defaults sections, TLS, headers, timeouts). ' +
      'Each difference has an id, a section, missing or changed, and the lines. Nothing is changed. Apply selected ones with apply_base_config. ' +
      'settings lists the adjustable values with their recommendation (timeouts in seconds, tlsMin); change them with update_base_settings.',
    input: {},
    annotations: READ_ONLY,
    run: async (_args, ctx) => (await readBaseConfigRows(ctx.t, ctx.locale))[0] ?? null,
  }),

  defineTool({
    name: 'apply_base_config',
    title: 'Apply base configuration',
    description:
      'Applies selected differences from get_base_config_diff by their id. Runs synchronously: rewrites haproxy.cfg, haproxy -c, reload. ' +
      'If an id no longer exists (the file changed meanwhile), nothing is written. Returns the steps and the new diff.',
    input: { ids: z.array(z.string()).min(1).max(200).describe('ids from get_base_config_diff.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (args, ctx) => applyBaseConfig({ ids: args.ids }, auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'update_base_settings',
    title: 'Adjust base configuration',
    description:
      'Sets single values of the base configuration, which apply to EVERY target at once. The recommended values are best practice: ' +
      'only change one when there is a concrete problem and the user asked for it. Timeouts in whole seconds. ' +
      'Omitted values stay. Runs synchronously: haproxy -c, reload. Returns the steps and the new state.',
    input: {
      connect: z.number().int().optional().describe('Connecting to a target (recommended 5).'),
      server: z.number().int().optional().describe('Waiting for the response of a target (recommended 50).'),
      client: z.number().int().optional().describe('Silence of the visitor (recommended 50).'),
      request: z.number().int().optional().describe('Receiving a complete request (recommended 10).'),
      keepAlive: z.number().int().optional().describe('Pause between two requests (recommended 10).'),
      queue: z.number().int().optional().describe('Waiting while all targets are busy (recommended 30).'),
      tunnel: z.number().int().optional().describe('Idle WebSocket connections (recommended 3600).'),
      clientFin: z.number().int().optional().describe('Half-closed connections (recommended 30).'),
      hardStop: z.number().int().optional().describe('Old process after a reload (recommended 3600).'),
      tlsMin: z.enum(['TLSv1.2', 'TLSv1.3']).optional().describe('Oldest TLS version (recommended TLSv1.2).'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (args, ctx) => changeBaseSettings({ values: args }, auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'list_config_versions',
    title: 'Configuration versions',
    description:
      'The stored versions of haproxy.cfg, newest first (at most 50, one per distinct content). Each has an id, savedAt, cause ' +
      '(the run action, or base-config, sync, manual = edited outside Strix, initial = state before the first version), by, subject, runId and sha256. ' +
      'current=true is what haproxy.cfg contains now. changedOutside=true: the file was edited by hand since the newest version. The text itself is never returned.',
    input: {},
    annotations: READ_ONLY,
    run: () => listConfigVersions(),
  }),

  defineTool({
    name: 'get_config_version_diff',
    title: 'Compare configuration version',
    description:
      'Line diff from the current haproxy.cfg to a stored version, i.e. what restore_config_version would do: added lines come back, removed lines disappear. ' +
      'Password hashes, keys and tokens are masked as ***; a changed secret shows as a removed and an added line that look alike.',
    input: { id: z.string().describe('id from list_config_versions.') },
    annotations: READ_ONLY,
    run: (args) => getConfigVersionDiff(args.id),
  }),

  defineTool({
    name: 'restore_config_version',
    title: 'Restore configuration version',
    description:
      'Replaces the whole haproxy.cfg with a stored version: every target, forward, scope and setting changed since then is undone. ' +
      'Look at get_config_version_diff first and only restore when asked to. The current state stays available as a version. ' +
      'Refused with a reason, without any change, when a certificate, certificate authority or error page it needs is gone, ' +
      'or when Strix itself would no longer be reachable. DNS records and certificates are not restored. ' +
      'Side effects: rewrites haproxy.cfg and reloads HAProxy. Returns { runId }; poll get_run.',
    input: { id: z.string().describe('id from list_config_versions.'), confirmProxyProtocol },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: async (args, ctx) => started(await startConfigRestore(args.id, ctx.actor, args.confirmProxyProtocol === true)),
  }),

  defineTool({
    name: 'get_error_pages',
    title: 'Error pages',
    description:
      'The error pages HAProxy serves (errorfile entries in haproxy.cfg) and the password prompt pages, each with its state compared ' +
      'to the design stored in Strix. The design itself is edited only in the web interface.',
    input: {},
    annotations: READ_ONLY,
    run: async (_args, ctx) => (await readErrorPageRows(ctx.t, ctx.locale))[0] ?? null,
  }),

  defineTool({
    name: 'redeploy_error_pages',
    title: 'Redeploy error pages',
    description:
      'Rewrites every error page and password prompt page in the stored design, then haproxy -c and reload. ' +
      'Pages edited by hand on the server are overwritten. Runs synchronously and returns the steps.',
    input: {},
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (_args, ctx) => redeployErrorPages({}, auditActor(ctx.actor)),
  }),

  /* ── GeoIP ── */

  defineTool({
    name: 'get_geoip',
    title: 'GeoIP table',
    description:
      'The country table used for country statistics and blockedCountries: version, origin (bundled, fetched or uploaded), ' +
      'number of IPv4 and IPv6 ranges, autoRefresh and the last fetch attempt. operators: the table of network operators (AS number and name), null without one.',
    input: {},
    annotations: READ_ONLY,
    run: () => geoipOverview(),
  }),

  defineTool({
    name: 'refresh_geoip',
    title: 'Refresh GeoIP table',
    description:
      'Fetches the current country and network operator tables from db-ip.com now and waits for it (seconds). changed=false: it was already current. ' +
      'Fails with 502 when db-ip.com does not deliver; the existing table stays.',
    input: {},
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    run: (_args, ctx) => refreshGeoipNow(auditActor(ctx.actor)),
  }),

  defineTool({
    name: 'set_geoip_auto_refresh',
    title: 'GeoIP automatic refresh',
    description: 'Turns the daily automatic refresh of the country table on or off. Returns the GeoIP overview.',
    input: { autoRefresh: z.boolean().describe('true: fetch once a day.') },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (args, ctx) => changeGeoipAutoRefresh(args.autoRefresh, auditActor(ctx.actor)),
  }),
];
