/**
 * Was zum Enterprise-Modus gehört. Rein, damit Oberfläche und Server dieselbe Liste
 * haben. Der Maßstab: Es braucht mehr als einen Server, eine eigene Infrastruktur
 * (Anmeldedienst, CA, Nameserver, SIEM) oder eine eigene Marke. Was jeder braucht (Zugriff,
 * Schutzregeln, Sicherung, Protokoll, API), gehört nicht hierher.
 */
export const ENTERPRISE_FEATURES = ['oidc', 'sync', 'siem', 'authorities', 'acmeServer', 'dnsServers', 'branding'] as const;

export type EnterpriseFeature = (typeof ENTERPRISE_FEATURES)[number];

export interface EnterpriseState {
  /** Der Schalter. */
  enabled: boolean;
  /** Was eingerichtet ist und deshalb auch ohne den Schalter zu sehen bleibt. */
  used: Record<EnterpriseFeature, boolean>;
}

export function visibleFeatures(state: EnterpriseState): Record<EnterpriseFeature, boolean> {
  return Object.fromEntries(
    ENTERPRISE_FEATURES.map((feature) => [feature, state.enabled || state.used[feature]])
  ) as Record<EnterpriseFeature, boolean>;
}
