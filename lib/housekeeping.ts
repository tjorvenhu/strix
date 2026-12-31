/**
 * Was der Scheduler täglich wegräumt: Statistik, Historie, Protokoll, Sitzungen,
 * liegengebliebene Container.
 *
 * Jeder Schritt für sich. Scheitert einer, laufen die übrigen trotzdem: sonst
 * wüchse alles, was dahinter steht, solange der eine nicht gelingt.
 */

import { AUDIT_RETENTION_DEFAULT, getAuditSettings } from './audit-log/settings';
import { pruneBackupRuns } from './backup/run';
import { deleteWhere, Query } from './db';
import { removeStaleHelpers } from './docker';
import { HAPROXY_METRICS_RETENTION_DAYS } from './haproxy/stats-collect';
import { pruneApiRequests } from './idempotency';
import { pruneExpiredSessions } from './session';
import { pruneSyncRuns } from './sync/store';
import { COLLECTIONS } from './types';

/** Wie lange die Historie aufgehoben wird. */
const RUN_RETENTION_DAYS = 180;

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

export async function cleanUp(log: (text: string) => void): Promise<void> {
  const runs = daysAgo(RUN_RETENTION_DAYS);
  const steps: [string, () => Promise<unknown>][] = [
    ['Statistik', () => deleteWhere(COLLECTIONS.HAPROXY_METRICS, [Query.lessThan('collectedAt', daysAgo(HAPROXY_METRICS_RETENTION_DAYS))])],
    ['Vorgänge am Proxy', () => deleteWhere(COLLECTIONS.HAPROXY_RUNS, [Query.lessThan('startedAt', runs)])],
    ['Updates', () => deleteWhere(COLLECTIONS.UPDATE_RUNS, [Query.lessThan('startedAt', runs)])],
    [
      'Protokoll',
      async () => {
        // Die Dauer steht unter „Protokoll", Reiter „Aufbewahrung". Ist sie nicht zu lesen, gilt die Vorgabe.
        const days = await getAuditSettings()
          .then((settings) => settings.retentionDays)
          .catch(() => AUDIT_RETENTION_DEFAULT);
        await deleteWhere(COLLECTIONS.AUDIT_LOGS, [Query.lessThan('timestamp', daysAgo(days))]);
      },
    ],
    ['Sicherungen', () => pruneBackupRuns(runs)],
    ['Abgleich', () => pruneSyncRuns(runs)],
    ['Anfragen an die API', () => pruneApiRequests()],
    ['Sitzungen', () => pruneExpiredSessions()],
    ['Helfer', () => removeStaleHelpers()],
  ];
  for (const [what, work] of steps) {
    try {
      await work();
    } catch (err) {
      log(`${what} nicht aufgeräumt: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
