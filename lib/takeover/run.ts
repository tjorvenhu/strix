/**
 * Den Stand vom alten Server einsetzen.
 *
 * Ein gewöhnlicher Vorgang am Proxy: hinter derselben Sperre, mit Prüfsumme, Fassung und
 * Rückweg. Nur dass nicht eine Datei wechselt, sondern beide Ordner. Dafür gibt es den Weg des
 * Abgleichs schon (`lib/sync/apply-core.ts`): der neue Stand liegt vollständig daneben, wird
 * getauscht, geprüft und geladen, und scheitert etwas davon, kommt der alte zurück, auch nach
 * einem Neustart mittendrin.
 *
 * Anders als dort wird schon vorher geprüft, in einem Ordner neben dem gültigen Stand
 * (`checkBeside`): dieselbe Prüfung zeigt die Vorschau, und was HAProxy ablehnt, wird gar nicht
 * erst getauscht.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../api';
import { getSSHConfig } from '../helpers';
import { msg, msgid, type Message } from '../i18n/translate';
import { sshExec } from '../ssh';
import { buildCommand } from '../shell';
import { getSettings } from '../settings';
import { captureConfig } from '../haproxy/config-version-store';
import { HAPROXY_CFG, parseHaproxyConfig } from '../haproxy/config';
import type { ExperimentalFeature } from '../haproxy/experimental-features';
import { portalEntries, portalMapFile } from '../haproxy/portal';
import { refuseSurfaceLoss, type SurfaceProtection } from '../haproxy/protected';
import {
  alignDerivedFiles,
  prepareConfig,
  readableProbe,
  readForeignPorts,
  StepLog,
  withProxyLock,
  type ProvisionReporter,
  type ProvisionResult,
  type ProxyProbe,
} from '../haproxy/provision';
import { parseBindPorts } from '../haproxy/streams';
import { toTrialPorts, trialOffset, trialPorts, type TrialPort } from '../haproxy/trial-ports';
import { applyUnpacked } from '../sync/apply-core';
import { collect, entryKey, ROOT_DIRS, type BundleEntry, type RootName } from '../sync/bundle';
import type { Server } from '../types';
import type { ArchiveFiles } from './archive';
import { planTakeover, takeoverFingerprint, WRITTEN_BY_STRIX, type CurrentState, type TakeoverState } from './plan';
import { discardStagedTakeover, readStagedFiles } from './staged';

const CHECK_MS = 180_000;
/** Beginnt wie die Ordner des Abgleichs mit `.strix-`: geht nie in ein Paket und bleibt beim Tausch liegen. */
const BESIDE = '/etc/haproxy/.strix-takeover';

export interface TakeoverPlan {
  archiveId: string;
  archiveName: string;
  /** Der Stand, den die Vorschau gezeigt hat. */
  fingerprint: string;
  /** Zuerst auf anderen Ports. */
  trial: boolean;
  /** Für Historie und Protokoll. */
  summary: string;
}

export interface ComputedTakeover extends TakeoverState {
  probe: ProxyProbe;
  fingerprint: string;
}

function readCurrent(probe: ProxyProbe, experimental: readonly ExperimentalFeature[]): CurrentState {
  const { entries, contents } = collect(ROOT_DIRS);
  const root = (name: RootName): ArchiveFiles =>
    new Map(
      entries
        .filter((entry) => entry.root === name && entry.type === 'file')
        .map((entry) => [entry.path, { content: contents.get(entryKey(entry))!, mode: entry.mode }])
    );
  return { config: probe.raw, haproxy: root('haproxy'), acme: root('acme'), experimental };
}

/** Aus dem bereitliegenden Archiv und dem heutigen Stand. Schreibt nichts. */
export async function computeTakeover(server: Server, archiveId: string): Promise<ComputedTakeover> {
  const files = readStagedFiles(archiveId);
  const probe = await readableProbe(server);
  const state = planTakeover(files, readCurrent(probe, (await getSettings()).experimental));
  return { ...state, probe, fingerprint: takeoverFingerprint(state, probe.digest) };
}

export interface TrialChoice {
  /** Welche Ports die Probe nähme. Leer: sie ist nicht möglich. */
  ports: TrialPort[];
  offset: number | null;
  /** Ports der neuen Datei, auf denen dieses Servers schon etwas anderes lauscht. `null`: unbekannt. */
  busy: number[] | null;
}

