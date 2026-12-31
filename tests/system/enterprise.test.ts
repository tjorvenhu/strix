import { describe, it, expect } from 'vitest';
import { ENTERPRISE_FEATURES, readEnterprise, visibleFeatures, type EnterpriseFeature } from '@/lib/enterprise-features';

const nothing = Object.fromEntries(ENTERPRISE_FEATURES.map((key) => [key, false])) as Record<EnterpriseFeature, boolean>;

describe('Enterprise-Funktionen', () => {
  it('blendet ohne den Schalter alles aus', () => {
    expect(Object.values(visibleFeatures({ enabled: [], used: nothing }))).not.toContain(true);
  });

  it('zeigt mit dem Schalter alles', () => {
    expect(Object.values(visibleFeatures({ enabled: ENTERPRISE_FEATURES, used: nothing }))).not.toContain(false);
  });

  it('lässt ohne den Schalter genau das stehen, was eingerichtet ist', () => {
    const visible = visibleFeatures({ enabled: [], used: { ...nothing, sync: true } });
    expect(ENTERPRISE_FEATURES.filter((key) => visible[key])).toEqual(['sync']);
  });

  it('schaltet einzeln', () => {
    const visible = visibleFeatures({ enabled: ['siem'], used: nothing });
    expect(ENTERPRISE_FEATURES.filter((key) => visible[key])).toEqual(['siem']);
  });

  it('liest den früheren einen Schalter als alles oder nichts', () => {
    expect(readEnterprise(true)).toEqual([...ENTERPRISE_FEATURES]);
    expect(readEnterprise(false)).toEqual([]);
    expect(readEnterprise(undefined)).toEqual([]);
    expect(readEnterprise(['siem', 'unbekannt', 'oidc'])).toEqual(['oidc', 'siem']);
  });
});
