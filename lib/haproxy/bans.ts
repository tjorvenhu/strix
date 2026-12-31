/**
 * Wen die Schutzregeln gerade sperren: die `stick-table`s von `strix_bans` und
 * `strix_caught`, gelesen und geleert über den Stats-Socket. Nichts davon liegt in der
 * Datenbank. Die Tabellen gehören dem laufenden Prozess: nach einem Neuladen von HAProxy sind sie leer,
 * und wer weitermacht, ist nach denselben Treffern wieder gesperrt.
 */

import { isIP } from 'node:net';
import { ApiError } from '../api';
import { msg } from '../i18n/translate';
import { localServer } from '../helpers';
import { readConfiguredStatsSocket, rememberedStatsSocket } from './stats-collect';
import { askStatsSocket } from './stats-socket';
import { BANS_BACKEND, CAUGHT_BACKEND, WATCH_BACKEND } from './shield';

export interface ShieldHit {
  address: string;
  /** `pattern`: Treffer der Angriffsmuster. `behaviour`: gesperrt nach auffälligem Verhalten. */
  reason: 'pattern' | 'behaviour';
  hits: number;
  /** Sekunden bis die Adresse herausfällt, wenn nichts mehr kommt. */
  expiresIn: number;
}

/** IPv4 steht in der Tabelle als `::ffff:192.0.2.1`. */
function plainAddress(key: string): string {
  return key.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
}

/** Zeilen wie `0x7f…: key=::ffff:192.0.2.1 use=0 exp=3599123 shard=0 gpc0=4`. */
export function parseBanTable(text: string, reason: ShieldHit['reason'] = 'pattern'): ShieldHit[] {
  const hits: ShieldHit[] = [];
  for (const line of text.split('\n')) {
    const key = /\bkey=(\S+)/.exec(line)?.[1];
    if (!key) continue;
    hits.push({
      address: plainAddress(key),
      reason,
      hits: Number(/\bgpc0=(\d+)/.exec(line)?.[1] ?? 0),
      expiresIn: Math.round(Number(/\bexp=(\d+)/.exec(line)?.[1] ?? 0) / 1000),
    });
  }
  return hits.sort((a, b) => b.hits - a.hits || a.address.localeCompare(b.address));
}

type Ask = (command: string) => Promise<string | null>;

/** Ein Kommando an das laufende HAProxy. `null`: es antwortet nicht. */
export async function askHaproxy(command: string): Promise<string | null> {
  const server = localServer();
  const socket = rememberedStatsSocket(server.$id) ?? (await readConfiguredStatsSocket(server).catch(() => null));
  if (!socket) return null;
  try {
    return await askStatsSocket(socket, command, 3000);
  } catch {
    return null;
  }
}

/** `null`: HAProxy antwortet nicht. Eine leere Liste heißt dagegen: niemand. */
export async function listShieldHits(): Promise<ShieldHit[] | null> {
  const [patterns, behaviour] = await Promise.all([
    askHaproxy(`show table ${BANS_BACKEND}`),
    askHaproxy(`show table ${CAUGHT_BACKEND}`),
  ]);
  if (patterns === null || behaviour === null) return null;
  // Ohne die Regel gibt es die Tabelle nicht: „No such table".
  return [...parseBanTable(behaviour, 'behaviour'), ...parseBanTable(patterns)];
}

/** Was die Tabellen zählen. `set table` lehnt einen Zähler ab, den eine Tabelle nicht führt. */
const COUNTERS: Record<string, readonly string[]> = {
  [BANS_BACKEND]: ['gpc0'],
  [WATCH_BACKEND]: ['gpc0', 'gpc0_rate', 'gpc1', 'gpc1_rate'],
  [CAUGHT_BACKEND]: ['gpc0'],
};
/** So viele Kommandos gehen in eine Zeile: HAProxy liest höchstens 16 KB auf einmal. */
const BATCH = 50;

/**
 * Eine Tabelle leeren. Einen Eintrag, über den noch eine Anfrage läuft (ein offener WebSocket),
 * entfernt HAProxy nicht: mit `key` meldet es „Entry currently in use“, ohne überspringt es ihn
 * still. Die Adresse wäre mit der nächsten Anfrage wieder gesperrt, also gehen ihre Zähler auf 0.
 */
async function emptyTable(table: string, key: string, send: Ask): Promise<void> {
  const say = async (command: string) => {
    const answer = await send(command);
    if (answer === null) throw new ApiError(msg('HAProxy antwortet gerade nicht.'), 502);
    return answer.trim();
  };
  const cleared = await say(`clear table ${table}${key}`);
  // Ohne die Regel gibt es die Tabelle nicht.
  if (/^No such table/i.test(cleared)) return;
  const failed = (detail: string) =>
    new ApiError(msg('Die Sperre ließ sich nicht aufheben. HAProxy meldet: {detail}', { detail }), 502);
  if (cleared && !/currently in use/i.test(cleared)) throw failed(cleared);

  const left = [...(await say(`show table ${table}${key}`)).matchAll(/\bkey=(\S+) use=[1-9]/g)].map(([, entry]) => entry);
  const zeros = COUNTERS[table].map((name) => `data.${name} 0`).join(' ');
  for (let i = 0; i < left.length; i += BATCH) {
    const answer = await say(left.slice(i, i + BATCH).map((entry) => `set table ${table} key ${entry} ${zeros}`).join(';'));
    if (answer) throw failed(answer.split('\n')[0]);
  }
}

/** Eine Adresse freigeben, oder ohne Angabe alle. */
export async function clearShieldHits(address: string | null, send: Ask = askHaproxy): Promise<void> {
  if (address !== null && isIP(address) === 0) {
    throw new ApiError(msg('Keine gültige Adresse: {address}.', { address }));
  }
  const key = address === null ? '' : ` key ${isIP(address) === 4 ? `::ffff:${address}` : address}`;
  // Auch die Zähler des Verhaltens: sonst wäre die Adresse mit der nächsten Anfrage wieder gesperrt.
  await Promise.all([BANS_BACKEND, WATCH_BACKEND, CAUGHT_BACKEND].map((table) => emptyTable(table, key, send)));
}
