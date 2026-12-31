/** Die Schutzregeln für Oberfläche, interne API und MCP: ein Stand, eine Freigabe. */

import { logAudit } from '../audit';
import { msgid } from '../i18n/translate';
import { getServer, LOCAL_SERVER_ID } from '../helpers';
import { probeProxy, refreshBlocklists } from './provision';
import { parseGlobalSettings, publicShield, scopeSlug } from './config';
import { blocklistStates, type BlocklistState } from './blocklist-fetch';
import { clearShieldHits, listShieldHits, type ShieldHit } from './bans';
import { guessShield, type ShieldSettings } from './shield';
import { forgetRejections } from './rejections-cache';
import type { HaproxyActor } from './runner';

export interface ShieldOverview {
  /** `null`: der Block steht von Hand geändert in der Datei, oder sie ist nicht lesbar (`error`). */
  settings: ShieldSettings | null;
  /** Bei `settings: null`: was der geänderte Block bedeutet, soweit erkennbar. */
  guess: ShieldSettings | null;
  error: string | null;
  /** Die Sperrlisten, ob eingeschaltet oder nicht: Stand und Zahl der Einträge. */
  lists: BlocklistState[];
  /** Adressen mit Treffern, die meisten zuerst. `null`: HAProxy antwortet nicht. */
  hits: ShieldHit[] | null;
  /** Ziele mit eigenem Schalter für die Bot-Prüfung. */
  targets: { id: string; scope: string | null; scopeSlug: string | null; domains: string[]; botCheck: boolean; guardExempt: boolean }[];
}

export async function readShield(): Promise<ShieldOverview> {
  const server = await getServer(LOCAL_SERVER_ID);
  const [probe, lists] = await Promise.all([probeProxy(server), blocklistStates()]);
  if (!probe.configReadable) {
    return { settings: null, guess: null, error: msgid('Die HAProxy-Konfiguration ist nicht lesbar.'), lists, hits: null, targets: [] };
  }
  const settings = parseGlobalSettings(probe.raw).shield;
  return {
    settings,
    guess: settings ? null : publicShield(guessShield(probe.raw)),
    error: null,
    lists,
    hits: settings?.ban || settings?.guard ? await listShieldHits() : [],
    targets: probe.services
      .filter((service) => !service.redirect)
      .map((service) => ({
        id: service.id,
        scope: service.scope,
        scopeSlug: service.scope ? scopeSlug(service.scope) : null,
        domains: service.domains,
        botCheck: service.botCheck,
        guardExempt: service.guardExempt,
      })),
  };
}

export async function releaseShieldHits(address: string | null, actor: HaproxyActor): Promise<void> {
  await clearShieldHits(address);
  forgetRejections();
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

/** Die eingeschalteten Sperrlisten jetzt neu holen. */
export async function refreshShieldLists(actor: HaproxyActor): Promise<{ result: 'none' | 'unchanged' | 'reloaded' }> {
  const result = await refreshBlocklists(await getServer(LOCAL_SERVER_ID));
  await logAudit({
    userId: actor.userId,
    userEmail: actor.email,
    action: 'haproxy_blocklists_refreshed',
    resource: 'haproxy',
    details: result === 'reloaded' ? 'Sperrlisten geholt, HAProxy neu geladen' : 'Sperrlisten geholt, keine neuen Einträge',
    ip: actor.ip ?? undefined,
  });
  return { result };
}
