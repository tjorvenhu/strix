/** Das Captive Portal einrichten, ansehen und ändern: für Oberfläche, interne API und MCP. */

import { ApiError } from '../api';
import { logAudit } from '../audit';
import { localServer } from '../helpers';
import { createServiceRun, deleteServiceRun, updateServiceRun, type ServiceRunStarted } from '../haproxy/api-actions';
import { scopeSlug, type HaproxyService } from '../haproxy/config';
import { CERTIFICATE_RUN_MS } from '../dns/records';
import { familyHosts } from '../haproxy/portal';
import { probeProxy, type ProxyProbe } from '../haproxy/provision';
import { surfaceTarget } from '../haproxy/protected';
import { waitForRun, type HaproxyActor } from '../haproxy/runner';
import { streamLabel } from '../haproxy/streams';
import { msg } from '../i18n/translate';
import { getSettings, updateSettings } from '../settings';
import { listenPort, normalizeSetupDomain, SETUP_SCOPE, validateSetupDomain } from '../setup/rules';
import type { PortalGrant } from '../types';
import { applyAccessPlan, portalCandidates, readAccessPlan, type PortalCandidate } from './access';
import { activeAddresses, endGrant, listGrants } from './grants';
import { ensurePortalRecords, readPortalNames, removePortalRecords, type PortalNames } from './names';
import { syncPortal } from './sync';

export interface PortalEntryView {
  id: string;
  kind: 'service' | 'stream';
  name: string;
  scopeSlug: string | null;
  users: string[];
  groups: string[];
  /** Ohne Portal ist der Eintrag ganz zu: es gibt keine feste Adresse und keine Anmeldung daneben. */
  only: boolean;
}

export interface PortalGrantView {
  id: string;
  email: string;
  provider: string | null;
  since: string;
  addresses: PortalGrant['addresses'];
}

export interface PortalOverview {
  /** `null`: nicht eingerichtet. */
  page: { id: string; domain: string; paused: boolean; hosts: string[]; editable: boolean } | null;
  minutes: number;
  /** Was über das Portal erreichbar ist. */
  entries: PortalEntryView[];
  /** Was es noch werden kann. */
  candidates: PortalCandidate[];
  /** Wer gerade freigeschaltet ist, die neuesten zuerst. */
  grants: PortalGrantView[];
}

async function readProbe(): Promise<ProxyProbe> {
  const probe = await probeProxy(localServer());
  if (!probe.configReadable) throw new ApiError(msg('Die HAProxy-Konfiguration ist nicht lesbar.'), 502);
  return probe;
}

const pageOf = (probe: ProxyProbe): HaproxyService | null => probe.services.find((service) => service.portalPage) ?? null;

async function requirePage(): Promise<HaproxyService> {
  const page = pageOf(await readProbe());
  if (!page) throw new ApiError(msg('Das Captive Portal ist nicht eingerichtet.'), 404);
  return page;
}

function entriesOf({ services, streams }: ProxyProbe): PortalEntryView[] {
  return [
    ...services.flatMap(({ id, scope, portal, domains, allowedIps, bypassIps, openPaths, userLock, passwordLock }): PortalEntryView[] =>
      portal
        ? [{ id, kind: 'service', name: domains[0], scopeSlug: scope && scopeSlug(scope), ...portal, only: !userLock && !passwordLock && allowedIps.length + bypassIps.length + openPaths.length === 0 }]
        : []
    ),
    ...streams.flatMap((stream): PortalEntryView[] =>
      stream.portal
        ? [{ id: stream.id, kind: 'stream', name: streamLabel(stream), scopeSlug: stream.scope && scopeSlug(stream.scope), ...stream.portal, only: stream.allowedSources.length === 0 }]
        : []
    ),
  ];
}

const candidatesOf = (probe: ProxyProbe, publicUrl: string | null): PortalCandidate[] =>
  portalCandidates(probe, surfaceTarget(probe.services, { publicUrl })?.serviceId ?? null);

export async function portalOverview(): Promise<PortalOverview> {
  const [probe, settings, grants] = await Promise.all([readProbe(), getSettings(), listGrants()]);
  const page = pageOf(probe);
  return {
    page: page && {
      id: page.id,
      domain: page.domains[0],
      paused: page.paused,
      hosts: Object.values(familyHosts(page.domains)),
      editable: page.editable,
    },
    minutes: settings.portalMinutes,
    entries: entriesOf(probe),
    candidates: candidatesOf(probe, settings.publicUrl),
    grants: grants
      .map((grant) => ({ id: grant.$id, email: grant.email, provider: grant.provider, since: grant.since, addresses: activeAddresses(grant) }))
      .filter((grant) => grant.addresses.length > 0)
      .sort((a, b) => b.since.localeCompare(a.since)),
  };
}

export const portalNames = async (): Promise<PortalNames> => readPortalNames((await requirePage()).domains);

/** Die Domain aus einem Request-Rumpf. Zertifikat und DNS-Eintrag wie beim Anlegen eines Ziels. */
function readTarget(body: Record<string, unknown>): Record<string, unknown> {
  const domain = normalizeSetupDomain(String(body.domain ?? ''));
  const invalid = validateSetupDomain(domain);
  if (invalid) throw new ApiError(invalid);
  return { domains: [domain], dnsHook: body.dnsHook, dnsDomains: body.dnsDomains };
}

async function auditChange(actor: HaproxyActor, details: string): Promise<void> {
  await logAudit({ userId: actor.userId, userEmail: actor.email, action: 'portal_updated', resource: 'portal', details, ip: actor.ip ?? undefined });
}

