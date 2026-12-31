/**
 * Ein Update einspielen: Strix selbst auf das neue Abbild seines Tags, HAProxy auf die
 * Fassung, die Strix mitbringt (`bundle.ts`). Den neuesten Stand seiner Registry holt Strix nie.
 *
 * Jeder Lauf ist eine Zeile in `update_runs` mit seinen Schritten, wie die
 * Vorgänge am Reverse-Proxy. Er läuft abgekoppelt von der Anfrage: ein Abbild
 * zu holen dauert, und die Seite soll dabei nicht an einem Spinner hängen.
 *
 * Drei Regeln, die für alle gelten:
 *  - Es läuft immer nur ein Update gleichzeitig.
 *  - Bevor HAProxy ersetzt wird, prüft das NEUE Abbild die vorhandene
 *    Konfiguration. Lehnt es sie ab, bleibt alles, wie es ist.
 *  - Steht der neue Container nicht, kommt der alte zurück (`replace.mjs`).
 *
 * Schritte und Fehler stehen als deutscher Text im Lauf. Was keine Werte
 * einsetzt, ist ein Schlüssel (`msgid`), den die Seite übersetzt. Texte mit
 * Werten bleiben deutsch, bis die Schritte `{ text, params }` speichern
 * (docs/i18n.md).
 */

import { createDocument, listDocuments, updateDocument, Query } from '../db';
import { ApiError } from '../api';
import { msg, msgid } from '../i18n';
import { logAudit } from '../audit';
import { COLLECTIONS, type HaproxyStep, type UpdateComponent, type UpdateRun } from '../types';
import { containerInfo, engine, haproxyContainerName, ownContainer } from '../docker';
import { plainName, recoverReplacement, replaceContainer } from '../docker/replace.mjs';
import { HAPROXY_CFG } from '../haproxy/config';
import { withProxyLockLocal } from '../haproxy/provision';
import { LOCAL_SERVER_ID } from '../helpers';
import { bundledImageState, checkUpdatesAfterNow } from './check';
import { bundledImage, isBundled } from './bundle';
import { HANDOVER_STEP } from './plan';
import { notify } from '../notifications';
import { backupRunning, updateRunning } from '../backup/run';
import { restoreActive } from '../backup/restore';
import { waitUntilFree, whenFree } from '../backup/wait';
import { workInProgress } from './busy';

export interface UpdateActor {
  userId: string;
  userEmail: string;
  ip?: string;
}

const LABELS: Record<UpdateComponent, string> = {
  haproxy: 'HAProxy',
  strix: 'Strix',
};

function containerOf(component: UpdateComponent): string | null {
  if (component === 'haproxy') return haproxyContainerName();
  if (component === 'strix') return ownContainer();
  return null;
}

export function componentLabel(component: UpdateComponent): string {
  return LABELS[component];
}

const globalLock = globalThis as unknown as { __strixUpdateRunning?: boolean };

class StepLog {
  readonly steps: HaproxyStep[] = [];
  constructor(private readonly runId: string) {}

  async add(label: string, ok: boolean, detail?: string): Promise<void> {
    this.steps.push({ label, ok, ...(detail ? { detail: detail.slice(0, 2000) } : {}) });
    // Nach jedem Schritt, nicht am Ende: sonst zeigt die Seite minutenlang nur „läuft".
    await updateDocument<UpdateRun>(COLLECTIONS.UPDATE_RUNS, this.runId, {
      steps: JSON.stringify(this.steps),
    }).catch(() => undefined);
  }
}

