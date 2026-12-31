/**
 * Was Strix von selbst tut, in diesem Prozess. Es darf deshalb genau eine
 * Instanz laufen.
 *
 *  - jede Minute: die Zähler von HAProxy einsammeln (Statistik)
 *  - jede Minute: prüfen, ob ein selbsttätiges Update fällig ist
 *  - alle zwei Minuten: läuft HAProxy, antworten die Ziele (Benachrichtigungen)
 *  - alle sechs Stunden: nach neuen Abbildern sehen
 *  - einmal am Tag und kurz nach dem Start: Zertifikate erneuern und Altes aufräumen
 *  - jede Stunde: Zertifikate erneuern, die nur Tage gelten
 *  - jede Minute: das Protokoll an ein SIEM nachliefern, falls eines eingerichtet ist
 *  - alle fünf Minuten: tragen die Folgeknoten den Stand von hier (`lib/sync/`)
 */

import { pruneApiRequests } from './idempotency';
import { reloadWhenResolved } from './haproxy/unresolved';
import { deleteWhere, Query } from './db';
import { COLLECTIONS } from './types';
import { systemActor } from './audit';
import { getSettings } from './settings';
import { renewCertificates, shortLivedDue } from './acme/renew';
import { pruneExpiredSessions } from './session';
import { checkUpdates } from './updates/check';
import { expireStaleUpdateRuns, reconcileUpdateRuns, startUpdateWhenFree } from './updates/apply';
import { alignBundled, waitForUpdateRun } from './updates/align';
import { reconcileOrphanedHaproxyRuns } from './haproxy/reconcile';
import {
  collectHaproxyMetrics,
  HAPROXY_METRICS_INTERVAL_MS,
  HAPROXY_METRICS_RETENTION_DAYS,
} from './haproxy/stats-collect';
import { startLogFollower } from './haproxy-log';
import { HEALTH_CHECK_INTERVAL_MS, runDailyChecks, runHealthChecks } from './notifications/checks';
import { maybeRefreshGeoip } from './geoip/fetch';
import { warmHistory } from './haproxy/stats-history';
import { getBackupSettings } from './backup/settings';
import {
  BACKUP_INTERRUPTED,
  onBackupFailure,
  pruneBackupRuns,
  reconcileBackupRuns,
  backupMissedSince,
  startBackupWhenFree,
  stillInterruptedBackups,
} from './backup/run';
import { finalizeRestore, reconcileRestore } from './backup/restore';
import { notify } from './notifications';
import { timeReached } from './schedule-time';
import { AUDIT_RETENTION_DEFAULT, getAuditSettings } from './audit-log/settings';
import { onForwardingFailing, runAuditForwarding, startAuditForwarding } from './audit-log/forward';
import { localServer } from './helpers';
import { onProxyChange, refreshBlocklists } from './haproxy/provision';
import { checkPeers, requestSyncSoon } from './sync/send';
import { onDataChange } from './sync/kick';
import { refreshSiteAccess, refreshSiteAccessSoon } from './haproxy/site-access-refresh';
import { reconcileSync } from './sync/apply';
import { isReplica } from './sync/role';
import { pruneSyncRuns } from './sync/store';

const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
/** So oft fragt ein Hauptknoten seine Folgeknoten, welchen Stand sie tragen. */
const SYNC_CHECK_MS = 5 * 60_000;
const ACCESS_CHECK_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RENEW_SHORT_MS = 60 * 60_000;
/** Genug Abstand, dass eine Neustartschleife nicht bei jedem Start Zertifikate beantragt. */
const DAILY_AFTER_START_MS = 10 * 60_000;

/** Wie lange Historie und Protokoll aufgehoben werden. */
const RUN_RETENTION_DAYS = 180;

interface SchedulerState {
  started: boolean;
  timers: ReturnType<typeof setInterval>[];
  statsRunning: boolean;
  dailyRunning: boolean;
  lastStatsRun: string | null;
  lastStatsError: string | null;
  lastDailyRun: string | null;
  lastRenewal: { at: string; ok: boolean; output: string } | null;
  /** Wann `tickMinute` zuletzt lief. Dazwischen liegt, was seitdem erreicht wurde. */
  lastTick: number | null;
  /** Der Tag, an dem zuletzt selbsttätig aktualisiert wurde, damit es je Tag einmal geschieht. */
  lastAutoUpdateDay: string | null;
  /** Der Tag der letzten selbsttätigen Sicherung, aus demselben Grund. */
  lastBackupDay: string | null;
  /** Wann ein Update begann, mit dem Strix sich selbst ersetzt hat. Bis zum ersten Takt danach. */
  replacedSince: string | null;
}