export async function trialChoice(server: Server, config: string): Promise<TrialChoice> {
  const foreign = await readForeignPorts(server);
  const wanted = new Set(parseBindPorts(config).map((entry) => entry.port));
  const busy = foreign && foreign.filter((port) => wanted.has(port));
  const offset = trialOffset(config, foreign ?? []);
  const shifted = offset === null ? null : toTrialPorts(config, offset);
  return shifted && shifted.fixed.length === 0
    ? { ports: trialPorts(shifted.text), offset, busy }
    : { ports: [], offset: null, busy };
}

/** Was für die Prüfung daneben liegen muss, unter Pfaden ab `/etc/haproxy`. Die Datei und ihre Listen zeigen dabei in `beside`. Rein. */
export function filesBeside(config: string, haproxy: ArchiveFiles, beside: string): Map<string, Buffer | string> {
  const inside = (text: string) => text.replaceAll('/etc/haproxy/', `${beside}/`);
  const lists = new Set([...config.matchAll(/\scrt-list\s+\/etc\/haproxy\/(\S+)/g)].map((match) => match[1]));
  return new Map<string, Buffer | string>([
    // Die angemeldeten Adressen führt jeder Knoten selbst, sie sind in keinem Archiv. Ohne die Dateien lehnte HAProxy ab.
    ...portalEntries(config).map(({ id }): [string, string] => [portalMapFile(id).slice('/etc/haproxy/'.length), '']),
    ...[...haproxy].map(([file, { content }]): [string, Buffer | string] => [file, lists.has(file) ? inside(content.toString('utf8')) : content]),
    ['haproxy.cfg', inside(config)],
  ]);
}

/**
 * `haproxy -c` auf den neuen Stand, in einem Ordner neben dem gültigen. Die Pfade darin zeigen
 * dafür in diesen Ordner, sonst prüfte HAProxy mit den Zertifikaten von heute.
 */
export async function checkBeside(server: Server, config: string, haproxy: ArchiveFiles): Promise<{ ok: boolean; detail: string }> {
  fs.rmSync(BESIDE, { recursive: true, force: true });
  try {
    fs.mkdirSync(BESIDE, { mode: 0o700 });
    for (const [file, content] of filesBeside(config, haproxy, BESIDE)) {
      const target = path.join(BESIDE, ...file.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, content, { mode: 0o600, flag: 'wx' });
    }
    const check = await sshExec(await getSSHConfig(server), buildCommand(['haproxy', '-c', '-f', `${BESIDE}/haproxy.cfg`]), CHECK_MS);
    const output = `${check.stderr}\n${check.stdout}`.replaceAll(`${BESIDE}/`, '/etc/haproxy/').trim();
    return { ok: check.code === 0, detail: output.slice(-4000) };
  } finally {
    fs.rmSync(BESIDE, { recursive: true, force: true });
  }
}

/** Ein Abbruch mitten in der Prüfung lässt Schlüssel liegen. Beim Start wegräumen. */
export function removeLeftoverCheck(): void {
  fs.rmSync(BESIDE, { recursive: true, force: true });
}

/**
 * Was Strix vor jedem Schreiben nachzieht, und die Dateien, die es dafür selbst anlegt
 * (Sperrseiten, Listen der Schutzregeln): sie stehen danach im heutigen Ordner und kommen von
 * dort in den neuen Stand.
 */
export async function completeTakeover(
  server: Server,
  state: TakeoverState
): Promise<{ ok: true; config: string; haproxy: ArchiveFiles } | { ok: false; detail: string }> {
  const ssh = await getSSHConfig(server);
  const prepared = await prepareConfig(ssh, state.config);
  if (!prepared.ok) return prepared;
  const written = collect({ haproxy: ROOT_DIRS.haproxy });
  // Im heutigen Ordner gilt weiter die heutige Fassung. Aus ihm kommt auch der Rückweg.
  await alignDerivedFiles(ssh);
  const haproxy: ArchiveFiles = new Map(state.haproxy);
  for (const entry of written.entries) {
    if (entry.type !== 'file' || !WRITTEN_BY_STRIX.test(entry.path)) continue;
    haproxy.set(entry.path, { content: written.contents.get(entryKey(entry))!, mode: entry.mode });
  }
  return { ok: true, config: prepared.text, haproxy };
}

