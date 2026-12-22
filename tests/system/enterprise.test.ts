import { describe, it, expect } from 'vitest';
import { ENTERPRISE_FEATURES, visibleFeatures, type EnterpriseFeature } from '@/lib/enterprise-features';

const nothing = Object.fromEntries(ENTERPRISE_FEATURES.map((key) => [key, false])) as Record<EnterpriseFeature, boolean>;

describe('Enterprise-Modus', () => {
  it('blendet ohne den Schalter alles aus', () => {
    expect(Object.values(visibleFeatures({ enabled: false, used: nothing }))).not.toContain(true);
  });

  it('zeigt mit dem Schalter alles', () => {
    expect(Object.values(visibleFeatures({ enabled: true, used: nothing }))).not.toContain(false);
  });

  it('lässt ohne den Schalter genau das stehen, was eingerichtet ist', () => {
    const visible = visibleFeatures({ enabled: false, used: { ...nothing, sync: true } });
    expect(ENTERPRISE_FEATURES.filter((key) => visible[key])).toEqual(['sync']);
  });
});
