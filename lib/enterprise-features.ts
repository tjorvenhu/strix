/**
 * Die Enterprise-Funktionen, einzeln schaltbar unter „Allgemein“. Rein, damit Oberfläche und Server dieselbe Liste
 * haben. Der Maßstab: Es braucht mehr als einen Server, eine eigene Infrastruktur
 * (Anmeldedienst, CA, Nameserver, SIEM) oder eine eigene Marke. Was jeder braucht (Zugriff,
 * Schutzregeln, Sicherung, Protokoll, API), gehört nicht hierher.
 */
export const ENTERPRISE_FEATURES = ['oidc', 'sync', 'siem', 'authorities', 'acmeServer', 'dnsServers', 'branding'] as const;

export type EnterpriseFeature = (typeof ENTERPRISE_FEATURES)[number];

/** Aus einer Einstellung, einer Zeile aus der Zeit des einen Schalters (an oder aus) oder einem Request-Rumpf. In fester Reihenfolge. */
export function readEnterprise(value: unknown): EnterpriseFeature[] {
  if (value === true) return [...ENTERPRISE_FEATURES];
  return Array.isArray(value) ? ENTERPRISE_FEATURES.filter((feature) => value.includes(feature)) : [];
}

export interface EnterpriseState {
  /** Was unter „Allgemein“ an ist. */
  enabled: readonly EnterpriseFeature[];
  /** Was eingerichtet ist und deshalb auch ausgeschaltet zu sehen bleibt. */
  used: Record<EnterpriseFeature, boolean>;
}

export function visibleFeatures(state: EnterpriseState): Record<EnterpriseFeature, boolean> {
  return Object.fromEntries(
    ENTERPRISE_FEATURES.map((feature) => [feature, state.enabled.includes(feature) || state.used[feature]])
  ) as Record<EnterpriseFeature, boolean>;
}
