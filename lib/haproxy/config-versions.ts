/**
 * Fassungen von `haproxy.cfg`: auflisten, mit heute vergleichen, zurückholen.
 *
 * Oberfläche (`/api/haproxy/versions`), interne API und MCP-Server rufen
 * dieselben Funktionen. Gespeichert wird in `config-version-store.ts`.
 *
 * Nichts hier gibt den Text einer Fassung heraus. Der Unterschied trägt nur die
 * geänderten Zeilen mit etwas Umgebung, und Hashes und Schlüssel darin sind
 * ausgeblendet (`config-secrets.ts`), für alle drei Aufrufer gleich.
 *
 * Zurückgeholt wird als gewöhnlicher Lauf (`startHaproxyRun`). Das Audit
 * schreibt der Lauf.
 */

import { renameConfig } from '../legacy/config';
import { ApiError } from '../api';
import { sha256Hex } from '../crypto';
import { getDocument, listDocuments, NotFoundError, Query, type WithMeta } from '../db';
import { lookupCountry } from '../geoip/format';
import { geoipTable } from '../geoip/store';
import { getSSHConfig, localServer } from '../helpers';
import { msg, type Message } from '../i18n/translate';
import { getSettings } from '../settings';
import { assertProxyWritable } from '../sync/role';
import { COLLECTIONS, type ConfigVersionCause, type HaproxyConfigVersion, type HaproxyRun } from '../types';
import { HAPROXY_CFG, parseGlobalSettings, parseHaproxyConfig } from './config';
import { maskSecrets } from './config-secrets';
import { listVersions, openConfig, readConfigText, VERSIONS_KEEP } from './config-version-store';
import { diffLines, type LineDiff } from './line-diff';
import { surfaceTarget } from './protected';
import { readProxyFrom } from './listeners';
import { countryLockout, lockoutReason, proxyProtocolWarning } from './protection-guard';
import { precheckRestore } from './provision';
import { fromTrialPorts, inRealPorts } from './trial-ports';
import { startHaproxyRun, type HaproxyActor } from './runner';

export interface ConfigVersionView {
  id: string;
  /** Wann der Stand zuletzt eingesetzt oder festgehalten wurde. */
  savedAt: string;
  /** Wann es ihn zum ersten Mal gab. Gleich `savedAt`, wenn er nie wiederkam. */
  firstSavedAt: string;
  cause: ConfigVersionCause;
  by: string | null;
  subject: string | null;
  /** `null` auch dann, wenn der Lauf schon aufgeräumt ist. */
  runId: string | null;
  sha256: string;
  lines: number;
  /** Dieser Stand steht jetzt in `haproxy.cfg`. */
  current: boolean;
}

export interface ConfigVersionList {
  versions: ConfigVersionView[];
  /** So viele bleiben höchstens stehen. */
  keep: number;
  /** `haproxy.cfg` entspricht keiner Fassung: außerhalb von Strix geändert. `null`: nicht lesbar oder noch keine Fassung. */
  changedOutside: boolean | null;
}

function view(row: WithMeta<HaproxyConfigVersion>, currentSha: string | null, runs?: Set<string>): ConfigVersionView {
  // Festgehalten und angelegt wird im selben Zug: ein paar Millisekunden sind kein früheres Mal.
  const again = Date.parse(row.savedAt) - Date.parse(row.$createdAt) > 1000;
  return {
    id: row.$id,
    savedAt: row.savedAt,
    firstSavedAt: again ? row.$createdAt : row.savedAt,
    cause: row.cause,
    by: row.by,
    subject: row.subject,
    runId: row.runId && (!runs || runs.has(row.runId)) ? row.runId : null,
    sha256: row.sha256,
    lines: row.lines,
    current: row.sha256 === currentSha,
  };
}

async function currentText(): Promise<string | null> {
  return readConfigText(await getSSHConfig(localServer()));
}

export async function listConfigVersions(): Promise<ConfigVersionList> {
  const [rows, text] = await Promise.all([listVersions(), currentText()]);
  const runIds = [...new Set(rows.map((row) => row.runId).filter((id): id is string => id !== null))];
  const runs = runIds.length
    ? await listDocuments<HaproxyRun>(COLLECTIONS.HAPROXY_RUNS, [Query.equal('$id', runIds), Query.limit(runIds.length)])
    : [];
  const known = new Set(runs.map((run) => run.$id));
  const sha = text === null ? null : sha256Hex(text);
  const versions = rows.map((row) => view(row, sha, known));
  return {
    versions,
    keep: VERSIONS_KEEP,
    changedOutside: sha === null || versions.length === 0 ? null : !versions.some((version) => version.current),
  };
}

