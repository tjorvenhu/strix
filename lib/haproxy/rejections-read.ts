/** Die abgewiesenen Anfragen aus dem Log, mit dem Grund aus der Konfiguration (`rejections.ts`). */

import fs from 'node:fs/promises';
import { lookupCountry } from '../geoip/format';
import { geoipTable } from '../geoip/store';
import { getSSHConfig, localServer } from '../helpers';
import { sshExec } from '../ssh';
import { HAPROXY_CFG, parseGlobalSettings, parseHaproxyConfig } from './config';
import { HAPROXY_LOG_FILE } from '../haproxy-log';
import { FILTER_WINDOW, parseLogOutput, tailCommand, type RequestEntry } from './log-view';
import { groupRejections, type RejectionContext, type RejectionGroup } from './rejections';

const MAX_GROUPS = 200;

export async function rejectionContext(): Promise<RejectionContext> {
  const [text, table] = await Promise.all([fs.readFile(HAPROXY_CFG, 'utf8').catch(() => ''), geoipTable()]);
  const { protection, shield } = parseGlobalSettings(text);
  const services = parseHaproxyConfig(text);
  return {
    protection,
    adminOnly: services.some((service) => service.lockedDomains.length > 0 && !service.passwordLock && !service.userLock),
    bot: (shield !== null && shield.bot !== 'targets') || services.some((service) => service.botCheck),
    countryOf: (ip) => lookupCountry(table, ip),
  };
}

export interface RejectionsView {
  /** Wie viele Zeilen durchgesehen wurden. */
  scanned: number;
  groups: RejectionGroup[];
}

export async function readRejections(): Promise<RejectionsView> {
  const [context, output] = await Promise.all([
    rejectionContext(),
    sshExec(await getSSHConfig(localServer()), tailCommand(HAPROXY_LOG_FILE, FILTER_WINDOW), 30_000),
  ]);
  if (output.code !== 0) return { scanned: 0, groups: [] };
  const entries = parseLogOutput(output.stdout);
  const requests = entries.filter((entry): entry is RequestEntry => entry.kind === 'request');
  return { scanned: entries.length, groups: groupRejections(requests, context).slice(0, MAX_GROUPS) };
}