class UpdateFailure extends Error {}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Ob eine Sicherung oder ein Zurückspielen läuft: beide überstünden den Tausch der Container nicht. */
function backupBusy(): boolean {
  return restoreActive() || backupRunning();
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Antworten der Engine */

/** Holt das Abbild und sagt, ob es ein anderes ist als das laufende. */
async function pull(log: StepLog, reference: string, currentImageId: string): Promise<boolean> {
  let last = '';
  await engine.pullImage(reference, (line: string) => (last = line));
  const image: any = await engine.inspectImage(reference);
  if (image.Id === currentImageId) {
    await log.add(msgid('Abbild holen'), true, `${reference} ist schon das laufende Abbild.`);
    return false;
  }
  await log.add(msgid('Abbild holen'), true, last || `${reference} geholt.`);
  return true;
}

/**
 * Die vorhandene Konfiguration mit dem neuen Abbild prüfen, bevor irgendetwas
 * angehalten wird. Ein einmaliger Container mit denselben Volumes, ohne Netz.
 */
async function checkConfigWith(reference: string, current: any): Promise<{ ok: boolean; output: string }> {
  const name = `strix-check-${Date.now()}`;
  await engine.createContainer(name, {
    Image: reference,
    Cmd: ['haproxy', '-c', '-f', HAPROXY_CFG],
    User: 'root',
    HostConfig: {
      Binds: current.HostConfig?.Binds ?? [],
      Mounts: current.HostConfig?.Mounts ?? [],
      NetworkMode: 'none',
    },
  });
  try {
    await engine.start(name);
    const code = await engine.wait(name, 60_000);
    const output = await engine.logs(name, { tail: 60 }).catch(() => '');
    return { ok: code === 0, output: output.trim() };
  } finally {
    await engine.removeContainer(name, { force: true }).catch(() => undefined);
  }
}

async function updateHaproxy(log: StepLog): Promise<string | null> {
  const name = haproxyContainerName();
  await recoverReplacement(name, { log: (line: string) => console.log(`[updates] ${line}`) });
  const current: any = await engine.findContainer(name);
  if (!current) throw new UpdateFailure(`Der Container "${name}" existiert nicht.`);
  const reference = bundledImage('haproxy');
  // Vor dem Holen: danach trägt das alte Abbild keinen Namen mehr und kann weg sein.
  const oldImage = await engine.inspectImage(current.Image).catch(() => null);

  if (!(await pull(log, reference, current.Image))) return null;

  // Hinter der Sperre der Läufe: ein Vorgang am Proxy fände seinen Container sonst
  // mitten im Tausch nicht, und geprüft wäre eine andere Datei als die geladene.
  await withProxyLockLocal(LOCAL_SERVER_ID, () => swapHaproxy(log, name, reference, current, oldImage));

  // Das alte Abbild belegt sonst für immer Platz. Hängt noch etwas daran, lehnt Docker ab.
  const removed = await engine.removeImage(current.Image).then(
    () => true,
    () => false
  );
  await log.add(
    msgid('Altes Abbild entfernen'),
    true,
    removed ? undefined : msgid('Bleibt liegen, es wird noch benutzt.')
  );

  return (await containerInfo(name))?.version ?? null;
}

async function swapHaproxy(log: StepLog, name: string, reference: string, current: any, oldImage: any): Promise<void> {
  const check = await checkConfigWith(reference, current);
  await log.add(
    msgid('Konfiguration mit der neuen Fassung prüfen'),
    check.ok,
    check.ok ? msgid('Die neue Fassung nimmt die Konfiguration an.') : check.output
  );
  if (!check.ok) {
    throw new UpdateFailure(
      msgid('Die neue Fassung von HAProxy lehnt die vorhandene Konfiguration ab. Es wurde nichts geändert.')
    );
  }

  const lines: string[] = [];
  const replaced = await replaceContainer(name, reference, {
    log: (line: string) => lines.push(line),
    oldImage: oldImage ?? undefined,
  });
  await log.add(
    msgid('Container ersetzen'),
    replaced.ok,
    replaced.ok ? lines.join('. ') : `${replaced.error ?? ''}${replaced.tail ? `\n${replaced.tail}` : ''}`
  );
  if (!replaced.ok) {
    throw new UpdateFailure(
      replaced.restored
        ? msgid('Der neue Container ist nicht gestartet. Der bisherige läuft wieder.')
        : msgid('Der neue Container ist nicht gestartet, und der bisherige ließ sich nicht zurückholen. Strix versucht es beim nächsten Start noch einmal.')
    );
  }
}

/** Der Container, der den von Strix ersetzt. */
const UPDATER = 'strix-updater';

/**
 * Bleibt der Helfer stehen, bevor er diesen Container angehalten hat, läuft Strix
 * unter dem zweiten Namen weiter (`replace.mjs`). Ohne laufenden Helfer bekommt es
 * seinen Namen zurück. Wirft nie.
 */
async function reclaimOwnName(): Promise<void> {
  try {
    const own = ownContainer();
    if (!own) return;
    const helper: any = await engine.findContainer(UPDATER);
    if (helper?.State?.Running) return;
    const self: any = await engine.inspectContainer(own);
    const name = String(self.Name ?? '').replace(/^\//, '');
    // Trägt Strix seinen Namen, ist es selbst der neue Container und räumt sich nicht weg.
    if (plainName(name) === name) return;
    await recoverReplacement(plainName(name), { log: (line: string) => console.log(`[updates] ${line}`) });
  } catch (err) {
    console.error('[updates] Der Container hat seinen Namen nicht zurück:', message(err));
  }
}

/**
 * Strix ersetzt sich selbst über einen Helfer.
 *
 * Ein Prozess kann den Container, in dem er läuft, nicht anhalten und danach
 * noch einen neuen starten. Also startet er aus dem neuen Abbild einen zweiten
 * Container, der nur `strix-ctl replace` ausführt, und wird von diesem ersetzt.
 * Wie es ausging, stellt der neue Strix beim Start fest
 * (`reconcileUpdateRuns`).
 */
async function updateSelf(log: StepLog): Promise<'handover' | null> {
  const own = ownContainer();
  if (!own) throw new UpdateFailure(msgid('Strix läuft nicht in einem Container.'));
  const current: any = await engine.inspectContainer(own);
  const reference: string = current.Config.Image;
  const oldImage = await engine.inspectImage(current.Image).catch(() => null);

  if (!(await pull(log, reference, current.Image))) return null;

  const socketMount = (current.Mounts ?? []).find((m: any) => m.Destination === '/var/run/docker.sock');
  const socketSource: string = socketMount?.Source ?? '/var/run/docker.sock';

  const helper = UPDATER;
  const stale = await engine.findContainer(helper);
  if (stale) await engine.removeContainer(helper, { force: true });

  await engine.createContainer(helper, {
    Image: reference,
    Entrypoint: ['node', '/app/bin/strix-ctl.mjs'],
    Cmd: ['replace', current.Id, reference],
    Env: [
      'STRIX_BOOTSTRAP=0',
      // Nur die Einrichtung des Abbilds, nicht seine Schichten: daran erkennt der
      // Helfer, was am Container eingestellt wurde und was das Abbild vorgab.
      ...(oldImage
        ? [`STRIX_OLD_IMAGE=${Buffer.from(JSON.stringify({ Config: oldImage.Config })).toString('base64')}`]
        : []),
    ],
    HostConfig: {
      Binds: [`${socketSource}:/var/run/docker.sock`],
      NetworkMode: 'none',
      AutoRemove: true,
    },
  });
  // Das Abbild zu holen kann dauern. Ab der Übergabe hält der Helfer diesen Container an, und was
  // hier noch liefe, bliebe halb liegen: ein TXT-Eintrag, eine Datei, die HAProxy nicht geladen hat.
  const work = workInProgress();
  if (work) await log.add(msgid('Auf laufende Vorgänge warten'), true, work);
  if (!(await waitUntilFree(() => backupBusy() || workInProgress() !== null))) {
    await engine.removeContainer(helper, { force: true }).catch(() => undefined);
    throw new UpdateFailure(
      backupBusy()
        ? msgid('Gerade läuft eine Sicherung oder ein Zurückspielen. Das Update geht danach.')
        : msgid('Nach einer Stunde lief noch immer ein anderer Vorgang. Strix wurde nicht aktualisiert, bitte später noch einmal versuchen.')
    );
  }
  await log.add(
    HANDOVER_STEP,
    true,
    msgid('Ein Helfer aus dem neuen Abbild ersetzt jetzt den Container. Strix ist gleich wieder da.')
  );
  await engine.start(helper);
  return 'handover';
}

/* eslint-enable @typescript-eslint/no-explicit-any */

async function currentVersion(component: UpdateComponent): Promise<string | null> {
  const container = containerOf(component);
  if (!container) return null;
  return (await containerInfo(container).catch(() => null))?.version ?? null;
}

async function currentImage(component: UpdateComponent): Promise<string | null> {
  const container = containerOf(component);
  if (!container) return null;
  return (await containerInfo(container).catch(() => null))?.imageId ?? null;
}

/** Das Ende eines Laufs als Benachrichtigung. Hält nichts auf und wirft nie. */
function announce(run: UpdateRun, error: string | null, toVersion: string | null): void {
  void notify(
    error
      ? {
          type: 'update_failed',
          component: run.component,
          fromVersion: run.fromVersion,
          error,
          triggeredBy: run.triggeredBy,
        }
      : {
          type: 'update_completed',
          component: run.component,
          runId: run.$id,
          fromVersion: run.fromVersion,
          toVersion,
          triggeredBy: run.triggeredBy,
        }
  );
}

async function finish(
  run: UpdateRun,
  status: UpdateRun['status'],
  patch: Partial<UpdateRun>,
  actor: UpdateActor
): Promise<void> {
  // Scheitert dieser eine Schreibvorgang, bliebe der Lauf offen und sperrte
  // jedes weitere Update bis zum Neustart: deshalb mehrere Versuche.
  const done = { status, completedAt: new Date().toISOString(), ...patch };
  for (let attempt = 0; attempt < 4; attempt++) {
    const written = await updateDocument<UpdateRun>(COLLECTIONS.UPDATE_RUNS, run.$id, done).then(
      () => true,
      () => false
    );
    if (written) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  await logAudit({
    ...actor,
    action: status === 'error' ? 'update_failed' : 'update_completed',
    resource: 'update',
    resourceId: run.component,
    details: `${LABELS[run.component]}: ${patch.error ?? `${run.fromVersion ?? '?'} → ${patch.toVersion ?? '?'}`}`,
  });
  announce(
    run,
    status === 'error' ? (patch.error ?? msgid('Der Lauf nennt keinen Grund.')) : null,
    patch.toVersion ?? null
  );
}

async function execute(run: UpdateRun, actor: UpdateActor): Promise<void> {
  const log = new StepLog(run.$id);
  try {
    if (run.component === 'strix') {
      const outcome = await updateSelf(log);
      // Bei einer Übergabe bleibt der Lauf offen, der neue Strix schließt ihn.
      if (outcome === 'handover') return;
      await finish(run, 'success', { toVersion: run.fromVersion }, actor);
    } else {
      const version = await updateHaproxy(log);
      await finish(run, 'success', { toVersion: version ?? run.fromVersion }, actor);
    }
  } catch (err) {
    if (!(err instanceof UpdateFailure)) await log.add(msgid('Abbruch'), false, message(err));
    await finish(run, 'error', { error: message(err) }, actor);
  } finally {
    globalLock.__strixUpdateRunning = false;
    await checkUpdatesAfterNow().catch(() => undefined);
  }
}

/**
 * Einen mitgelieferten Bestandteil nur tauschen, wenn er von der Fassung
 * abweicht, die Strix mitbringt. Frisch nachgesehen, nicht aus der letzten
 * Prüfung: ein Klick auf eine alte Seite soll nichts Neueres überschreiben.
 */
async function assertBundleDiffers(component: Exclude<UpdateComponent, 'strix'>): Promise<void> {
  const state = await bundledImageState(component);
  const label = LABELS[component];
  if (state.relation === 'differs') return;
  if (state.relation === 'same') {
    throw new ApiError(msg('{component} läuft schon in der Fassung, die Strix mitbringt.', { component: label }), 409);
  }
  if (state.relation === 'newer') {
    throw new ApiError(
      msg('{component} läuft in einer neueren Fassung, als Strix mitbringt. Strix ersetzt sie nicht.', { component: label }),
      409
    );
  }
  if (state.relation === 'foreign') {
    throw new ApiError(
      msg('{component} läuft aus einem eigenen Abbild. Strix ersetzt es nicht.', { component: label }),
      409
    );
  }
  throw new ApiError(msg('Der Stand von {component} ist unbekannt: {error}', { component: label, error: state.error ?? '' }), 409);
}

export async function startUpdate(component: UpdateComponent, actor: UpdateActor): Promise<UpdateRun> {
  await expireStaleUpdateRuns();
  const open = await listDocuments<UpdateRun>(COLLECTIONS.UPDATE_RUNS, [
    Query.equal('status', 'running'),
    Query.limit(1),
  ]);
  // Die Zeile zählt mit, nicht nur die Sperre im Prozess: während Strix sich
  // selbst ersetzt, ist die Sperre schon frei und der Lauf noch offen.
  if (globalLock.__strixUpdateRunning || open.length > 0) {
    throw new ApiError(msg('Es läuft schon ein Update. Bitte warten, bis es fertig ist.'), 409);
  }
  // Ein Update tauscht Container, während Sicherung oder Zurückspielen sie
  // anhalten, lesen oder ersetzen: das Zurückspielen fände HAProxy nicht mehr,
  // die Sicherung bräche mit Strix ab.
  if (backupBusy()) {
    throw new ApiError(msg('Gerade läuft eine Sicherung oder ein Zurückspielen. Das Update geht danach.'), 409);
  }
  // Ohne ein `await` nach den Prüfungen: sonst kämen zwei Aufrufe zugleich hindurch.
  globalLock.__strixUpdateRunning = true;

  let run: UpdateRun;
  try {
    if (isBundled(component)) await assertBundleDiffers(component);
    run = await createDocument<UpdateRun>(COLLECTIONS.UPDATE_RUNS, {
      component,
      status: 'running',
      fromVersion: await currentVersion(component),
      fromImage: await currentImage(component),
      toVersion: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
      steps: '[]',
      error: null,
      triggeredBy: actor.userEmail,
    });
  } catch (err) {
    globalLock.__strixUpdateRunning = false;
    throw err;
  }

  await logAudit({ ...actor, action: 'update_started', resource: 'update', resourceId: component, details: LABELS[component] });
  void execute(run, actor);
  return run;
}

/**
 * Das nächtliche Update: wartet auf eine laufende Sicherung oder ein laufendes
 * anderes Update, statt für diesen Tag auszufallen. Ein Start von Hand bekommt
 * weiter die Absage.
 */
export function startUpdateWhenFree(component: UpdateComponent, actor: UpdateActor): Promise<UpdateRun> {
  return whenFree(async () => backupBusy() || (await updateRunning()), () => startUpdate(component, actor));
}

/** So lange darf die Übergabe an den Helfer dauern, bevor sie als gescheitert gilt. */
const HANDOVER_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Eine Übergabe, die nie stattfand, schließen.
 *
 * Bei einem Update von Strix bleibt der Lauf offen, bis der neue Container ihn
 * beim Start schließt. Stirbt der Helfer vorher, startet nie ein neuer
 * Container, und der Lauf bliebe für immer offen und sperrte jedes weitere
 * Update. Läuft dieser Prozess nach zehn Minuten noch, hat ihn niemand ersetzt.
 */
export async function expireStaleUpdateRuns(): Promise<void> {
  const open = await listDocuments<UpdateRun>(COLLECTIONS.UPDATE_RUNS, [
    Query.equal('status', 'running'),
    Query.limit(50),
  ]);
  for (const run of open) {
    if (run.component !== 'strix') continue;
    const steps = JSON.parse(run.steps ?? '[]') as HaproxyStep[];
    // Die Frist läuft ab der Übergabe, nicht ab dem Beginn: das Abbild zu holen
    // dauert über eine langsame Leitung länger als zehn Minuten, und der Lauf
    // gälte als gescheitert, während er noch arbeitet. Die Zeile wird mit jedem
    // Schritt geschrieben, `$updatedAt` ist also der Zeitpunkt der Übergabe.
    if (!steps.some((step) => step.label === HANDOVER_STEP)) continue;
    if (Date.now() - Date.parse(run.$updatedAt ?? run.startedAt) < HANDOVER_TIMEOUT_MS) continue;
    await reclaimOwnName();
    steps.push({
      label: msgid('Neuer Container'),
      ok: false,
      detail: msgid('Der Helfer hat den Container nicht ersetzt. Strix läuft weiter in der bisherigen Fassung.'),
    });
    await updateDocument<UpdateRun>(COLLECTIONS.UPDATE_RUNS, run.$id, {
      status: 'error',
      completedAt: new Date().toISOString(),
      steps: JSON.stringify(steps),
      error: msgid('Die Übergabe an den Helfer ist nicht zustande gekommen.'),
    });
    announce(
      run,
      msgid('Die Übergabe an den Helfer ist nicht zustande gekommen. Strix läuft weiter in der bisherigen Fassung.'),
      null
    );
  }
}

export async function listUpdateRuns(limit = 20): Promise<UpdateRun[]> {
  return listDocuments<UpdateRun>(COLLECTIONS.UPDATE_RUNS, [Query.orderDesc('startedAt'), Query.limit(limit)]);
}

/**
 * Beim Start: offene Läufe schließen.
 *
 * Ein Lauf für Strix selbst ist beim Start der Normalfall, der neue Container
 * findet ihn offen vor. Ob er gelungen ist, sagt das Abbild, in dem dieser
 * Prozess läuft. Jeder andere offene Lauf ist mit dem alten Prozess gestorben.
 *
 * Gibt zurück, wann ein Lauf für Strix selbst begann, sonst `null`: eine
 * nächtliche Sicherung, die seitdem fällig wurde, hat auf ihn gewartet und ist
 * mit dem alten Prozess verschwunden. Der Scheduler holt sie nach.
 */
export async function reconcileUpdateRuns(): Promise<string | null> {
  await reclaimOwnName();
  const open = await listDocuments<UpdateRun>(COLLECTIONS.UPDATE_RUNS, [
    Query.equal('status', 'running'),
    Query.limit(50),
  ]);
  let replacedSince: string | null = null;
  for (const run of open) {
    const completedAt = new Date().toISOString();
    if (run.component === 'strix') {
      if (replacedSince === null || run.startedAt < replacedSince) replacedSince = run.startedAt;
      const version = await currentVersion('strix');
      const steps = JSON.parse(run.steps ?? '[]') as HaproxyStep[];
      const image = await currentImage('strix');
      const changed = image !== null && image !== run.fromImage;
      steps.push(
        changed
          ? { label: msgid('Neuer Container'), ok: true, detail: `Strix ${version ?? ''} läuft.`.replace('  ', ' ') }
          : {
              label: msgid('Neuer Container'),
              ok: false,
              detail: msgid('Strix läuft weiter in der bisherigen Fassung.'),
            }
      );
      const failed = msgid('Der neue Container ist nicht gestartet, der bisherige läuft wieder.');
      await updateDocument<UpdateRun>(COLLECTIONS.UPDATE_RUNS, run.$id, {
        status: changed ? 'success' : 'error',
        toVersion: version,
        completedAt,
        steps: JSON.stringify(steps),
        error: changed ? null : failed,
      });
      announce(run, changed ? null : failed, version);
      // Das alte Abbild bliebe sonst nach jedem Update von Strix liegen. Erst
      // etwas später: der Helfer räumt den alten Container noch weg, und
      // solange der existiert, lässt sich sein Abbild nicht entfernen.
      if (changed && run.fromImage) {
        const old = run.fromImage;
        setTimeout(() => void engine.removeImage(old).catch(() => undefined), 2 * 60_000).unref?.();
      }
    } else {
      const restarted = msgid('Strix wurde während des Updates neu gestartet. Der Zustand steht unter „Updates“.');
      await updateDocument<UpdateRun>(COLLECTIONS.UPDATE_RUNS, run.$id, {
        status: 'error',
        completedAt,
        error: restarted,
      });
      announce(run, restarted, null);
    }
  }
  // Gleich prüfen und nicht erst mit der ersten Prüfung nach dem Start: bis dahin
  // stünde auf der Seite der Stand von vor dem Update.
  if (open.length > 0) void checkUpdatesAfterNow().catch(() => undefined);
  return replacedSince;
}
