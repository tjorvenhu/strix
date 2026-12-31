import { describe, it, expect } from 'vitest';
import { germanText, type Message } from '@/lib/i18n/translate';
import {
  WITHOUT_SURFACE_PROTECTION,
  refuseSurfaceDelete,
  refuseSurfaceLockout,
  refuseSurfaceScopeEntry,
  refuseSurfaceScopeRemoval,
  refuseSurfaceUpdate,
  surfaceHost,
  surfaceTarget,
  withOpenApi,
} from '@/lib/haproxy/protected';
import { strixServiceInput } from '@/lib/setup/rules';

/**
 * Das Ziel, über das die Oberfläche von Strix erreichbar ist, bleibt stehen.
 *
 * Der Fehler, um den es geht, lässt sich in der Oberfläche nicht mehr
 * beheben: wer dieses Ziel entfernt, erreicht sie danach nicht. Die Regel
 * hängt an der Adresse aus den Einstellungen und nicht an einem Namen, und
 * genau das rechnen die Fälle hier nach.
 */

const ADDRESS = 'https://strix.example.org';

type Service = Parameters<typeof surfaceTarget>[0][number];

const SERVICES: Service[] = [
  { id: 'strix', scope: 'STRIX', domains: ['strix.example.org'] },
  { id: 'shop', scope: 'KUNDEN', domains: ['shop.example.org', 'www.shop.example.org'] },
];

function target(services: Service[] = SERVICES, publicUrl: string | null = ADDRESS) {
  return surfaceTarget(services, { publicUrl });
}


/** Die Meldung auf Deutsch, wie sie ohne Sprache herauskommt. */
const de = (message: Message | null) => (message ? germanText(message) : message);

describe('surfaceHost', () => {
  it('nimmt den Host aus der Adresse, klein und ohne Port', () => {
    expect(surfaceHost('https://strix.example.org')).toBe('strix.example.org');
    expect(surfaceHost('https://Strix.Example.org/')).toBe('strix.example.org');
    expect(surfaceHost('https://strix.example.org:8443')).toBe('strix.example.org');
  });

  it('ist ohne Adresse und bei einer, die keine ist, null', () => {
    expect(surfaceHost(null)).toBeNull();
    expect(surfaceHost(undefined)).toBeNull();
    expect(surfaceHost('')).toBeNull();
    expect(surfaceHost('strix.example.org')).toBeNull();
  });
});

describe('surfaceTarget', () => {
  it('findet das Ziel, das die Domain der Adresse trägt', () => {
    expect(target()).toEqual({
      serviceId: 'strix',
      scope: 'STRIX',
      host: 'strix.example.org',
      url: ADDRESS,
    });
  });

  it('hängt nicht am Namen: ein Ziel namens strix ohne die Domain ist keins', () => {
    const services = [
      { id: 'strix', scope: 'STRIX', domains: ['anders.example.org'] },
      { id: 'verwaltung', scope: 'INTERN', domains: ['strix.example.org'] },
    ];
    expect(target(services)?.serviceId).toBe('verwaltung');
    expect(target(services)?.scope).toBe('INTERN');
  });

  it('schützt nichts, solange keine Adresse eingerichtet ist', () => {
    expect(target(SERVICES, null)).toBeNull();
    expect(target(SERVICES, '')).toBeNull();
    expect(surfaceTarget(SERVICES, WITHOUT_SURFACE_PROTECTION)).toBeNull();
  });

  it('schützt nichts, wenn kein Ziel die Domain trägt', () => {
    expect(target(SERVICES, 'https://woanders.example.org')).toBeNull();
  });

  it('vergleicht ohne Rücksicht auf Groß- und Kleinschreibung', () => {
    const services = [{ id: 'strix', scope: 'STRIX', domains: ['Strix.Example.org'] }];
    expect(target(services, 'https://Strix.EXAMPLE.org')?.serviceId).toBe('strix');
  });

  it('lässt den Port der Adresse beim Vergleich weg', () => {
    expect(target(SERVICES, 'https://strix.example.org:8443')?.serviceId).toBe('strix');
  });

  it('trifft auch über eine Wildcard des Ziels', () => {
    const services = [{ id: 'alles', scope: 'INTERN', domains: ['example.org', '*.example.org'] }];
    expect(target(services)?.serviceId).toBe('alles');
    // Der führende Punkt ist der Riegel: eine Domain, die nur gleich endet, gehört nicht dazu.
    expect(target(services, 'https://strix.fremdexample.org')).toBeNull();
  });

  it('nimmt bei zwei Treffern die obere Weiche, wie HAProxy', () => {
    const services = [
      { id: 'strix', scope: 'STRIX', domains: ['strix.example.org'] },
      { id: 'alles', scope: 'INTERN', domains: ['*.example.org'] },
    ];
    expect(target(services)?.serviceId).toBe('strix');
    expect(target([...services].reverse())?.serviceId).toBe('alles');
  });

  it('kennt auch ein Ziel außerhalb aller Gruppen', () => {
    const services = [{ id: 'von_hand', scope: null, domains: ['strix.example.org'] }];
    expect(target(services)).toMatchObject({ serviceId: 'von_hand', scope: null });
  });
});