function bundleEntries(root: RootName, files: ArchiveFiles): { entries: BundleEntry[]; contents: Map<string, Buffer> } {
  const dirs = new Set<string>();
  for (const file of files.keys()) {
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const entries: BundleEntry[] = [...dirs]
    .sort()
    .map((dir) => ({ root, path: dir, type: 'dir', mode: root === 'acme' ? 0o700 : 0o755, size: 0, sha256: '' }));
  const contents = new Map<string, Buffer>();
  for (const [file, { content, mode }] of files) {
    const entry: BundleEntry = {
      root,
      path: file,
      type: 'file',
      mode: mode || 0o600,
      size: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
    };
    entries.push(entry);
    contents.set(entryKey(entry), content);
  }
  return { entries, contents };
}

export function surfaceRefusal(state: ComputedTakeover, protection: SurfaceProtection): Message | null {
  return refuseSurfaceLoss(state.probe.services, parseHaproxyConfig(state.config), protection);
}

const CHANGED = msgid('Der Stand hat sich seit der Vorschau geändert. Bitte die Vorschau neu laden.');

export async function runTakeover(
  server: Server,
  plan: TakeoverPlan,
  protection: SurfaceProtection,
  reporter?: ProvisionReporter
): Promise<ProvisionResult> {
  return withProxyLock(server.$id, reporter, async () => {
    const steps = new StepLog(reporter);
    await steps.phase('preflight');
    const state = await computeTakeover(server, plan.archiveId);
    if (state.fingerprint !== plan.fingerprint) throw new ApiError(CHANGED, 409);
    const refusal = surfaceRefusal(state, protection);
    if (refusal) throw new ApiError(refusal, 409);

    const complete = await completeTakeover(server, state);
    if (!complete.ok) {
      await steps.push({ label: msgid('Dateien bereitlegen'), ok: false, detail: complete.detail });
      return { steps: steps.steps };
    }
    let config = complete.config;
    if (plan.trial) {
      const { offset, ports } = await trialChoice(server, config);
      if (offset === null) throw new ApiError(msg('Für die Probe ist kein freier Port zu finden.'), 409);
      config = toTrialPorts(config, offset).text;
      await steps.push({
        label: msgid('Zur Probe auf anderen Ports'),
        ok: true,
        detail: ports.map(({ port, trial }) => `${trial} statt ${port}`).join(', '),
      });
    }

    await steps.phase('checking');
    const checked = await checkBeside(server, config, complete.haproxy);
    await steps.push({
      label: checked.ok ? msgid('Neue Konfiguration geprüft') : msgid('Neue Konfiguration prüfen'),
      ok: checked.ok,
      ...(checked.ok ? {} : { detail: `${checked.detail}\nEs wurde nichts eingesetzt, die bestehende Konfiguration ist unverändert.` }),
    });
    if (!checked.ok) return { steps: steps.steps };

    await steps.phase('installing');
    const ssh = await getSSHConfig(server);
    await captureConfig(ssh, 'before');
    const haproxy = bundleEntries('haproxy', new Map([...complete.haproxy, ['haproxy.cfg', { content: Buffer.from(config), mode: 0o644 }]]));
    const acme = bundleEntries('acme', state.acme);
    const command = async (argv: string[]) => {
      const res = await sshExec(ssh, buildCommand(argv), CHECK_MS);
      return { ok: res.code === 0, detail: (res.stderr || res.stdout).trim().slice(-800) };
    };
    const applied = await applyUnpacked(
      {
        meta: {
          protocol: 0,
          seq: 0,
          fingerprint: '',
          dataFingerprint: null,
          sender: { nodeId: '', name: plan.archiveName, strixVersion: '', haproxyVersion: null, exposure: '' },
          roots: ['haproxy', 'acme'],
          skipped: [],
        },
        data: null,
        entries: [...haproxy.entries, ...acme.entries],
        contents: new Map([...haproxy.contents, ...acme.contents]),
      },
      {
        dirs: ROOT_DIRS,
        check: () => command(['haproxy', '-c', '-f', HAPROXY_CFG]),
        reload: () => command(['strix-reload']),
        onStep: (step) => steps.push(step),
      }
    );
    if (applied.ok) {
      await captureConfig(ssh, 'after');
      // Das Archiv trägt private Schlüssel und wird nicht mehr gebraucht.
      discardStagedTakeover();
    }
    return { steps: steps.steps };
  });
}

/** Nur für den Namen des Archivs auf der Platte. */
export const newArchiveId = () => randomBytes(12).toString('hex');
