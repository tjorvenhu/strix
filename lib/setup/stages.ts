/**
 * Was die Einrichtung (`run.ts`) und der Umzug auf eine neue Adresse
 * (`lib/address-move/`) gemeinsam tun: Schritte der Reihe nach ausführen, auf Läufe
 * warten, ein Zertifikat besorgen.
 */

import { ApiError } from '../api';
import { localServer } from '../helpers';
import { uploadedCoverage } from '../haproxy/cert-upload';
import { findCertificateFor } from '../haproxy/certs';
import type { ChallengeChoice } from '../haproxy/challenge';
import { HaproxyConfigError } from '../haproxy/config';
import { precheckCertificate, readCertificateInventory } from '../haproxy/provision';
import { parseSteps, startHaproxyRun, waitForRun, type HaproxyActor } from '../haproxy/runner';
import { msg, msgid } from '../i18n/translate';
import type { HaproxyRun, SetupStageStatus } from '../types';

/** Ein Zertifikat darf fünf Minuten brauchen, dazu Prüfung und Neuladen. */
const RUN_TIMEOUT_MS = 8 * 60_000;

export interface RunContext {
  challenge: ChallengeChoice;
  actor: HaproxyActor;
  /** Den Lauf an den Schritt hängen, sobald er gestartet ist. */
  attachRun: (runId: string) => Promise<void>;
}

/**
 * Was ein gescheiterter Lauf als Grund nennt.
 *
 * Was ein Schritt zurückgibt oder wirft, steht als `detail` in der Zeile, auf
 * Deutsch. Die Seite schlägt es mit `t()` nach: ein Satz ohne eingesetzte Werte
 * (`msgid`) wird übersetzt, einer mit Domain oder Grund aus dem Lauf bleibt deutsch.
 */
function failureOf(run: HaproxyRun): string {
  if (run.status === 'running') {
    return msgid('Der Vorgang lief nach acht Minuten noch. Sein Ergebnis steht im Protokoll des Reverse-Proxys.');
  }
  if (run.error) return run.error;
  const failed = parseSteps(run.steps).find((step) => !step.ok);
  return failed ? [failed.label, failed.detail].filter(Boolean).join(': ') : msgid('Der Vorgang nennt keinen Grund.');
}

/** Warten, bis der Lauf fertig ist. Wirft mit seinem Grund, wenn er scheitert. */
export async function finished(run: HaproxyRun, context: Pick<RunContext, 'attachRun'>): Promise<void> {
  await context.attachRun(run.$id);
  const done = await waitForRun(run.$id, RUN_TIMEOUT_MS);
  if (done.status !== 'success') throw new ApiError(failureOf(done));
}

/** Ein Konflikt aus der Vorabprüfung ist eine Auskunft und bleibt eine Meldung. */
export async function prechecked<T>(check: () => Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (err) {
    if (err instanceof HaproxyConfigError) throw new ApiError(err, 409);
    throw err;
  }
}

/** Ein Zertifikat für diese Domains: das vorhandene, sonst wird eines ausgestellt. */
export async function ensureCertificate(domains: string[], context: RunContext): Promise<string> {
  const server = localServer();
  const inventory = await readCertificateInventory(server);
  const existing = findCertificateFor(
    [...inventory.acme, ...uploadedCoverage(inventory.uploaded, Date.now())],
    domains
  );
  if (existing) return `Schon vorhanden: ${existing.domains.join(', ')}.`;
  if (context.challenge.source === 'upload') {
    throw new ApiError(
      msg('Für {domains} ist kein Zertifikat hochgeladen. Strix stellt in dieser Installation keins selbst aus.', {
        domains: domains.join(', '),
      })
    );
  }
  await precheckCertificate(server, domains, context.challenge);
  const run = await startHaproxyRun({
    server,
    action: 'certificate',
    serviceId: domains[0],
    certificateDomains: domains,
    challenge: context.challenge,
    actor: context.actor,
  });
  await finished(run, context);
  return `Ausgestellt für ${domains.join(', ')}.`;
}

interface Stage {
  status: SetupStageStatus;
  detail: string | null;
  runId: string | null;
}

/**
 * Die Schritte der Reihe nach, bis einer scheitert. `save` bekommt nach jeder Änderung
 * die ganze Liste, `work` gibt zurück, was am Schritt stehen soll. Das Ergebnis ist der
 * Grund des Scheiterns, oder `null`.
 */
export async function runStages<S extends Stage>(
  initial: readonly S[],
  save: (stages: S[]) => Promise<void>,
  work: (stage: S, attachRun: RunContext['attachRun']) => Promise<string>
): Promise<string | null> {
  let stages = [...initial];
  const patch = (index: number, change: Partial<Stage>) => {
    stages = stages.map((stage, i) => (i === index ? { ...stage, ...change } : stage));
    return save(stages);
  };
  for (const [index, stage] of initial.entries()) {
    await patch(index, { status: 'running' });
    try {
      await patch(index, { status: 'ok', detail: await work(stage, (runId) => patch(index, { runId })) });
    } catch (err) {
      const failure = err instanceof Error ? err.message : msgid('Der Schritt ist fehlgeschlagen.');
      await patch(index, { status: 'error', detail: failure });
      return failure;
    }
  }
  return null;
}