describe('refuseSurfaceDelete', () => {
  it('lehnt das Entfernen des Ziels der Oberfläche ab und nennt Adresse und Ausweg', () => {
    const message = de(refuseSurfaceDelete(target(), 'strix'));
    expect(message).toContain(ADDRESS);
    expect(message).toContain('lässt sich nicht entfernen');
    expect(message).toContain('unter Allgemein');
    // Der Ausweg ist die Adresse. Die Einrichtung lässt sich nicht erneut öffnen.
    expect(message).toContain('Danach lässt sich dieses Ziel entfernen.');
    expect(message).not.toContain('Einrichtung');
  });

  it('lässt jedes andere Ziel in Ruhe', () => {
    expect(refuseSurfaceDelete(target(), 'shop')).toBeNull();
  });

  it('lässt ohne Adresse alles zu', () => {
    expect(refuseSurfaceDelete(target(SERVICES, null), 'strix')).toBeNull();
  });
});

describe('withOpenApi', () => {
  const input = strixServiceInput('strix.example.org', 7080);

  it('nimmt API und MCP nur am Ziel der Oberfläche aus', () => {
    expect(withOpenApi(input, target(), 'strix').apiOpen).toBe(true);
    expect(withOpenApi({ ...input, apiOpen: true }, target(), 'shop')).not.toHaveProperty('apiOpen');
  });

  it('lässt die Eingabe stehen, solange das Ziel nicht bekannt ist', () => {
    const own = strixServiceInput('strix.example.org', 7080, ['203.0.113.7']);
    expect(own.apiOpen).toBe(true);
    expect(withOpenApi(own, null, 'strix')).toBe(own);
  });
});

describe('refuseSurfaceLockout', () => {
  const OWN = '203.0.113.7';
  const lock = (allowedIps: string[] | undefined, more: Partial<Parameters<typeof refuseSurfaceLockout>[2]> = {}) => ({
    lockedDomains: ['strix.example.org'],
    passwordLock: null,
    allowedIps,
    ...more,
  });

  it('lehnt eine Liste ab, in der die eigene Adresse fehlt', () => {
    expect(de(refuseSurfaceLockout(target(), 'strix', lock(['198.51.100.4']), OWN))).toContain(OWN);
  });

  it('nimmt sie an, einzeln oder über ein Netz', () => {
    expect(refuseSurfaceLockout(target(), 'strix', lock(['198.51.100.4', OWN]), OWN)).toBeNull();
    expect(refuseSurfaceLockout(target(), 'strix', lock(['203.0.113.0/24']), OWN)).toBeNull();
  });

  it('hält niemanden auf, der über einen Tunnel oder das eigene Netz kommt', () => {
    for (const address of ['127.0.0.1', '10.0.0.5', null, undefined]) {
      expect(refuseSurfaceLockout(target(), 'strix', lock(['198.51.100.4']), address)).toBeNull();
    }
  });

  it('sagt nichts, wenn die Adresse von Strix offen bleibt oder anders gesperrt ist', () => {
    const others = ['198.51.100.4'];
    expect(refuseSurfaceLockout(target(), 'strix', lock(others, { lockedDomains: [] }), OWN)).toBeNull();
    expect(refuseSurfaceLockout(target(), 'strix', lock(others, { lockedDomains: ['shop.example.org'] }), OWN)).toBeNull();
    expect(refuseSurfaceLockout(target(), 'strix', lock(others, { userLock: { users: ['a'], groups: [], key: 'k' } }), OWN)).toBeNull();
  });

  it('erkennt die Sperre auch über eine Wildcard', () => {
    expect(refuseSurfaceLockout(target(), 'strix', lock(['198.51.100.4'], { lockedDomains: ['*.example.org'] }), OWN)).not.toBeNull();
  });

  it('betrifft nur das Ziel der Oberfläche', () => {
    expect(refuseSurfaceLockout(target(), 'shop', lock(['198.51.100.4']), OWN)).toBeNull();
  });
});

