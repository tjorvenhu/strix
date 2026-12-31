import { describe, expect, it } from 'vitest';
import { visibleGroups, type ProxyRow } from '@/components/reverse-proxy/types';

/** `groups`: Name der Gruppe und wie viele Ziele darin liegen. */
function names(groups: Record<string, number>, surface: string | null = null, portal: string | null = null): string[] {
  const proxy = {
    scopes: Object.keys(groups).map((name) => ({ name, slug: name.toLowerCase(), label: name, removable: true })),
    services: Object.entries(groups).flatMap(([scope, count]) => Array.from({ length: count }, (_, i) => ({ scope, id: `${scope}_${i}`, portalPage: `${scope}_${i}` === portal, domains: [`z${i}.example.org`] }))),
    streams: [],
    surface: surface ? { scope: surface, serviceId: `${surface}_0` } : null,
  } as unknown as ProxyRow;
  return visibleGroups([proxy]).map((page) => page.scope);
}

describe('visibleGroups', () => {
  it('nennt keine, solange es nur die gibt, die Strix selbst angelegt hat', () => {
    expect(names({})).toEqual([]);
    expect(names({ STANDARD: 3 })).toEqual([]);
    expect(names({ STRIX: 1 }, 'STRIX')).toEqual([]);
    expect(names({ STRIX: 1, STANDARD: 3 }, 'STRIX')).toEqual([]);
  });

  it('nennt eine selbst angelegte, auch wenn sie die einzige oder leer ist', () => {
    expect(names({ PUBLIC: 0 })).toEqual(['PUBLIC']);
    expect(names({ STANDARD: 1, PUBLIC: 2 })).toEqual(['STANDARD', 'PUBLIC']);
  });

  it('lässt die Gruppe der Oberfläche weg, außer es liegt noch anderes darin', () => {
    expect(names({ STRIX: 1, PUBLIC: 8 }, 'STRIX')).toEqual(['PUBLIC']);
    expect(names({ INTERN: 12 }, 'INTERN')).toEqual(['INTERN']);
    // Die Seite des Captive Portals gehört auch Strix, mit und ohne Oberfläche daneben.
    expect(names({ STRIX: 2, STANDARD: 1 }, 'STRIX', 'STRIX_1')).toEqual([]);
    expect(names({ STRIX: 1, STANDARD: 1 }, null, 'STRIX_0')).toEqual([]);
  });
});
