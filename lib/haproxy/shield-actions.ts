/** Die Schutzregeln für Oberfläche, interne API und MCP: ein Stand, eine Freigabe. */

import { logAudit } from '../audit';
import { msgid } from '../i18n/translate';
import { getServer, LOCAL_SERVER_ID } from '../helpers';
import { probeProxy } from './provision';
import { parseGlobalSettings, publicShield, scopeSlug } from './config';
import { clearShieldHits, listShieldHits, type ShieldHit } from './bans';
import { guessShield, type ShieldSettings } from './shield';
import type { HaproxyActor } from './runner';

export interface ShieldOverview {
  /** `null`: der Block steht von Hand geändert in der Datei, oder sie ist nicht lesbar (`error`). */
  settings: ShieldSettings | null;
  /** Bei `settings: null`: was der geänderte Block bedeutet, soweit erkennbar. */
  guess: ShieldSettings | null;
  error: string | null;
  /** Adressen mit Treffern, die meisten zuerst. `null`: HAProxy antwortet nicht. */
  hits: ShieldHit[] | null;
  /** Ziele mit eigenem Schalter für die Bot-Prüfung. */
  targets: { id: string; scope: string | null; scopeSlug: string | null; domains: string[]; botCheck: boolean }[];
}

export async function readShield(): Promise<ShieldOverview> {
  const server = await getServer(LOCAL_SERVER_ID);
  const probe = await probeProxy(server);
  if (!probe.configReadable) {
    return { settings: null, guess: null, error: msgid('Die HAProxy-Konfiguration ist nicht lesbar.'), hits: null, targets: [] };
  }
  const settings = parseGlobalSettings(probe.raw).shield;
  return {
    settings,
    guess: settings ? null : publicShield(guessShield(probe.raw)),
    error: null,
    hits: settings?.ban ? await listShieldHits() : [],
    targets: probe.services
      .filter((service) => !service.redirect)
      .map((service) => ({
        id: service.id,
        scope: service.scope,
        scopeSlug: service.scope ? scopeSlug(service.scope) : null,
        domains: service.domains,
        botCheck: service.botCheck,
      })),
  };
}

export async function releaseShieldHits(address: string | null, actor: HaproxyActor): Promise<void> {
  await clearShieldHits(address);
  await logAudit({
    userId: actor.userId,
    userEmail: actor.email,
    action: 'haproxy_shield_released',
    resource: 'haproxy',
    resourceId: address ?? undefined,
    details: address ? `Sperre aufgehoben: ${address}` : 'Alle Sperren der Schutzregeln aufgehoben',
    ip: actor.ip ?? undefined,
  });
}