describe('Ausnahmen am Ziel der Oberfläche', () => {
  it('eine Adresse mit vollem Zugriff sperrt sich nicht aus', () => {
    const next = { lockedDomains: ['strix.example.org'], passwordLock: null, allowedIps: ['203.0.113.0/24'] };
    expect(refuseSurfaceLockout(target(), 'strix', next, '8.8.8.8')).not.toBeNull();
    expect(refuseSurfaceLockout(target(), 'strix', { ...next, bypassIps: ['8.8.8.8'] }, '8.8.8.8')).toBeNull();
  });
});

describe('Gesperrte Pfade am Ziel der Oberfläche', () => {
  const next = { lockedDomains: ['strix.example.org'], passwordLock: 'unchanged' as const, deniedPaths: ['/api/*'] };

  it('gibt es nicht, auch nicht über die API ohne bekannte Adresse', () => {
    expect(de(refuseSurfaceLockout(target(), 'strix', next, null))).toMatch(/Einzelne Pfade/);
    expect(refuseSurfaceLockout(target(), 'strix', { ...next, deniedPaths: [] }, null)).toBeNull();
    expect(refuseSurfaceLockout(target(), 'shop', next, null)).toBeNull();
  });
});

describe('refuseSurfaceUpdate', () => {
  it('lehnt eine Änderung ab, nach der das Ziel die Domain nicht mehr trägt', () => {
    const message = de(refuseSurfaceUpdate(target(), 'strix', ['neu.example.org']));
    expect(message).toContain('strix.example.org');
    expect(message).toContain('unter Allgemein');
  });

  it('lässt weitere Domains und jede andere Änderung zu', () => {
    expect(refuseSurfaceUpdate(target(), 'strix', ['strix.example.org'])).toBeNull();
    expect(refuseSurfaceUpdate(target(), 'strix', ['neu.example.org', 'Strix.example.org'])).toBeNull();
  });

  it('lässt die Domain auch über eine Wildcard weiter gelten', () => {
    expect(refuseSurfaceUpdate(target(), 'strix', ['example.org', '*.example.org'])).toBeNull();
  });

  it('betrifft nur das Ziel der Oberfläche', () => {
    expect(refuseSurfaceUpdate(target(), 'shop', ['neu.example.org'])).toBeNull();
  });

  it('gibt der Einrichtung den Weg frei', () => {
    const surface = surfaceTarget(SERVICES, WITHOUT_SURFACE_PROTECTION);
    expect(refuseSurfaceUpdate(surface, 'strix', ['neu.example.org'])).toBeNull();
  });
});

describe('refuseSurfaceScopeRemoval', () => {
  it('lehnt das Entfernen der Gruppe ab, in der das Ziel liegt', () => {
    const message = de(refuseSurfaceScopeRemoval(target(), 'strix'));
    expect(message).toContain(ADDRESS);
    expect(message).toContain('lässt sich nicht entfernen');
  });

  it('lässt andere Gruppen in Ruhe', () => {
    expect(refuseSurfaceScopeRemoval(target(), 'KUNDEN')).toBeNull();
  });

  it('schützt keine Gruppe, wenn das Ziel außerhalb aller Gruppen steht', () => {
    const services = [{ id: 'von_hand', scope: null, domains: ['strix.example.org'] }];
    expect(refuseSurfaceScopeRemoval(target(services), 'STRIX')).toBeNull();
  });
});

describe('refuseSurfaceScopeEntry', () => {
  it('lehnt ein neues Ziel in der Gruppe der Oberfläche ab, gleich in welcher Schreibweise', () => {
    expect(refuseSurfaceScopeEntry(target(), 'STRIX', null, null)).not.toBeNull();
    expect(refuseSurfaceScopeEntry(target(), ' strix ', null, null)).not.toBeNull();
  });

  it('lässt jede andere Gruppe zu', () => {
    expect(refuseSurfaceScopeEntry(target(), 'KUNDEN', null, null)).toBeNull();
  });

  it('lehnt den Umzug eines anderen Ziels hinein ab', () => {
    expect(refuseSurfaceScopeEntry(target(), 'STRIX', 'shop', 'KUNDEN')).not.toBeNull();
  });

  it('lässt das Ziel der Oberfläche selbst und alles, was schon darin liegt, weiter zu', () => {
    expect(refuseSurfaceScopeEntry(target(), 'STRIX', 'strix', 'STRIX')).toBeNull();
    expect(refuseSurfaceScopeEntry(target(), 'STRIX', 'alt', 'STRIX')).toBeNull();
  });

  it('sperrt nichts ohne Adresse von Strix', () => {
    expect(refuseSurfaceScopeEntry(target(SERVICES, null), 'STRIX', null, null)).toBeNull();
  });
});
