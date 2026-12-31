/**
 * Das gespeicherte Design auf die Maschine bringen.
 *
 * ── Die Fehlerdateien gehen den vorhandenen Weg ──
 *
 * `updateErrorPages` in `provision.ts`: nur was `haproxy.cfg` nennt, Sicherung,
 * `haproxy -c`, Reload, bei einem Fehlschlag zurück. Hier steht kein zweiter.
 * Nach einem geänderten Design weicht jede Datei von dem ab, was jetzt
 * entstünde, und wird deshalb neu geschrieben.
 *
 * ── Die Seiten der Passwortsperre kommen danach ──
 *
 * `provision.ts` schreibt sie vor jedem Schreibvorgang an der Konfiguration
 * (`ensureFiles`), sobald ihre Prüfsumme abweicht. Ein gespeichertes
 * Design soll aber nicht auf den nächsten Vorgang an irgendeinem Ziel warten.
 * Deshalb schreibt dieser Schritt sie selbst, mit denselben Kommandos
 * (`lock-page.ts`), und nur, wenn die Konfiguration auf sie verweist.
 *
 * Als eigener Schritt mit eigenem Reload, nach den Fehlerdateien: so stellt
 * jeder Teil bei einem Fehlschlag genau seine eigenen Dateien zurück, und
 * keiner muss wissen, ob der andere neu geladen hat. Der Preis ist ein zweiter
 * Reload, wenn sich beides ändert und eine Passwortsperre in Gebrauch ist.
 */

import { sshExec } from '../ssh';
import { getSSHConfig } from '../helpers';
import { buildCommand } from '../shell';
import type { Server } from '../types';
import { HAPROXY_CFG, LOCK_PAGE_DIR, usesLockPages } from './config';
import type { ErrorPageEntry } from './error-pages';
import { lockPageWriteCommand } from './lock-page';
import {
  lockPageFiles,
  reloadOrRestore,
  staleFiles,
  tail,
  updateErrorPages,
  withProxyLock,
  type ProvisionStep,
} from './provision';
import { logAudit } from '../audit';

const SHORT_MS = 30_000;
const previousOf = (path: string) => `${path}.strix-previous`;

/** Unter der Sperre: sonst läse `haproxy -c` eine `haproxy.cfg`, die ein anderer Lauf gerade ersetzt. */
function updateLockPages(server: Server): Promise<ProvisionStep[]> {
  return withProxyLock(server.$id, () => writeLockPages(server));
}

async function writeLockPages(server: Server): Promise<ProvisionStep[]> {
  const ssh = await getSSHConfig(server);

  const config = await sshExec(ssh, buildCommand(['cat', HAPROXY_CFG]), SHORT_MS);
  // Ohne Verweis in der Konfiguration liest HAProxy die Seiten nicht. Sie
  // entstehen mit der ersten Passwortsperre, dann schon im gespeicherten Design.
  if (config.code !== 0 || !usesLockPages(config.stdout)) return [];

  const { stale, present } = await staleFiles(ssh, lockPageFiles());
  if (stale.length === 0) return [];

  const steps: ProvisionStep[] = [];
  // Eine Seite, die es vorher nicht gab, bleibt bei einem Fehlschlag liegen:
  // die Konfiguration verweist auf sie, und ohne sie startete HAProxy nicht.
  const saved = stale.filter((page) => present.has(page.path));
  const restore = async () => {
    for (const page of saved) {
      await sshExec(ssh, buildCommand(['cp', '-a', '--', previousOf(page.path), page.path]), SHORT_MS).catch(
        () => null
      );
    }
  };
  const failed = (label: string, detail: string): ProvisionStep[] => [
    ...steps,
    { label, ok: false, detail: `${detail}. Die Seiten der Passwortabfrage sind wieder auf dem Stand von vorher.` },
  ];

  for (const page of saved) {
    const copy = await sshExec(ssh, buildCommand(['cp', '-a', '--', page.path, previousOf(page.path)]), SHORT_MS);
    if (copy.code !== 0) {
      return [...steps, { label: `${page.path} sichern`, ok: false, detail: tail(copy.stderr) }];
    }
  }

  for (const page of stale) {
    const write = await sshExec(ssh, lockPageWriteCommand(LOCK_PAGE_DIR, page.path, page.content), SHORT_MS).catch((err: unknown) => ({
      code: 1,
      stderr: err instanceof Error ? err.message : String(err),
    }));
    if (write.code !== 0) {
      await restore();
      return failed(`${page.path} schreiben`, tail(write.stderr));
    }
  }
  steps.push({
    label: `${stale.length} Seite(n) der Passwortabfrage geschrieben`,
    ok: true,
    detail: stale.map((page) => page.path).join('\n'),
  });

  const problem = await reloadOrRestore(ssh, restore);
  if (problem) return failed(problem.stage === 'check' ? 'Konfiguration prüfen' : 'HAProxy neu laden', problem.detail);
  steps.push({ label: 'HAProxy mit den Seiten der Passwortabfrage neu geladen', ok: true });
  return steps;
}