const globalState = globalThis as unknown as { __strixScheduler?: SchedulerState };

function state(): SchedulerState {
  return (globalState.__strixScheduler ??= {
    started: false,
    timers: [],
    statsRunning: false,
    dailyRunning: false,
    lastStatsRun: null,
    lastStatsError: null,
    lastDailyRun: null,
    lastRenewal: null,
    lastTick: null,
    lastAutoUpdateDay: null,
    lastBackupDay: null,
    replacedSince: null,
  });
}

export function schedulerStatus() {
  const s = state();
  return {
    started: s.started,
    lastStatsRun: s.lastStatsRun,
    lastStatsError: s.lastStatsError,
    lastDailyRun: s.lastDailyRun,
    lastRenewal: s.lastRenewal,
  };
}

function log(text: string): void {
  console.log(`[scheduler] ${text}`);
}

async function tickStats(): Promise<void> {
  const s = state();
  if (s.statsRunning) return;
  s.statsRunning = true;
  try {
    const result = await collectHaproxyMetrics();
    s.lastStatsRun = new Date().toISOString();
    s.lastStatsError = result.errors[0] ?? null;
  } catch (err) {
    s.lastStatsError = err instanceof Error ? err.message : String(err);
  } finally {
    s.statsRunning = false;
  }
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

export async function runDaily(): Promise<void> {
  const s = state();
  if (s.dailyRunning) return;
  s.dailyRunning = true;
  try {
    // Die Länder-Tabelle, falls ein neuer Monat begonnen hat. Wirft nie.
    void maybeRefreshGeoip();
    // Die eingeschalteten Sperrlisten. Scheitert eine Quelle, gilt die Liste von gestern.
    void refreshBlocklists(localServer()).catch((err) => log(`Sperrlisten nicht geholt: ${err instanceof Error ? err.message : String(err)}`));

    // Auf einem Folgeknoten erneuert niemand: Zertifikate und Erneuerungseinträge
    // kommen vom Hauptknoten, und zwei Knoten, die dasselbe Zertifikat beantragen,
    // stünden sich bei der Zertifizierungsstelle im Weg.
    const renewal = (await isReplica()) ? { ok: true, output: '' } : await renewCertificates();
    // Ein erneuertes Zertifikat ist ein neuer Stand: an die Folgeknoten damit.
    requestSyncSoon();
    s.lastRenewal = { at: new Date().toISOString(), ok: renewal.ok, output: renewal.output };
    if (!renewal.ok) log(`Erneuerung der Zertifikate meldet einen Fehler:\n${renewal.output}`);
    // Benachrichtigen, ohne den Lauf aufzuhalten. Wirft nie.
    void runDailyChecks(renewal);

    await deleteWhere(COLLECTIONS.HAPROXY_METRICS, [
      Query.lessThan('collectedAt', daysAgo(HAPROXY_METRICS_RETENTION_DAYS)),
    ]);
    await deleteWhere(COLLECTIONS.HAPROXY_RUNS, [Query.lessThan('startedAt', daysAgo(RUN_RETENTION_DAYS))]);
    await deleteWhere(COLLECTIONS.UPDATE_RUNS, [Query.lessThan('startedAt', daysAgo(RUN_RETENTION_DAYS))]);
    // Die Dauer steht unter „Protokoll", Reiter „Aufbewahrung". Ist sie nicht zu lesen, gilt die Vorgabe.
    const auditDays = await getAuditSettings()
      .then((settings) => settings.retentionDays)
      .catch(() => AUDIT_RETENTION_DEFAULT);
    await deleteWhere(COLLECTIONS.AUDIT_LOGS, [Query.lessThan('timestamp', daysAgo(auditDays))]);
    await pruneBackupRuns(daysAgo(RUN_RETENTION_DAYS));
    await pruneSyncRuns(daysAgo(RUN_RETENTION_DAYS));
    await pruneApiRequests();
    await pruneExpiredSessions();
    s.lastDailyRun = new Date().toISOString();
  } catch (err) {
    log(`Täglicher Lauf gescheitert: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    s.dailyRunning = false;
  }
}

/** Zertifikate, die nur Tage gelten, liefen zwischen zwei täglichen Läufen ab. */
async function renewShortLived(): Promise<void> {
  const s = state();
  try {
    if (s.dailyRunning || (await isReplica()) || !shortLivedDue()) return;
    const renewal = await renewCertificates(true);
    requestSyncSoon();
    s.lastRenewal = { at: new Date().toISOString(), ok: renewal.ok, output: renewal.output };
    if (renewal.ok) return;
    log(`Erneuerung kurz gültiger Zertifikate meldet einen Fehler:\n${renewal.output}`);
    void runDailyChecks(renewal);
  } catch (err) {
    log(`Kurz gültige Zertifikate nicht geprüft: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function tickMinute(): Promise<void> {
  const s = state();
  const now = new Date();
  const to = now.getTime();
  // Nach einem Neustart zählt erst, was ab jetzt erreicht wird: sonst liefe
  // nach jedem Start am Nachmittag die Sicherung von heute Nacht noch einmal.
  const from = s.lastTick ?? to - 60_000;
  s.lastTick = to;
  const day = now.toDateString();

  // Die Weiterleitung des Protokolls: holt nach, was ein Ziel eben nicht annahm. Wirft nie.
  void runAuditForwarding();

  // Kurz nach drei: dann ist auf einem Proxy am wenigsten los.
  if (timeReached('03:17', from, to)) void runDaily();

  // Ein Ziel, dessen Name beim Start noch nicht auflösbar war.
  void reloadWhenResolved().catch((err: unknown) => log(`Ziele ohne Adresse ließen sich nicht prüfen: ${err instanceof Error ? err.message : err}`));

  await expireStaleUpdateRuns().catch(() => undefined);

  // Ein Zurückspielen, das scheiterte, bevor es Strix anhielt. Ohne das bliebe es
  // offen, bis jemand die Seite öffnet, und hielte Sicherung und Updates auf.
  void finalizeRestore().catch((err: unknown) => log(`Zurückspielen nicht abgeschlossen: ${err instanceof Error ? err.message : String(err)}`));

  try {
    const backup = await getBackupSettings();
    const replacedSince = s.replacedSince;
    s.replacedSince = null;
    if (backup.enabled && backup.hostPath && s.lastBackupDay !== day) {
      const due = timeReached(backup.time, from, to) || (replacedSince !== null && (await backupMissedSince(replacedSince, backup.time)));
      if (due) {
        s.lastBackupDay = day;
        // Nicht abwarten: sie wartet selbst, falls gerade ein Update läuft.
        void runNightlyBackup();
      }
    }
  } catch (err) {
    log(`Sicherung nicht gestartet: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const settings = await getSettings();
    if (!timeReached(settings.autoUpdateTime, from, to) || s.lastAutoUpdateDay === day) return;
    s.lastAutoUpdateDay = day;
    await runDailyUpdate(settings.autoUpdate);
  } catch (err) {
    log(`Selbsttätiges Update nicht gestartet: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runNightlyBackup(): Promise<void> {
  log('Tägliche Sicherung beginnt');
  try {
    await startBackupWhenFree(systemActor());
  } catch (err) {
    // Ein Lauf, der nie entstand, steht in keiner Historie: ohne Mail fehlte die Sicherung unbemerkt.
    const reason = err instanceof Error ? err.message : String(err);
    log(`Sicherung nicht gestartet: ${reason}`);
    void notify({ type: 'backup_failed', detail: reason });
  }
}

/**
 * Zur Uhrzeit der Updates: erst nachholen, was beim Angleichen an die
 * mitgelieferten Fassungen offen blieb (das geschieht auch ohne den Schalter,
 * es gehört zur laufenden Fassung von Strix), dann Strix selbst, wenn
 * eingeschaltet und ein neues Abbild da ist. Strix zuletzt: es ersetzt den
 * Prozess, in dem diese Schleife läuft, und der neue gleicht beim Start an,
 * was er mitbringt.
 */
async function runDailyUpdate(selfUpdate: boolean): Promise<void> {
  await alignBundled((line) => log(`Angleichen: ${line}`));
  if (!selfUpdate) return;
  const strix = (await checkUpdates()).find((entry) => entry.component === 'strix');
  if (strix?.updateAvailable !== true) return;
  log('Selbsttätiges Update von Strix beginnt');
  const actor = systemActor();
  try {
    const run = await startUpdateWhenFree('strix', actor);
    await waitForUpdateRun(run.$id);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    log(`Selbsttätiges Update von Strix nicht gestartet: ${error}`);
    void notify({ type: 'update_failed', component: 'strix', fromVersion: strix.currentVersion, error, triggeredBy: actor.userEmail });
  }
}

export async function initializeScheduler(): Promise<void> {
  const s = state();
  if (s.started) return;
  s.started = true;

  // Was der vorige Prozess offen gelassen hat.
  await reconcileOrphanedHaproxyRuns().catch((err) => log(`Abgleich der Läufe gescheitert: ${err}`));
  s.replacedSince = await reconcileUpdateRuns().catch((err) => {
    log(`Abgleich der Updates gescheitert: ${err}`);
    return null;
  });
  const interrupted = await reconcileBackupRuns().catch((err) => {
    log(`Abgleich der Sicherungen gescheitert: ${err}`);
    return [] as string[];
  });
  // Nach dem Zurückspielen: der Helfer hat sein Ergebnis in eine Datei geschrieben.
  await reconcileRestore().catch((err) => log(`Abgleich des Zurückspielens gescheitert: ${err}`));
  // Die Sicherung kennt den Mailversand nicht, sie meldet nur, dass sie gescheitert ist.
  onBackupFailure((detail) => void notify({ type: 'backup_failed', detail }));
  // Eine Sicherung, die der vorige Prozess nicht zu Ende gebracht hat, fehlt:
  // das soll jemand erfahren. Erst nach dem Abgleich des Zurückspielens, der
  // seine eigene Sicherung noch richtigstellt.
  void stillInterruptedBackups(interrupted)
    .then((count) => {
      if (count > 0) void notify({ type: 'backup_failed', detail: BACKUP_INTERRUPTED });
    })
    .catch(() => undefined);

  // Ab jetzt geht jeder neue Eintrag des Protokolls an ein eingerichtetes SIEM.
  onForwardingFailing((destination, since, error) => {
    void getAuditSettings()
      .then((settings) =>
        notify({
          type: 'audit_forward_failed',
          destination,
          target:
            destination === 'syslog'
              ? `${settings.syslog.protocol}://${settings.syslog.host ?? ''}:${settings.syslog.port}`
              : (settings.http.url ?? ''),
          since,
          error,
        })
      )
      .catch(() => undefined);
  });
  startAuditForwarding();
  // Der Abgleich zwischen Knoten: was der vorige Prozess offen ließ, und der
  // Anstoß nach jedem Vorgang am Proxy.
  await reconcileSync().catch((err) => log(`Abgleich der Knoten nicht aufgeräumt: ${err}`));
  onProxyChange(requestSyncSoon);
  // Ebenso nach jeder Handlung an Konten, Einstellungen, Zonen und API-Keys.
  onDataChange(() => {
    requestSyncSoon();
    refreshSiteAccessSoon();
  });

  startLogFollower();

  s.timers.push(setInterval(() => void tickStats(), HAPROXY_METRICS_INTERVAL_MS));
  s.timers.push(setInterval(() => void tickMinute(), 60_000));
  s.timers.push(setInterval(() => void checkUpdates().catch(() => undefined), UPDATE_CHECK_MS));
  s.timers.push(setInterval(() => void runHealthChecks(), HEALTH_CHECK_INTERVAL_MS));
  s.timers.push(setInterval(() => void checkPeers('schedule'), SYNC_CHECK_MS));
  s.timers.push(setInterval(() => void refreshSiteAccess(), ACCESS_CHECK_MS));
  s.timers.push(setInterval(() => void renewShortLived(), RENEW_SHORT_MS));

  // Die erste Prüfung kurz nach dem Start, damit die Übersicht nicht sechs Stunden leer ist.
  setTimeout(() => void checkUpdates().catch(() => undefined), 20_000);
  // Nach einem Update von Strix bringt der neue Container HAProxy auf
  // seine Fassungen, nach der ersten Prüfung.
  setTimeout(() => void alignBundled((line) => log(`Angleichen: ${line}`)), 90_000);
  // Eine frische Installation bringt den Stand des Abbilds mit: gleich nachsehen.
  setTimeout(() => void maybeRefreshGeoip(), 30_000);
  setTimeout(() => void warmHistory().catch((err) => log(`Zeitreihe nicht vorgeladen: ${err instanceof Error ? err.message : String(err)}`)), 45_000);
  // Ein Server, der nachts aus ist, erreicht 03:17 nie: ohne das erneuerte er nichts und warnte auch nicht.
  setTimeout(() => void runDaily(), DAILY_AFTER_START_MS);
  log('gestartet');
}
