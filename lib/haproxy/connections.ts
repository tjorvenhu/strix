/**
 * Die offenen Verbindungen, nach Adresse zusammengefasst.
 *
 * Zwei Quellen, weil keine allein reicht:
 *  - `show sess` am Stats-Socket kennt nur Verbindungen, über die gerade eine Anfrage läuft, dafür
 *    mit dem Ziel. Der Browser hält seine Verbindung danach minutenlang offen, und dort steht sie
 *    nicht mehr.
 *  - `ss` kennt jede TCP-Verbindung zu einem Port von HAProxy, aber kein Ziel. HTTP/3 läuft über
 *    UDP und fehlt dort.
 * Zusammen ergeben sie die Zahl, die HAProxy als offene Sitzungen seiner Eingänge zählt, also die
 * auf der Kachel „Offene Verbindungen“.
 *
 * Rein, damit es einen Test gibt. Gelesen wird in `connections-read.ts`.
 */

import { HTTPS_RELAY } from './passthrough';

export interface ActiveStream {
  /** Womit `shutdown session` sie meint. */
  session: string;
  /** `<Adresse>:<Port>`: daran erkennt man dieselbe Verbindung in beiden Quellen. */
  peer: string;
  address: string;
  /** `null`: HAProxy hat noch kein Ziel gewählt. */
  backend: string | null;
  seconds: number;
}

export interface TcpConnection {
  peer: string;
  address: string;
  localPort: number;
}

interface ConnectionTarget {
  backend: string;
  /** Wie lange die älteste Anfrage dorthin schon läuft. */
  seconds: number;
}

export interface ConnectionGroup {
  address: string;
  country: string | null;
  connections: number;
  /** Wohin gerade etwas läuft. Leer: alle Verbindungen warten. */
  targets: ConnectionTarget[];
}

export interface ConnectionsView {
  at: string;
  total: number;
  /** Davon mit laufender Anfrage. */
  active: number;
  addresses: number;
  /** Ob auch wartende Verbindungen gezählt sind. */
  complete: boolean;
  groups: ConnectionGroup[];
}

const MAX_GROUPS = 200;

/** `[::ffff:192.0.2.1]:443`, `192.0.2.1:443` und `2001:db8::1:443`: der Port steht hinter dem letzten Doppelpunkt. */
function split(value: string): { address: string; port: number } | null {
  const cut = value.lastIndexOf(':');
  const port = Number(value.slice(cut + 1));
  if (cut < 1 || !Number.isInteger(port) || port <= 0) return null;
  const address = value
    .slice(0, cut)
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
    .replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
    .toLowerCase();
  return { address, port };
}

/** `4s`, `1m3s`, `2h5m`, `3d4h`: so schreibt HAProxy ein Alter. */
export function ageSeconds(text: string): number {
  const unit: Record<string, number> = { d: 86_400, h: 3600, m: 60, s: 1 };
  return [...text.matchAll(/(\d+)([dhms])/g)].reduce((sum, [, count, name]) => sum + Number(count) * unit[name], 0);
}

/** Zeilen wie `0x7f…: proto=tcpv4 src=192.0.2.1:44746 fe=public_https be=blog srv=server1 … age=4s …`. */
export function parseSessions(text: string): ActiveStream[] {
  const streams: ActiveStream[] = [];
  for (const line of text.split('\n')) {
    const field = (name: string) => new RegExp(`\\s${name}=(\\S+)`).exec(line)?.[1];
    const source = split(field('src') ?? '');
    // Der eigene Aufruf am Socket steht als `src=unix:3 fe=GLOBAL` mit in der Liste.
    if (!source || source.address === 'unix' || field('fe') === 'GLOBAL') continue;
    const backend = field('be');
    // Dieselbe Verbindung steht mit derselben Adresse noch einmal da, an `public_https`.
    if (backend === HTTPS_RELAY) continue;
    streams.push({
      session: line.slice(0, line.indexOf(':')).trim(),
      peer: `${source.address}:${source.port}`,
      address: source.address,
      backend: !backend || backend === '<NONE>' ? null : backend,
      seconds: ageSeconds(field('age') ?? ''),
    });
  }
  return streams;
}

/**
 * Aus `ss -Htn state established`: Verbindungen zu einem Port, auf dem HAProxy lauscht. `null`, wenn
 * `ss` nichts sagt: das heißt unbekannt und nicht „keine“.
 */
export function parseEstablished(output: string, ports: ReadonlySet<number>): TcpConnection[] | null {
  if (output.trim() === '') return null;
  const connections: TcpConnection[] = [];
  for (const line of output.split('\n')) {
    // Mit einem Filter auf den Zustand lässt `ss` dessen Spalte weg: zwei Zähler, dann hier und dort.
    const [local, remote] = line.trim().split(/\s+/).slice(2, 4).map(split);
    if (!local || !remote || !ports.has(local.port)) continue;
    connections.push({ peer: `${remote.address}:${remote.port}`, address: remote.address, localPort: local.port });
  }
  return connections;
}

export function groupConnections({
  streams,
  tcp,
  scope,
  portTargets,
  countryOf,
  now,
}: {
  streams: readonly ActiveStream[];
  tcp: readonly TcpConnection[] | null;
  /** Nur, wer gerade etwas von diesem Abschnitt lädt. */
  scope?: string;
  /** Welcher Abschnitt einen Port allein bedient (TCP-Weiterleitungen). */
  portTargets: ReadonlyMap<number, string>;
  countryOf: (address: string) => string | null;
  now: number;
}): ConnectionsView {
  const wanted = scope ? streams.filter((stream) => stream.backend === scope) : streams;
  const groups = new Map<string, { peers: Set<string>; targets: Map<string, number> }>();
  const groupOf = (address: string) => {
    let group = groups.get(address);
    if (!group) groups.set(address, (group = { peers: new Set(), targets: new Map() }));
    return group;
  };

  const active = new Set<string>();
  for (const stream of wanted) {
    const group = groupOf(stream.address);
    group.peers.add(stream.peer);
    active.add(stream.peer);
    if (stream.backend) group.targets.set(stream.backend, Math.max(group.targets.get(stream.backend) ?? 0, stream.seconds));
  }
  for (const connection of tcp ?? []) {
    const target = portTargets.get(connection.localPort);
    // Eine wartende Verbindung gehört zu keinem Ziel, außer ihr Port hat nur eines.
    if (scope && target !== scope && !active.has(connection.peer)) continue;
    groupOf(connection.address).peers.add(connection.peer);
  }

  const all = [...groups]
    .map(([address, { peers, targets }]) => ({
      address,
      country: countryOf(address),
      connections: peers.size,
      targets: [...targets].map(([backend, seconds]) => ({ backend, seconds })).sort((a, b) => b.seconds - a.seconds),
    }))
    .sort((a, b) => b.connections - a.connections || b.targets.length - a.targets.length || a.address.localeCompare(b.address));

  return {
    at: new Date(now).toISOString(),
    total: all.reduce((sum, group) => sum + group.connections, 0),
    active: active.size,
    addresses: all.length,
    complete: tcp !== null,
    groups: all.slice(0, MAX_GROUPS),
  };
}
