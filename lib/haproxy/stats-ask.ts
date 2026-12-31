import { localServer } from '../helpers';
import { readConfiguredStatsSocket, rememberedStatsSocket } from './stats-collect';
import { askStatsSocket } from './stats-socket';

/** Ein Kommando an das laufende HAProxy. `null`: es antwortet nicht oder hat keinen Stats-Socket. */
export async function askHaproxy(command: string, timeoutMs = 3000): Promise<string | null> {
  const server = localServer();
  const socket = rememberedStatsSocket(server.$id) ?? (await readConfiguredStatsSocket(server).catch(() => null));
  return socket ? askStatsSocket(socket, command, timeoutMs).catch(() => null) : null;
}
