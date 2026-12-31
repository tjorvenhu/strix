import { describe, it, expect } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { addScope, addService, domainCovers, parseHaproxyConfig, replaceService, type CreateServiceInput } from '@/lib/haproxy/config';
import { assertNothingShadowed } from '@/lib/haproxy/provision';

/**
 * Über Gruppen hinweg ordnet niemand genaue Domains vor Wildcards. Ein Vorgang,
 * nach dem ein Ziel keine Anfrage mehr bekäme, wird deshalb abgelehnt.
 */
const BASE = addScope(addScope(renderBaseConfig({ ipv6: false, errorStatuses: [403, 404] }), 'KUNDEN'), 'INTERN');

function service(scope: string, id: string, domain: string): CreateServiceInput {
  return {
    scope,
    id,
    domains: [domain],
    servers: [{ name: id, target: '10.0.0.5:8080', weight: null }],
    redirect: null,
    routes: [],
    balance: null,
    sticky: false,
    lockedDomains: [],
    passwordLock: null,
    responseHeaders: [],
    requestHeaders: [],
    tunnel: false,
    healthcheck: true,
    backendTls: 'off',
  };
}

const APP = service('INTERN', 'app', 'app.kunde.example');
const WILD = service('KUNDEN', 'wild', '*.kunde.example');

describe('shadowedBy', () => {
  it('nennt dasselbe Ziel wie ein Vergleich jeder Domain mit jeder darüber', () => {
    const names = ['app.a.example', 'APP.a.example', 'x.app.a.example', '*.a.example', '*.app.a.example', '*.b.example', 'b.example', 'y.b.example', 'a.example'];
    // Ein fester Anfang, damit ein Fehlschlag sich wiederholen lässt.
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    let hidden = 0;
    for (let round = 0; round < 200; round++) {
      const targets = Array.from({ length: 8 }, (_, index) => ({ id: `z${index}`, domains: Array.from({ length: 1 + random(2) }, () => names[random(names.length)]) }));
      const acl = (id: string, domain: string) => `    acl host_${id} hdr(host),lower ${domain.startsWith('*.') ? `-m end -i ${domain.slice(1)}` : `-i ${domain}`}`;
      const config = [
        'frontend https_in',
        ...targets.flatMap(({ id, domains }) => [...domains.map((domain) => acl(id, domain)), `    use_backend ${id} if host_${id}`]),
        ...targets.flatMap(({ id }) => [`backend ${id}`, `    server ${id} 10.0.0.5:80`]),
      ].join('\n');
      const services = parseHaproxyConfig(config);
      expect(services.map(({ domains }) => domains.length > 0)).toEqual(targets.map(() => true));
      for (const [index, service] of services.entries()) {
        const above = services.slice(0, index).find((other) => service.domains.some((domain) => other.domains.some((pattern) => domainCovers(pattern, domain))));
        expect(service.shadowedBy, config).toBe(above?.id ?? null);
        if (above) hidden++;
      }
    }
    expect(hidden).toBeGreaterThan(100);
  });
});

describe('assertNothingShadowed', () => {
  it('lehnt eine Wildcard ab, die ein Ziel in einer Gruppe weiter unten verdeckte', () => {
    const before = addService(BASE, APP);
    const after = addService(before, WILD);
    expect(() => assertNothingShadowed(before, after, 'wild')).toThrow(/app/);
  });

  it('lehnt ein Ziel ab, das hinter einer Wildcard weiter oben nie eine Anfrage bekäme', () => {
    const before = addService(BASE, WILD);
    const after = addService(before, APP);
    expect(() => assertNothingShadowed(before, after, 'app')).toThrow(/wild/);
  });

  it('lässt beides in derselben Gruppe zu: dort steht die genaue Domain vor der Wildcard', () => {
    const before = addService(BASE, service('KUNDEN', 'app', 'app.kunde.example'));
    const after = addService(before, WILD);
    expect(() => assertNothingShadowed(before, after, 'wild')).not.toThrow();
  });

  it('lässt stehen, was schon verdeckt war, auch wenn das Ziel umbenannt wird', () => {
    const shadowed = addService(addService(BASE, APP), WILD);
    const renamed = replaceService(shadowed, 'app', { ...APP, id: 'app2' });
    expect(() => assertNothingShadowed(shadowed, renamed, 'app2', 'app')).not.toThrow();
    const edited = replaceService(shadowed, 'wild', { ...WILD, tunnel: true });
    expect(() => assertNothingShadowed(shadowed, edited, 'wild', 'wild')).not.toThrow();
  });
});
