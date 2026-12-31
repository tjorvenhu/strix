/**
 * Was das laufende HAProxy von angemeldeten Adressen erfährt, ohne neu zu laden: eine neue Liste, und
 * welche Verbindungen enden. Wie es an den Prozess kommt, gibt der Aufrufer mit (`lib/portal/sync.ts`,
 * `scripts/verify-portal.ts`).
 */

import { addressInNetwork } from '../geoip/networks';
import { chunks } from './blocks';
import { parseHaproxyConfig } from './config';
import { parseSessions } from './connections';
import { portalMapFile } from './portal';
import type { Ask } from './stats-socket';
import { parseStreams } from './streams';

/** Eine Liste im laufenden Prozess ersetzen, in einem Zug: dazwischen fehlt niemand. */
export async function replaceMap(ask: Ask, id: string, content: string): Promise<boolean> {
  const file = portalMapFile(id);
  const version = /New version created: (\d+)/.exec((await ask(`prepare map ${file}`)) ?? '')?.[1];
  if (!version) return false;
  // HAProxy liest höchstens 16 KB auf einmal.
  for (const lines of chunks(content.split('\n').filter(Boolean), 200)) {
    const answer = await ask(`add map @${version} ${file} <<\n${lines.join('\n')}\n`);
    if (answer === null || answer.trim() !== '') return false;
  }
  return (await ask(`commit map @${version} ${file}`))?.trim() === '';
}

/* ── Laufende Verbindungen trennen ──
 *
 * Nur wenn eine Freischaltung vor ihrem Ende wegfällt, nie beim gewöhnlichen Ablaufen. Und nur, was
 * allein über sie erlaubt war: wer auch als feste Adresse hineindarf, merkt nichts. */

interface Section {
  /** Die Backends, in denen eine Verbindung dieses Eintrags steht. */
  backends: string[];
  fixed: string[];
}

function sectionsOf(text: string): Map<string, Section> {
  const sections = new Map<string, Section>();
  for (const stream of parseStreams(text)) sections.set(stream.id, { backends: [stream.id], fixed: stream.allowedSources });
  for (const service of parseHaproxyConfig(text)) {
    // Mit Anmeldung, Passwort oder offenen Pfaden kann eine Verbindung auch anders erlaubt sein.
    if (service.userLock || service.passwordLock || service.openPaths.length > 0) continue;
    sections.set(service.id, {
      backends: [service.id, ...service.routes.map((route) => route.backend)],
      fixed: [...service.allowedIps, ...service.bypassIps],
    });
  }
  return sections;
}

/** Die Prozesse von vor einem Neuladen: sie halten ihre Verbindungen weiter offen. Gefragt werden sie über den Master-Socket. */
export async function oldWorkers(socket: Ask): Promise<Ask[]> {
  // Anders als der Stats-Socket schließt der Master-Socket nach einer Antwort nicht von selbst.
  const master: Ask = (command) => socket(`${command};quit`);
  const old = /^# old workers\n([\s\S]*?)(?=^#|$(?![\s\S]))/m.exec((await master('show proc')) ?? '')?.[1] ?? '';
  const pids = [...old.matchAll(/^(\d+)\s/gm)].map((match) => match[1]);
  return pids.map((pid) => (command) => master(`@!${pid} ${command}`));
}

/** `ended`: je Eintrag die Adressen, deren Freischaltung vor ihrem Ende wegfiel. */
export async function cutConnections(processes: readonly Ask[], text: string, ended: ReadonlyMap<string, readonly string[]>): Promise<void> {
  const sections = sectionsOf(text);
  for (const ask of processes) {
    const open = parseSessions((await ask('show sess')) ?? '');
    const doomed = [...ended].flatMap(([id, addresses]) => {
      const section = sections.get(id);
      if (!section) return [];
      return open.filter(
        ({ backend, address }) =>
          backend !== null &&
          section.backends.includes(backend) &&
          addresses.some((network) => addressInNetwork(address, network)) &&
          !section.fixed.some((network) => addressInNetwork(address, network))
      );
    });
    for (const { session } of doomed) await ask(`shutdown session ${session}`);
  }
}
