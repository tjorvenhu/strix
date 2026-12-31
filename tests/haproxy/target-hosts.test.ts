import { describe, expect, it } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { diffBaseConfig, directiveKey } from '@/lib/haproxy/base-config-diff';
import { addScope, addService, type CreateServiceInput } from '@/lib/haproxy/config';
import { filterEntries, parseLogLine, type RequestEntry } from '@/lib/haproxy/log-view';
import { hostsOf, withHosts } from '@/lib/haproxy/target-hosts';

/** Die Domain vor dem Pfad: aus der Adresse, aus der `capture`-Zeile, sonst vom Ziel, wenn es nur eine hat. */

const service = (id: string, patch: Partial<CreateServiceInput>): CreateServiceInput => ({
  scope: 'TEST', id, domains: [`${id}.example.org`], servers: [{ name: '', target: '10.0.0.5:80', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [], tunnel: false, healthcheck: false,
  backendTls: 'off', ...patch,
});

const BASE = renderBaseConfig({ ipv6: false, errorStatuses: [] });
const line = (request: string, captures = '{}', backend = 'shop') =>
  parseLogLine(`2026-12-31T17:54:03Z haproxy: 192.0.2.7:58710 [31/Dec/2026:17:54:03.860] public_https~ ${backend}/server1 0/0/0/5/5 200 745 - - ---- 4/4/0/0/0 0/0 ${captures} "${request}"`) as RequestEntry;

describe('Die Domain einer Anfrage', () => {
  it('steht bei HTTP/2 in der Adresse, sonst im ersten Feld der Captures', () => {
    expect(line('GET https://shop.example.org/a HTTP/2.0').host).toBe('shop.example.org');
    expect(line('GET /a HTTP/1.1', '{Shop.example.org}').host).toBe('shop.example.org');
    expect(line('GET /a HTTP/1.1', '{shop.example.org:443|muster}')).toMatchObject({ host: 'shop.example.org', mark: 'muster' });
    expect(line('GET /a HTTP/1.1', '{}').host).toBeNull();
    expect(line('GET /a HTTP/1.1', '{muster}')).toMatchObject({ host: null, mark: 'muster' });
    expect(line('GET /a HTTP/1.1', '{|liste}')).toMatchObject({ host: null, mark: 'liste' });
  });

  it('kommt sonst vom Ziel, aber nur, wenn es genau eine hat', () => {
    const add = (text: string, id: string, extra: Partial<CreateServiceInput>) => addService(text, service(id, extra));
    let text = addScope(BASE, 'TEST');
    text = add(text, 'shop', { domains: ['shop.example.org'] });
    text = add(text, 'zwei', { domains: ['a.example.org', 'b.example.org'] });
    text = add(text, 'alle', { domains: ['*.example.net'] });
    const hosts = hostsOf(text);
    expect([...hosts]).toEqual([['shop', 'shop.example.org']]);
    const [shop, other] = withHosts([line('GET /a HTTP/1.1'), line('GET /a HTTP/1.1', '{}', 'zwei')], hosts);
    expect([shop.host, other.host]).toEqual(['shop.example.org', null]);
  });

  it('lässt sich suchen, auch wenn sie nicht in der Zeile steht', () => {
    const entries = withHosts([line('GET /kasse HTTP/1.1')], new Map([['shop', 'shop.example.org']]));
    expect(filterEntries(entries, { filter: 'all', query: 'shop.example.org/kasse', limit: 10 }).matched).toBe(1);
  });
});

describe('Die capture-Zeile der Grundkonfiguration', () => {
  it('steht in beiden Frontends und fehlt einer älteren Datei als Vorschlag', () => {
    expect(BASE.match(/capture request header Host len 128/g)).toHaveLength(2);
    const older = BASE.replaceAll('    capture request header Host len 128\n', '');
    const drifts = diffBaseConfig(older, { ipv6: false, errorStatuses: [] }).drifts.filter((drift) => drift.proposed?.includes('capture'));
    expect(drifts.map((drift) => drift.kind)).toEqual(['missing', 'missing']);
  });

  it('verwechselt eine eigene capture-Zeile nicht mit ihr', () => {
    expect(directiveKey('capture request header User-Agent len 64')).not.toBe(directiveKey('capture request header Host len 128'));
  });
});