/**
 * Fehlerdateien und Passwortabfrage auf den Stand des gespeicherten Designs
 * bringen. Der Aufrufer hat es vorher geladen oder gespeichert
 * (`page-design-store.ts`).
 *
 * Zurück kommen die Schritte und, was die Maschine danach über ihre
 * Fehlerdateien sagt.
 */
export async function applyPageDesign(
  server: Server
): Promise<{ steps: ProvisionStep[]; entries: ErrorPageEntry[] }> {
  const errors = await updateErrorPages(server);
  if (errors.steps.some((step) => !step.ok)) return errors;
  return { steps: [...errors.steps, ...(await updateLockPages(server))], entries: errors.entries };
}

/**
 * Die Seiten nachziehen, ohne zu fragen: beim Start (ein Update von Strix kann
 * die Standardseite geändert haben) und nach dem Speichern der Darstellung.
 *
 * Geschrieben wird nur, was Strix selbst hinterlassen hat (`onlyOwn`, Regel in
 * `isOwnErrorFile`): eine Seite von Hand bleibt, wie sie ist, und steht danach
 * auf der Seite „Fehlerseiten“ als „Andere Seite“. Eine eigene HTML-Datei
 * ändert sich mit der Darstellung nicht und gilt deshalb gar nicht erst als
 * abweichend. Danach die Seiten der Passwortabfrage, die Strix ohnehin bei jeder
 * Abweichung schreibt.
 *
 * Derselbe Weg wie der Knopf: Sicherung, `haproxy -c`, Reload, bei einem
 * Fehlschlag zurück. Was geschrieben wurde, steht im Audit und im Log.
 * Der Aufrufer hat Design und Darstellung vorher geladen (`loadPageDesign`).
 */
export async function followPageChanges(
  server: Server,
  actor: { userId: string; userEmail: string },
  reason: string
): Promise<{ steps: ProvisionStep[]; written: string[]; skipped: string[] }> {
  const errors = await updateErrorPages(server, { onlyOwn: true });
  const failed = errors.steps.find((step) => !step.ok);
  const lock = failed ? [] : await updateLockPages(server);
  const steps = [...errors.steps, ...lock];
  const lockFailed = lock.find((step) => !step.ok);
  const lockWritten = lock.length > 0 && !lockFailed;

  if (errors.skipped.length > 0) {
    console.log(`[fehlerseiten] ${reason}: von Hand, nicht angefasst: ${errors.skipped.join(', ')}`);
  }
  if (errors.written.length === 0 && !lockWritten && !failed && !lockFailed) {
    return { steps, written: [], skipped: errors.skipped };
  }

  const problem = failed ?? lockFailed;
  const summary = [
    errors.written.length > 0 ? `neu geschrieben: ${errors.written.join(', ')}` : '',
    lockWritten ? 'Seiten der Passwortabfrage neu geschrieben' : '',
    errors.skipped.length > 0 ? `von Hand, nicht angefasst: ${errors.skipped.join(', ')}` : '',
    problem ? `fehlgeschlagen: ${problem.label}${problem.detail ? ` (${problem.detail})` : ''}` : '',
  ]
    .filter(Boolean)
    .join('; ');
  console.log(`[fehlerseiten] ${reason}: ${summary}`);
  await logAudit({
    ...actor,
    action: problem ? 'haproxy_error_pages_failed' : 'haproxy_error_pages_updated',
    resource: 'server',
    resourceId: server.$id,
    details: `Fehlerseiten nachgezogen (${reason}): ${summary}`,
  });
  return { steps, written: errors.written, skipped: errors.skipped };
}
