/**
 * Auf einmal auswählen, was über das Captive Portal erreichbar ist und für wen: beim Einrichten und danach
 * unter „Darüber erreichbar“. Geschrieben wird je Eintrag dasselbe wie im Dialog des Ziels (`portalUsers`,
 * `portalGroups`), dort ändert man es auch wieder.
 */

import { ApiError } from '../api';
import { logAudit } from '../audit';
import { createDocument } from '../db';
import { localServer } from '../helpers';
import { updateServiceRun, updateStreamRun, withUserIds } from '../haproxy/api-actions';
import { asList } from '../haproxy/blocks';
import { isValidPortalAccess } from '../haproxy/portal';
import type { ProxyProbe } from '../haproxy/provision';
import type { HaproxyActor } from '../haproxy/runner';
import { isOpenToAll, streamLabel } from '../haproxy/streams';
import { msg } from '../i18n/translate';
import { notify } from '../notifications';
import { COLLECTIONS, type HaproxyRun } from '../types';

/** Ein Ziel, das noch nicht über das Portal erreichbar ist und es sein könnte. */
export interface PortalCandidate {
  id: string;
  kind: 'service' | 'stream';
  name: string;
  /** Bisher kommt jeder hinein. Mit dem Portal ist es für alle anderen zu. */
  open: boolean;
}

/** Eine Website ohne Sperre ist ohnehin offen. Die Seiten von Strix selbst gehören nicht hierher. */
export function portalCandidates({ services, streams }: Pick<ProxyProbe, 'services' | 'streams'>, surfaceId: string | null): PortalCandidate[] {
  return [
    ...streams
      .filter((stream) => stream.editable && !stream.portal)
      .map((stream): PortalCandidate => ({ id: stream.id, kind: 'stream', name: streamLabel(stream), open: isOpenToAll(stream) })),
    ...services
      .filter((service) => service.editable && !service.portal && !service.portalPage && !service.redirect && service.lockedDomains.length > 0 && service.id !== surfaceId)
      .map((service): PortalCandidate => ({ id: service.id, kind: 'service', name: service.lockedDomains[0], open: false })),
  ];
}

export interface AccessPlan {
  entries: PortalCandidate[];
  portalUsers: string[];
  portalGroups: string[];
}

/** Aus einem Request-Rumpf. `null`: es ist nichts ausgewählt. Geprüft wird alles, bevor etwas geschrieben wird. */
export async function readAccessPlan(body: Record<string, unknown>, candidates: readonly PortalCandidate[]): Promise<AccessPlan | null> {
  const ids = [...new Set(asList(body.entries))];
  if (ids.length === 0) return null;
  const entries = ids.map((id) => {
    const entry = candidates.find((candidate) => candidate.id === id);
    if (!entry) throw new ApiError(msg('„{id}“ lässt sich nicht für das Captive Portal auswählen. Das geht mit TCP-Weiterleitungen und gesperrten Websites, die es noch nicht sind.', { id }), 409);
    return entry;
  });
  const { portalUsers, portalGroups } = await withUserIds({ portalUsers: asList(body.users), portalGroups: asList(body.groups) });
  const chosen = { users: portalUsers as string[], groups: portalGroups as string[] };
  if (!isValidPortalAccess(chosen)) throw new ApiError(msg('Wählen Sie aus, wer über das Captive Portal durchkommt.'));
  return { entries, portalUsers: chosen.users, portalGroups: chosen.groups };
}

/**
 * Ein Eintrag, dessen Vorgang gar nicht erst entstand. Er steht als gescheitert unter „Vorgänge“, im
 * Protokoll und in den Benachrichtigungen: beim Einrichten wartet niemand mehr auf eine Antwort.
 */
async function recordRefused({ id, kind, name }: PortalCandidate, reason: string, actor: HaproxyActor): Promise<string> {
  const { $id: serverId, name: serverName } = localServer();
  const action = kind === 'stream' ? 'stream-update' : 'update';
  const now = new Date().toISOString();
  const run = await createDocument<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, {
    serverId,
    serverName,
    action,
    serviceId: id,
    renamedTo: null,
    domains: name,
    targets: null,
    status: 'error',
    phase: 'done',
    startedAt: now,
    completedAt: now,
    duration: 0,
    steps: null,
    error: reason,
    triggeredBy: actor.email,
    triggeredByTokenId: actor.userId.startsWith('service:') ? actor.userId.slice('service:'.length) : null,
  });
  await logAudit({
    userId: actor.userId,
    userEmail: actor.email,
    action: kind === 'stream' ? 'haproxy_stream_failed' : 'haproxy_service_failed',
    resource: 'server',
    resourceId: serverId,
    details: `${name}: nicht über das Captive Portal erreichbar, ${reason}`,
    ip: actor.ip ?? undefined,
  });
  void notify({ type: 'run_failed', action, entry: id, addresses: name, error: reason, triggeredBy: actor.email });
  return run.$id;
}

/** Je Eintrag ein Vorgang, sie laufen nacheinander. Scheitert einer, kommen die übrigen trotzdem. */
export async function applyAccessPlan({ entries, portalUsers, portalGroups }: AccessPlan, actor: HaproxyActor): Promise<string[]> {
  const runs: string[] = [];
  for (const entry of entries) {
    const change = { portalUsers, portalGroups };
    const started = (entry.kind === 'stream' ? updateStreamRun : updateServiceRun)(entry.id, change, actor);
    runs.push(
      await started.then(
        ({ runId }) => runId,
        (err: unknown) => recordRefused(entry, err instanceof Error ? err.message : String(err), actor)
      )
    );
  }
  return runs;
}