/**
 * Eine Fassung, wie sie heute eingesetzt würde: mit den heutigen Bezeichnern und auf den Ports, auf
 * denen HAProxy heute lauscht. Eine aus der Zeit einer Probe nähme die Ziele sonst vom Netz.
 */
async function versionWithText(
  id: string,
  today: string | null
): Promise<{ row: WithMeta<HaproxyConfigVersion>; text: string }> {
  let row: WithMeta<HaproxyConfigVersion>;
  try {
    row = await getDocument<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, id);
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    throw new ApiError(msg('Diese Fassung gibt es nicht mehr. Strix behält die letzten {count}.', { count: VERSIONS_KEEP }), 404);
  }
  try {
    const text = renameConfig(openConfig(row.content));
    return { row, text: today === null ? text : inRealPorts(today, () => fromTrialPorts(text)) };
  } catch {
    throw new ApiError(
      msg('Diese Fassung lässt sich nicht entschlüsseln. Sie wurde mit einem anderen Schlüssel gespeichert.'),
      409
    );
  }
}

export interface ConfigVersionDiff {
  version: ConfigVersionView;
  /**
   * Von heute zur Fassung, also das, was das Zurückholen täte: `added` kommt
   * dazu, `removed` fällt weg.
   */
  diff: LineDiff;
}

export async function getConfigVersionDiff(id: string): Promise<ConfigVersionDiff> {
  const today = await currentText();
  const { row, text } = await versionWithText(id, today);
  if (today === null) throw new ApiError(msg('{file} ist nicht lesbar.', { file: HAPROXY_CFG }), 502);
  const diff = diffLines(today, text);
  return {
    version: view(row, sha256Hex(today)),
    // Erst vergleichen, dann ausblenden: sonst sähe ein geändertes Passwort aus wie keine Änderung.
    diff: { ...diff, hunks: diff.hunks.map((hunk) => hunk.map((line) => ({ ...line, text: maskSecrets(line.text) }))) },
  };
}

/** Wie beim Speichern der Einstellungen: ob mit der Fassung die Verbindung des Aufrufers abreißen könnte. */
const cutsConnection = (today: string | null, text: string, ip: string | null): Message | null =>
  proxyProtocolWarning(readProxyFrom(today ?? '') ?? [], readProxyFrom(text) ?? [], ip);

/** Dieselbe Frage vorab, für die Rückfrage der Oberfläche. */
export async function restoreWarning(id: string, ip: string | null): Promise<Message | null> {
  const today = await currentText();
  return cutsConnection(today, (await versionWithText(id, today)).text, ip);
}

/**
 * Eine Fassung zurückholen. Was sich ohne Schreiben sagen lässt, kommt als Fehler zurück. `confirmProxyProtocol`: der
 * Aufrufer kennt die Warnung zum PROXY-Protokoll und will es trotzdem.
 */
export async function startConfigRestore(
  id: string,
  actor: HaproxyActor,
  confirmProxyProtocol: boolean
): Promise<{ runId: string; serverId: string; versionId: string }> {
  await assertProxyWritable();
  const server = localServer();
  const today = await currentText();
  const { row, text } = await versionWithText(id, today);
  const protection = { publicUrl: (await getSettings()).publicUrl };

  // Wie beim Speichern des Zugriffsschutzes: eine alte Sperre soll nicht den treffen, der sie zurückholt.
  const { protection: access, formerExempt } = parseGlobalSettings(text);
  if (actor.ip) {
    const caller = { ip: actor.ip, country: lookupCountry(await geoipTable(), actor.ip) };
    const services = parseHaproxyConfig(text);
    const surface = services.find((service) => service.id === surfaceTarget(services, protection)?.serviceId);
    const lockout = (access && lockoutReason(access, caller, formerExempt)) ?? (surface ? countryLockout(surface, caller) : null);
    if (lockout) throw new ApiError(lockout, 409);
  }

  await precheckRestore(server, text, protection);
  const warning = confirmProxyProtocol ? null : cutsConnection(today, text, actor.ip ?? null);
  if (warning) throw new ApiError(warning, 409);
  const run = await startHaproxyRun({
    server,
    action: 'version-restore',
    serviceId: 'haproxy.cfg',
    protection,
    restore: { savedAt: row.savedAt, text },
    actor,
  });
  return { runId: run.$id, serverId: server.$id, versionId: row.$id };
}
