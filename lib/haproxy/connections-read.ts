import fs from 'node:fs/promises';
import { ApiError } from '../api';
import { lookupCountry } from '../geoip/format';
import { geoipTable } from '../geoip/store';
import { getSSHConfig, localServer } from '../helpers';
import { msg } from '../i18n/translate';
import { buildCommand } from '../shell';
import { sshExec } from '../ssh';
import { HAPROXY_CFG } from './config';
import { groupConnections, parseEstablished, parseSessions, type ConnectionsView } from './connections';
import { readConfiguredStatsSocket, rememberedStatsSocket } from './stats-collect';
import { askStatsSocket } from './stats-socket';
import { addressInNetwork } from '../geoip/networks';
import { readProxyFrom } from './listeners';
import { parseBindPorts } from './streams';

const PROBE_MS = 5_000;

/** Die offenen Verbindungen in diesem Moment. Woraus sie entstehen, steht in `connections.ts`. */
export async function readConnections(scope?: string): Promise<ConnectionsView> {
  const server = localServer();
  const ssh = await getSSHConfig(server);
  const socket = rememberedStatsSocket(server.$id) ?? (await readConfiguredStatsSocket(server).catch(() => null));
  const [sessions, established, config, table] = await Promise.all([
    socket ? askStatsSocket(socket, 'show sess', PROBE_MS).catch(() => null) : null,
    sshExec(ssh, buildCommand(['ss', '-Htn', 'state', 'established']), PROBE_MS).catch(() => null),
    fs.readFile(HAPROXY_CFG, 'utf8').catch(() => ''),
    geoipTable(),
  ]);
  if (sessions === null) throw new ApiError(msg('HAProxy antwortet gerade nicht.'), 502);

  const binds = parseBindPorts(config);
  // Ein Load Balancer davor ist kein Besucher. Wer hinter ihm steht, weiß nur HAProxy, und nur, solange etwas läuft.
  const relays = readProxyFrom(config) ?? [];
  const isVisitor = (address: string) => !relays.some((network) => addressInNetwork(address, network));
  return groupConnections({
    streams: parseSessions(sessions),
    tcp:
      established?.code === 0
        ? (parseEstablished(established.stdout, new Set(binds.map((bind) => bind.port)))?.filter(({ address }) => isVisitor(address)) ?? null)
        : null,
    scope,
    portTargets: new Map(
      binds.filter((bind) => bind.section.startsWith('listen ')).map((bind) => [bind.port, bind.section.slice('listen '.length)])
    ),
    countryOf: (address) => lookupCountry(table, address),
    now: Date.now(),
  });
}
