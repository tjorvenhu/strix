import { describe, expect, it } from 'vitest';
import { managedCount } from '@/components/reverse-proxy/TargetTable';
import { visibleGroups, type ProxyRow } from '@/components/reverse-proxy/types';

/** `groups`: Name der Gruppe und wie viele Ziele darin liegen. */
function names(groups: Record<string, number>, surface: string | null = null): string[] {
  const proxy = {
    scopes: Object.keys(groups).map((name) => ({ name, slug: name.toLowerCase(), label: name, removable: true })),
    services: Object.entries(groups).flatMap(([scope, count]) => Array.from({ length: count }, (_, i) => ({ scope, id: `${scope}_${i}`, domains: [`z${i}.example.org`] }))),
    streams: [],
    surface: surface ? { scope: surface } : null,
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
  });
});

describe('das Ziel der Oberfläche', () => {
  it('zählt unter „Ziele“ nicht mit', () => {
    const proxy = {
      services: [{ id: 'strix', scope: 'STRIX' }, { id: 'app', scope: 'PUBLIC' }, { id: 'fremd', scope: null }],
      streams: [{ id: 'tcp_22', scope: 'PUBLIC' }],
      surface: { serviceId: 'strix', scope: 'STRIX' },
    } as unknown as ProxyRow;
    expect(managedCount(proxy)).toBe(2);
  });
});
