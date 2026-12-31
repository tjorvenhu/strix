import { describe, expect, it } from 'vitest';
import { ipAllowed, normaliseAllowedIps, parseAllowedIps, serialiseAllowedIps } from '@/lib/ip-allow';

/** Von welchen Adressen ein API-Key gilt. Irren darf die Liste nur in eine Richtung: zu eng. */

describe('parseAllowedIps', () => {
  it('leer heißt von überall', () => {
    for (const raw of [null, undefined, '', '[]']) expect(ipAllowed(parseAllowedIps(raw), '198.51.100.7'), String(raw)).toBe(true);
  });

  it('eine unlesbare Liste erlaubt nichts, statt alles', () => {
    for (const raw of ['["10.0.0.', '{}', 'null', '["unsinn"]', '[17]']) {
      expect(ipAllowed(parseAllowedIps(raw), '198.51.100.7'), raw).toBe(false);
    }
  });

  it('ein unlesbarer Eintrag lässt die anderen gelten', () => {
    const list = parseAllowedIps('["unsinn","10.0.0.0/8"]');
    expect(ipAllowed(list, '10.1.2.3')).toBe(true);
    expect(ipAllowed(list, '198.51.100.7')).toBe(false);
  });
});

describe('normaliseAllowedIps', () => {
  it('nimmt nur, was beim Vergleichen auch treffen kann', () => {
    for (const bad of ['010.0.0.1', '1::2::3', '10.0.0.0/33', '10.0.0.0/8/9', '10.0.0.', 'host', '10.0.0.0/']) {
      expect(() => normaliseAllowedIps([bad]), bad).toThrow();
    }
    const good = ['10.0.0.1', '10.0.0.0/8', '2001:db8::/32', '::1'];
    expect(normaliseAllowedIps([...good, ' 10.0.0.1 ', ''])).toEqual(good);
    for (const entry of ['10.0.0.1', '2001:db8::5']) expect(ipAllowed(parseAllowedIps(serialiseAllowedIps(good)), entry)).toBe(true);
  });
});
