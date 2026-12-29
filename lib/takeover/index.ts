/**
 * Ein HAProxy, das auf einem Host läuft, als Ganzes übernehmen: Konfiguration, Zertifikate,
 * Fehlerseiten und die Einträge zur Erneuerung (docs/reverse-proxy.md, „Ein HAProxy vom Host übernehmen“).
 *
 * Nur für die Oberfläche. Über API und MCP gibt es das bewusst nicht: es geschieht einmal, das
 * Archiv trägt private Schlüssel, und die Vorschau soll ein Mensch ansehen.
 */

import fs from 'node:fs';
import { ApiError } from '../api';
import { logAudit } from '../audit';
import { displayName } from '../backup/restore';
import { localServer } from '../helpers';
import { msg, type Translatable, type Params } from '../i18n/translate';
import { maskSecrets } from '../haproxy/config-secrets';
import { diffLines, type LineDiff } from '../haproxy/line-diff';
import { startHaproxyRun, type HaproxyActor } from '../haproxy/runner';
import { withProxyLockLocal } from '../haproxy/provision';
import type { TrialPort } from '../haproxy/trial-ports';
import { getSettings } from '../settings';
import { assertProxyWritable, getSyncRole } from '../sync/role';
import { receiveFile } from '../upload';
import { TAKEOVER_MAX_BYTES, TakeoverArchiveError } from './archive';
import type { ConfigNote } from './host-config';
import type { TakeoverCertificate, TakeoverTarget } from './plan';
import { checkBeside, completeTakeover, computeTakeover, newArchiveId, surfaceRefusal, trialChoice } from './run';
import { ARCHIVE, discardStagedTakeover, readStagedTakeover, takeoverPath, writeStagedTakeover, type StagedTakeover } from './staged';

type Translate = (text: Translatable, params?: Params) => string;

type Shown<T extends { reason: unknown }> = Omit<T, 'reason'> & { reason: string };

export interface TakeoverPreview {
  archive: StagedTakeover;
  fingerprint: string;
  targets: TakeoverTarget[];
  changed: Shown<ConfigNote>[];
  notes: Shown<ConfigNote>[];
  missing: { path: string; line: number }[];
  certificates: (Omit<TakeoverCertificate, 'reason'> & { reason: string | null })[];
  uncovered: string[];
  replaced: string[];
  /** Von der Datei des alten Servers zu der, die eingesetzt wird. Ohne Geheimnisse. */
  diff: LineDiff;
  check: { ok: boolean; detail: string };
  trial: { ports: TrialPort[]; busy: number[] | null };
  /** Warum es so nicht geht. Leer: es kann losgehen. */
  blockers: string[];
}

export interface TakeoverOverview {
  maxBytes: number;
  preview: TakeoverPreview | null;
  /** Das Archiv liegt bereit, lässt sich aber nicht auswerten. */
  error: string | null;
}

export async function stageTakeover(
  body: ReadableStream<Uint8Array> | null,
  rawName: string | null,
  actor: HaproxyActor
): Promise<void> {
  await assertProxyWritable();
  if (!body) throw new ApiError(msg('Es kam keine Datei an.'));
  discardStagedTakeover();
  fs.mkdirSync(takeoverPath(), { recursive: true, mode: 0o700 });
  const sizeBytes = await receiveFile(
    body,
    takeoverPath(ARCHIVE),
    TAKEOVER_MAX_BYTES,
    msg('Das Archiv ist größer als {max}. Für Konfiguration und Zertifikate ist das zu viel.', { max: `${TAKEOVER_MAX_BYTES / 1024 / 1024} MB` })
  );
  const staged: StagedTakeover = {
    id: newArchiveId(),
    name: displayName(rawName),
    sizeBytes,
    stagedAt: new Date().toISOString(),
    stagedBy: actor.email,
  };
  writeStagedTakeover(staged);
  try {
    await computeTakeover(localServer(), staged.id);
  } catch (err) {
    // Ein Archiv, das nicht zu lesen ist, bleibt nicht liegen.
    discardStagedTakeover();
    throw err instanceof TakeoverArchiveError ? new ApiError(err.reason) : err;
  }
  await logAudit({
    userId: actor.userId,
    userEmail: actor.email,
    action: 'haproxy_takeover_checked',
    resource: 'server',
    resourceId: localServer().$id,
    details: `${staged.name} (${staged.sizeBytes} Bytes)`,
    ip: actor.ip ?? undefined,
  });
}

