import { describe, expect, it } from 'vitest';
import { mergeNetworks } from '@/lib/geoip/cidr';

describe('Netze zusammenfassen', () => {
  it('macht aus Nachbarn eines und lässt weg, was schon darin steckt', () => {
    expect(mergeNetworks(['198.51.100.0/25', '198.51.100.128/25', '198.51.100.7', '203.0.113.1', '203.0.113.2'])).toEqual([
      '198.51.100.0/24',
      '203.0.113.1',
      '203.0.113.2',
    ]);
    expect(mergeNetworks(['2001:db8::/64', '2001:db8:0:1::/64', '2001:db8:0:3::/64', '2001:db8::1'])).toEqual(['2001:db8::/63', '2001:db8:0:3::/64']);
  });

  it('lässt dieselben Adressen übrig, nicht mehr und nicht weniger', () => {
    const entries = Array.from({ length: 256 }, (_, i) => `192.0.2.${i}`).filter((_, i) => i !== 77);
    const merged = mergeNetworks(entries);
    const size = merged.reduce((sum, entry) => sum + 2 ** (32 - Number(entry.split('/')[1] ?? 32)), 0);
    expect(size).toBe(255);
    expect(merged).toHaveLength(8);
    expect(merged).not.toContain('192.0.2.77');
  });

  it('schreibt volle Adressen so, dass HAProxy sie liest', () => {
    expect(mergeNetworks(['2001:db8:1:2:3:4:5:6', '2001:db8:0:0:1::/80'])).toEqual(['2001:db8:0:0:1::/80', '2001:db8:1:2:3:4:5:6']);
  });
});
