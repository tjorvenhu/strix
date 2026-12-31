/**
 * Der Enterprise-Modus: was nur größere Umgebungen brauchen (`enterprise-features.ts`),
 * steht erst da, wenn ihn jemand unter „Allgemein“ einschaltet.
 *
 * **Er blendet nur aus und schaltet nichts ab**, und er ist keine Sperre: API und
 * Assistent können weiter alles. Ist eine Funktion schon eingerichtet, bleibt genau sie
 * sichtbar, auch bei ausgeschaltetem Modus: sonst liefe nach einem Update ein Abgleich
 * weiter, den niemand mehr findet.
 */

import { readdir } from 'fs/promises';
import { getAuditSettings } from './audit-log/settings';
import { listGroups, listProviders } from './auth/groups';
import { hasBranding } from './branding/branding';
import { loadBranding } from './branding/store';
import { COLLECTIONS, listAll } from './db';
import { dnsProviderInfo } from './dns/provider-info';
import { providerOf } from './dns/zones';
import type { EnterpriseState } from './enterprise-features';
import { BACKEND_CA_DIR } from './haproxy/config';
import { getSettings } from './settings';
import { getSyncSettings } from './sync/store';

/** Direkt aus dem Ordner und nicht über HAProxy gefragt: das hier läuft bei jedem Laden der Seite. */
async function hasAuthorities(): Promise<boolean> {
  const files = await readdir(BACKEND_CA_DIR).catch(() => [] as string[]);
  return files.some((file) => file.endsWith('.pem'));
}

export async function enterpriseState(): Promise<EnterpriseState> {
  const [settings, sync, audit, authorities, zones, branding, providers, groups] = await Promise.all([
    getSettings(),
    getSyncSettings(),
    getAuditSettings(),
    hasAuthorities(),
    listAll<{ $id: string; provider?: string | null }>(COLLECTIONS.DNS_ZONES),
    loadBranding(),
    listProviders(),
    listGroups(),
  ]);
  return {
    enabled: settings.enterprise,
    used: {
      oidc: providers.length + groups.length > 0,
      sync: sync.role !== 'single',
      siem: audit.syslog.enabled || audit.http.enabled,
      authorities,
      acmeServer: settings.acmeDirectory !== null,
      dnsServers: zones.some((zone) => dnsProviderInfo(providerOf(zone)).form),
      branding: hasBranding(branding),
    },
  };
}