async function preview(staged: StagedTakeover, t: Translate): Promise<TakeoverPreview> {
  const server = localServer();
  const protection = { publicUrl: (await getSettings()).publicUrl };
  // Hinter der Sperre: geprüft wird mit Dateien, die ein laufender Vorgang gerade ändern könnte.
  return withProxyLockLocal(server.$id, async () => {
    const state = await computeTakeover(server, staged.id);
    const complete = await completeTakeover(server, state);
    const check = complete.ok
      ? await checkBeside(server, complete.config, complete.haproxy)
      : { ok: false, detail: complete.detail };
    const config = complete.ok ? complete.config : state.config;
    const { ports, busy } = await trialChoice(server, config);
    const diff = diffLines(state.original, config);
    const { report } = state;
    const surface = surfaceRefusal(state, protection);
    const shown = (entry: ConfigNote) => ({ ...entry, reason: t(entry.reason) });
    return {
      archive: staged,
      fingerprint: state.fingerprint,
      targets: report.targets,
      changed: report.changed.map(shown),
      notes: report.notes.map(shown),
      missing: report.missing,
      certificates: report.certificates.map((cert) => ({ ...cert, reason: cert.reason && t(cert.reason) })),
      uncovered: report.uncovered,
      replaced: report.replaced,
      diff: { ...diff, hunks: diff.hunks.map((hunk) => hunk.map((line) => ({ ...line, text: maskSecrets(line.text) }))) },
      check,
      trial: { ports, busy },
      blockers: [
        ...(check.ok ? [] : [t(msg('HAProxy lehnt die Datei ab. Die Gründe stehen bei der Prüfung.'))]),
        ...(surface ? [t(surface)] : []),
      ],
    };
  });
}

export async function takeoverOverview(t: Translate): Promise<TakeoverOverview> {
  const staged = readStagedTakeover();
  if (!staged) return { maxBytes: TAKEOVER_MAX_BYTES, preview: null, error: null };
  try {
    return { maxBytes: TAKEOVER_MAX_BYTES, preview: await preview(staged, t), error: null };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return { maxBytes: TAKEOVER_MAX_BYTES, preview: null, error: t({ text: err.text, params: err.params }) };
  }
}

export async function startTakeover(
  body: { id?: unknown; fingerprint?: unknown; trial?: unknown },
  actor: HaproxyActor
): Promise<{ runId: string; serverId: string }> {
  await assertProxyWritable();
  const staged = readStagedTakeover();
  if (!staged || staged.id !== body.id) {
    throw new ApiError(msg('Das Archiv liegt nicht mehr bereit. Bitte laden Sie es erneut hoch.'), 409);
  }
  const server = localServer();
  const state = await computeTakeover(server, staged.id);
  if (state.fingerprint !== body.fingerprint) {
    throw new ApiError(msg('Der Stand hat sich seit der Vorschau geändert. Bitte die Vorschau neu laden.'), 409);
  }
  const protection = { publicUrl: (await getSettings()).publicUrl };
  const refusal = surfaceRefusal(state, protection);
  if (refusal) throw new ApiError(refusal, 409);

  const trial = body.trial === true;
  // Der Abgleich überträgt die Datei, wie sie ist: auch die Folgeknoten lauschten dann daneben.
  if (trial && (await getSyncRole()) === 'primary') {
    throw new ApiError(
      msg('Dieser Knoten ist ein Hauptknoten. Eine Probe auf anderen Ports nähme auch die Folgeknoten vom Netz. Übernehmen Sie ohne Probe oder schalten Sie den Abgleich vorher ab.'),
      409
    );
  }
  const { targets, certificates } = state.report;
  const run = await startHaproxyRun({
    server,
    action: 'takeover',
    serviceId: 'haproxy.cfg',
    protection,
    takeover: {
      archiveId: staged.id,
      archiveName: staged.name,
      fingerprint: state.fingerprint,
      trial,
      summary: `${targets.length} Einträge und ${certificates.length} Zertifikate${trial ? ', zur Probe auf anderen Ports' : ''}`,
    },
    actor,
  });
  return { runId: run.$id, serverId: server.$id };
}

export { discardStagedTakeover };
