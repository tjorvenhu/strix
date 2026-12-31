/**
 * Die beiden Container des Stacks, wie die Anwendung sie sieht.
 *
 * Die Engine selbst steht in `engine.mjs` (ohne Build, weil `bin/strix-ctl.mjs`
 * sie ebenfalls benutzt). Hier steht, welche Container gemeint sind und was
 * Strix über sie wissen will.
 */

import fs from 'node:fs';
import os from 'node:os';
import * as engine from './engine.mjs';
import { versionOf } from './registry';

export { engine };
export { DockerError } from './engine.mjs';

export function haproxyContainerName(): string {
  return process.env.STRIX_HAPROXY_CONTAINER || 'strix-haproxy';
}

let ownId: string | null | undefined;

/** Der Container, in dem Strix selbst läuft. `null` außerhalb von Docker. */
export function ownContainer(): string | null {
  if (ownId === undefined) {
    ownId = process.env.STRIX_CONTAINER || engine.ownContainerId((p) => fs.readFileSync(p, 'utf8'));
  }
  return ownId;
}

export interface ContainerInfo {
  id: string;
  name: string;
  /** Das Abbild, wie es angegeben wurde, etwa `haproxy:lts`. */
  reference: string;
  imageId: string;
  /** Digests, unter denen das lokale Abbild in einer Registry bekannt ist. */
  repoDigests: string[];
  version: string | null;
  imageCreated: string | null;
  running: boolean;
  status: string;
  health: string | null;
  startedAt: string | null;
  restartCount: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- die Antworten der Engine sind untypisiert */
/** Nur, ob er läuft und seit wann. `containerInfo` liest dazu das Abbild, und das dauert zehnmal so lange. */
export async function containerState(
  nameOrId: string
): Promise<{ id: string; running: boolean; startedAt: string | null } | null> {
  const container: any = await engine.findContainer(nameOrId);
  if (!container) return null;
  // Docker meldet in der Pause einer Neustartschleife `Running` und `Restarting` zugleich.
  // Ein Container, der immer wieder abbricht, läuft nicht.
  const running = Boolean(container.State?.Running) && !container.State?.Restarting;
  return { id: container.Id, running, startedAt: running ? (container.State?.StartedAt ?? null) : null };
}

export async function containerInfo(nameOrId: string): Promise<ContainerInfo | null> {
  const container: any = await engine.findContainer(nameOrId);
  if (!container) return null;
  const image: any = await engine.inspectImage(container.Image).catch(() => null);
  const state = container.State ?? {};
  return {
    id: container.Id,
    name: String(container.Name ?? nameOrId).replace(/^\//, ''),
    reference: container.Config?.Image ?? '',
    imageId: container.Image,
    repoDigests: (image?.RepoDigests ?? []).map((entry: string) => entry.slice(entry.indexOf('@') + 1)),
    version: versionOf(image?.Config?.Env, image?.Config?.Labels),
    imageCreated: image?.Created ?? null,
    // Docker meldet in der Pause einer Neustartschleife `Running` und
    // `Restarting` zugleich. Ein Container, der immer wieder abbricht, läuft nicht.
    running: Boolean(state.Running) && !state.Restarting,
    status: state.Status ?? 'unbekannt',
    health: state.Health?.Status ?? null,
    startedAt: state.Running && !state.Restarting ? (state.StartedAt ?? null) : null,
    restartCount: Number(container.RestartCount ?? 0),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Die einmaligen Container für Prüfung, Sicherung und Bereitlegen. Am Ende steht, wann sie entstanden. */
const HELPER = /^\/strix-(?:backup|check|restore-stage)-(\d{13})$/;
/** Länger als jede Frist, die ein Helfer hat. */
const HELPER_MAX_AGE_MS = 60 * 60_000;

/**
 * Helfer wegräumen, deren Strix gestorben ist, bevor es das selbst tun konnte. Erst nach
 * einer Stunde: auf demselben Docker kann noch ein anderes Strix laufen, das seinen braucht.
 */
export async function removeStaleHelpers(now = Date.now()): Promise<void> {
  const all = (await engine.request('GET', '/containers/json', { query: { all: true } })) as { Id: string; Names?: string[] }[] | null;
  for (const entry of all ?? []) {
    const born = entry.Names?.map((name) => HELPER.exec(name)?.[1]).find(Boolean);
    if (born && now - Number(born) > HELPER_MAX_AGE_MS) await engine.removeContainer(entry.Id, { force: true });
  }
}

/** Die Architektur, wie Registries sie nennen. */
export function registryArchitecture(): string {
  const arch = os.arch();
  if (arch === 'x64') return 'amd64';
  if (arch === 'arm') return 'arm';
  return arch;
}

/** Ob die Engine erreichbar ist. Ohne sie gibt es weder Prüfen noch Updates. */
export async function dockerAvailable(): Promise<{ ok: true; version: string } | { ok: false; error: string }> {
  try {
    const info = (await engine.version()) as { Version?: string };
    return { ok: true, version: info.Version ?? 'unbekannt' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