async function setMinutes(minutes: unknown, actor: HaproxyActor): Promise<void> {
  const before = (await getSettings()).portalMinutes;
  const { portalMinutes } = await updateSettings({ portalMinutes: minutes as number });
  if (before !== portalMinutes) await auditChange(actor, `Dauer einer Freischaltung: ${before} auf ${portalMinutes} Minuten`);
}

/** Wenn die Seite steht: die Namen für IPv4 und IPv6. Scheitert das, läuft das Portal mit einer Adresse, und die Seite in Strix sagt es. */
function extendWhenDone(runId: string, actor: HaproxyActor): void {
  void waitForRun(runId, CERTIFICATE_RUN_MS)
    .then(async (run) => {
      if (run.status !== 'success') return;
      const names = await portalNames();
      if (names.state === 'missing' && names.managed) await extendPortal(actor);
    })
    .catch((err: unknown) => console.error('[portal] Namen für IPv4 und IPv6 nicht eingerichtet:', err instanceof Error ? err.message : err));
}

/** Mit `entries` ist gleich ausgewählt, was darüber erreichbar ist. Eingetragen wird es, wenn die Seite steht: vorher käme niemand hinein. */
export async function createPortal(body: Record<string, unknown>, actor: HaproxyActor): Promise<ServiceRunStarted> {
  const plan = await readAccessPlan(body, candidatesOf(await readProbe(), (await getSettings()).publicUrl));
  const started = await createServiceRun(
    { ...readTarget(body), scope: SETUP_SCOPE, servers: [{ target: `127.0.0.1:${listenPort(process.env.PORT)}` }], portalPage: true },
    actor
  );
  if (body.minutes !== undefined) await setMinutes(body.minutes, actor);
  if (plan) {
    void waitForRun(started.runId, CERTIFICATE_RUN_MS)
      .then((run) => (run.status === 'success' ? applyAccessPlan(plan, actor) : undefined))
      .catch((err: unknown) => console.error('[portal] Auswahl der Ziele nicht eingetragen:', err instanceof Error ? err.message : err));
  }
  extendWhenDone(started.runId, actor);
  return started;
}

/**
 * Dauer, Domain, ein und aus, und mit `entries` weitere Ziele. Was fehlt, bleibt. Ausschalten pausiert das Ziel der Seite: alle
 * Freischaltungen enden (`syncPortal`), Zertifikat und DNS-Einträge bleiben fürs Wiedereinschalten.
 */
export async function updatePortal(body: Record<string, unknown>, actor: HaproxyActor): Promise<{ runId: string | null; accessRunIds?: string[] }> {
  const probe = await readProbe();
  const page = pageOf(probe) ?? (await requirePage());
  const plan = await readAccessPlan(body, candidatesOf(probe, (await getSettings()).publicUrl));
  if (body.minutes !== undefined) await setMinutes(body.minutes, actor);
  const moves = body.domain !== undefined && normalizeSetupDomain(String(body.domain)) !== page.domains[0];
  const change = {
    ...(moves ? readTarget(body) : {}),
    ...(typeof body.on === 'boolean' && body.on === page.paused ? { paused: !body.on } : {}),
  };
  const accessRunIds = plan ? await applyAccessPlan(plan, actor) : undefined;
  if (Object.keys(change).length === 0) return { runId: null, ...(accessRunIds ? { accessRunIds } : {}) };
  const { runId } = await updateServiceRun(page.id, change, actor);
  if (moves) {
    void waitForRun(runId, CERTIFICATE_RUN_MS).then((run) => (run.status === 'success' ? removePortalRecords(page.domains) : undefined)).catch(() => undefined);
    extendWhenDone(runId, actor);
  }
  return { runId, ...(accessRunIds ? { accessRunIds } : {}) };
}

/** Die Namen für IPv4 und IPv6 an die Seite hängen: Einträge, Zertifikat, Domains. */
export async function extendPortal(actor: HaproxyActor): Promise<{ runId: string | null }> {
  const page = await requirePage();
  const names = await readPortalNames(page.domains);
  if (names.state !== 'missing') return { runId: null };
  await ensurePortalRecords(page.domains, names);
  const domains = [page.domains[0], ...names.records.map((record) => record.host)];
  if (domains.every((domain) => page.domains.includes(domain))) return { runId: null };
  const { runId } = await updateServiceRun(page.id, { domains }, actor);
  return { runId };
}

export async function removePortal(actor: HaproxyActor): Promise<ServiceRunStarted> {
  const page = await requirePage();
  const started = await deleteServiceRun(page.id, { removeDns: true }, actor);
  void waitForRun(started.runId, CERTIFICATE_RUN_MS)
    .then((run) => (run.status === 'success' ? removePortalRecords(page.domains) : undefined))
    .catch((err: unknown) => console.error('[portal] DNS-Einträge nicht entfernt:', err instanceof Error ? err.message : err));
  return started;
}

/** Freischaltungen entfernen, eine oder alle. Laufende TCP-Verbindungen dieser Adressen werden getrennt. */
export async function removeGrants(id: string | null, actor: HaproxyActor): Promise<{ removed: number }> {
  const ids = id === null ? (await listGrants()).map((grant) => grant.$id) : [id];
  const removed = (await Promise.all(ids.map(endGrant))).filter((grant) => grant !== null);
  if (removed.length === 0) return { removed: 0 };
  await syncPortal();
  await Promise.all(
    removed.map((grant) =>
      logAudit({
        userId: actor.userId,
        userEmail: actor.email,
        action: 'portal_removed',
        resource: 'portal',
        resourceId: grant.$id,
        ip: actor.ip ?? undefined,
        details: `Freischaltung von ${grant.email} entfernt: ${grant.addresses.map((entry) => entry.address).join(', ')}`,
      })
    )
  );
  return { removed: removed.length };
}
