/**
 * Hilfe beim Eintragen eines Ziels: was es auf diesem Server gibt, und ob unter einer
 * Adresse etwas antwortet.
 *
 * Gefragt wird aus dem Container von Strix. Er teilt sich das Netz mit HAProxy: was von hier
 * antwortet, erreicht auch HAProxy.
 */

import net from 'node:net';
import tls from 'node:tls';
import { ApiError } from '../api';
import { engine, haproxyContainerName, ownContainer } from '../docker';
import { msg } from '../i18n/translate';
import { listenPort } from '../setup/rules';
import { isValidBackendTarget } from './config';

export interface TargetSuggestion {
  /** So, wie es ins Feld kommt. */
  target: string;
  /** Der Name des Containers. */
  name: string;
}

interface EngineContainer {
  Id: string;
  Names?: string[];
  Ports?: { IP?: string; PublicPort?: number; Type?: string }[];
}

const CHECK_MS = 2_000;
const MAX_SUGGESTIONS = 100;

/**
 * Die Container mit einem Port auf diesem Server.
 *
 * Nur veröffentlichte Ports: die Adresse eines Containers in seinem Docker-Netz ändert sich mit
 * jedem Neuanlegen, ein Ziel darauf ginge irgendwann still ins Leere. Der Stack von Strix selbst
 * fehlt, dorthin leitet niemand.
 */
export function suggestionsFrom(containers: readonly EngineContainer[], ownIds: readonly string[], ownPort: number): TargetSuggestion[] {
  const found = new Map<string, TargetSuggestion>();
  for (const container of containers) {
    const name = container.Names?.[0]?.replace(/^\//, '');
    if (!name || ownIds.some((id) => container.Id.startsWith(id) || name === id)) continue;
    for (const { IP, PublicPort, Type } of container.Ports ?? []) {
      if (!PublicPort || Type !== 'tcp' || PublicPort === ownPort) continue;
      const everywhere = !IP || IP === '0.0.0.0' || IP === '::';
      // IPv6 schreibt Strix nicht als Ziel.
      if (!everywhere && net.isIP(IP) !== 4) continue;
      const target = `${everywhere ? '127.0.0.1' : IP}:${PublicPort}`;
      if (!found.has(target)) found.set(target, { target, name });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.target.localeCompare(b.target)).slice(0, MAX_SUGGESTIONS);
}

/** Ohne Docker gibt es keine Vorschläge, und das Feld bleibt ein gewöhnliches Feld. */
export async function targetSuggestions(): Promise<TargetSuggestion[]> {
  const containers = (await engine.request('GET', '/containers/json').catch(() => [])) as EngineContainer[] | null;
  const own = [ownContainer(), haproxyContainerName()].filter((id): id is string => Boolean(id));
  return suggestionsFrom(containers ?? [], own, listenPort(process.env.PORT));
}

export interface TargetCheck {
  reachable: boolean;
  /** Ob dort HTTPS gesprochen wird. `null`: nicht zu sagen. */
  https: boolean | null;
  /** Wie lange der Verbindungsaufbau dauerte. */
  ms: number | null;
}

function connect(host: string, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = net.connect({ host, port });
    const done = (value: number | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(CHECK_MS, () => done(null));
    socket.once('connect', () => done(Math.round(performance.now() - started)));
    socket.once('error', () => done(null));
  });
}

function speaksTls(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    // Es geht nur um die Sprache, nicht um Vertrauen: ob das Zertifikat geprüft wird, entscheidet das Formular.
    const socket = tls.connect({ host, port, rejectUnauthorized: false });
    const done = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(CHECK_MS, () => done(false));
    socket.once('secureConnect', () => done(true));
    // Eine Absage in TLS ist auch eine Antwort in TLS: ohne passenden Namen lehnen manche Server ab.
    socket.once('error', (err: NodeJS.ErrnoException) => done(/^ERR_SSL_.*(ALERT|UNRECOGNIZED_NAME)/.test(err.code ?? '')));
    socket.once('close', () => resolve(false));
  });
}

/** Ob unter `host:port` etwas antwortet, und ob es HTTPS spricht. */
export async function checkTarget(value: unknown): Promise<TargetCheck> {
  const target = typeof value === 'string' ? value.trim() : '';
  if (!isValidBackendTarget(target)) {
    throw new ApiError(msg('Erwartet wird eine Adresse mit Port, etwa 10.0.0.20:8080.'));
  }
  const cut = target.lastIndexOf(':');
  const host = target.slice(0, cut);
  const port = Number(target.slice(cut + 1));
  const ms = await connect(host, port);
  if (ms === null) return { reachable: false, https: null, ms: null };
  return { reachable: true, https: await speaksTls(host, port), ms };
}
