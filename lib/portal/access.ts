/**
 * Auf einmal auswählen, was über das Captive Portal erreichbar ist und für wen: beim Einrichten und danach
 * unter „Darüber erreichbar“. Geschrieben wird je Eintrag dasselbe wie im Dialog des Ziels (`portalUsers`,
 * `portalGroups`), dort ändert man es auch wieder.
 */

import { ApiError } from '../api';
import { updateServiceRun, updateStreamRun, withUserIds } from '../haproxy/api-actions';
import { asList } from '../haproxy/blocks';
import { isValidPortalAccess } from '../haproxy/portal';
import type { ProxyProbe } from '../haproxy/provision';
import type { HaproxyActor } from '../haproxy/runner';
import { isOpenToAll, streamLabel } from '../haproxy/streams';
import { msg } from '../i18n/translate';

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

/** Je Eintrag ein Vorgang, sie laufen nacheinander. */
export async function applyAccessPlan({ entries, portalUsers, portalGroups }: AccessPlan, actor: HaproxyActor): Promise<string[]> {
  const runs: string[] = [];
  for (const { id, kind } of entries) {
    const change = { portalUsers, portalGroups };
    const { runId } = kind === 'stream' ? await updateStreamRun(id, change, actor) : await updateServiceRun(id, change, actor);
    runs.push(runId);
  }
  return runs;
}
