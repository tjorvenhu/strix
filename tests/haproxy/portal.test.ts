import { describe, expect, it } from 'vitest';
import {
  addService,
  parseHaproxyConfig,
  readServiceInput,
  removeService,
  replaceService,
  toCreateInput,
  validateCreateInput,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { referencedFiles } from '@/lib/haproxy/config-version-check';
import { createPasswordLock } from '@/lib/haproxy/password-lock';
import { mergeServicePatch, mergeStreamPatch } from '@/lib/haproxy/patch';
import {
  familyDomain,
  familyHosts,
  parsePortalMap,
  PORTAL_PAGE_LINES,
  portalEntries,
  portalPageId,
  renderPortalMap,
} from '@/lib/haproxy/portal';
import { refuseSurfaceLockout } from '@/lib/haproxy/protected';
import { addStream, isOpenToAll, parseStreams, readStreamInput, removeStream, replaceStream, type CreateStreamInput } from '@/lib/haproxy/streams';
import { toStreamInput } from '../helpers/stream-input';
import { syncAccess, usesAccess } from '@/lib/haproxy/user-lock';

/**
 * Angemeldete Adressen: was in der Datei steht und wieder gelesen wird, und dass im Zweifel zu ist.
 * Ob HAProxy das Ende einer Freischaltung selbst kennt, zeigt `scripts/verify-portal.ts`.
 */

const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

    # Globale HTTPS-Settings
    option forwardfor

# END AUTO KUNDEN SERVICES

# ============================================================

# END AUTO KUNDEN BACKENDS
`;

const PORTAL = { users: ['ada', 'ben'], groups: ['technik'] };
const SERVICE: CreateServiceInput = {
  scope: 'KUNDEN',
  id: 'wiki',
  domains: ['wiki.example.org'],
  servers: [{ name: 'server1', target: '10.10.0.4:3000', weight: null }],
  redirect: null,
  routes: [],
  balance: null,
  sticky: false,
  lockedDomains: ['wiki.example.org'],
  passwordLock: null,
  allowedIps: [],
  portal: PORTAL,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
};
const STREAM: CreateStreamInput = {
  scope: 'KUNDEN',
  id: 'tcp_2222',
  name: '',
  port: 2222,
  servers: [{ name: '', target: '10.0.0.5:22', weight: null }],
  balance: null,
  check: false,
  allowedSources: [],
  portal: PORTAL,
};

const find = (text: string, id = 'wiki') => parseHaproxyConfig(text).find((service) => service.id === id)!;
const stream = (text: string) => parseStreams(text)[0];
const denyRule = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => /deny_status 403|connection reject/.test(line));

describe('An einem Ziel', () => {
  const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
  const LOCKS: [string, Partial<CreateServiceInput>][] = [
    ['nur angemeldete Adressen', {}],
    ['dazu feste Adressen', { allowedIps: ['192.0.2.0/24'] }],
    ['neben einem Passwort', { passwordLock: createPasswordLock('geheim-geheim') }],
    ['neben Benutzern', { userLock: { users: ['ada'], groups: [], key: KEY } }],
    ['mit gesperrten und offenen Pfaden', { deniedPaths: ['/admin/*'], openPaths: ['/health'], bypassIps: ['198.51.100.1'] }],
    ['an einer von zwei Domains', { domains: ['wiki.example.org', 'offen.example.org'] }],
  ];

  it.each(LOCKS)('%s: liest zurück, was geschrieben wurde, und geht spurlos weg', (_name, extra) => {
    const text = addService(CONFIG, { ...SERVICE, ...extra });
    const service = find(text);
    expect(service).toMatchObject({ portal: PORTAL, extras: [], editable: true, lockedDomains: ['wiki.example.org'] });
    expect(replaceService(text, 'wiki', toCreateInput(service))).toBe(text);
    expect(removeService(text, 'wiki')).toBe(CONFIG);
  });

  it('ist ohne Anmeldung zu, auch wenn keine feste Adresse eingetragen ist', () => {
    expect(denyRule(addService(CONFIG, SERVICE))).toEqual(['http-request deny deny_status 403 if host_wiki !{ var(txn.strix_ip_ok) -m bool }']);
  });

  it('lässt einen gesperrten Pfad auch für angemeldete Adressen gesperrt', () => {
    const lines = addService(CONFIG, { ...SERVICE, deniedPaths: ['/admin/*'] }).split('\n');
    const at = (part: string) => lines.findIndex((line) => line.includes(part));
    expect(at('path,url_dec -m reg')).toBeLessThan(at('txn.strix_portal) -m int'));
  });

  it('braucht ohne angemeldete Adressen weiter eine feste', () => {
    expect(validateCreateInput({ ...SERVICE, portal: null })).not.toBeNull();
    expect(validateCreateInput(SERVICE)).toBeNull();
    expect(validateCreateInput({ ...SERVICE, portal: { users: ['a b'], groups: [] } })).not.toBeNull();
  });

  it('zählt nur vollständig', () => {
    const text = addService(CONFIG, SERVICE);
    const without = (part: string) => find(text.split('\n').filter((line) => !line.includes(part)).join('\n'));
    for (const part of ['acl portal_wiki', 'map_ip_int', 'date,sub(txn.strix_portal)']) {
      expect(without(part)).toMatchObject({ portal: null, editable: false });
    }
  });

  it('bleibt, wenn ein Aufrufer das Feld nicht kennt, und geht auf ausdrücklichen Wunsch', () => {
    const text = addService(CONFIG, { ...SERVICE, allowedIps: ['192.0.2.1'] });
    const { portal: _portal, ...unaware } = toCreateInput(find(text));
    expect(find(replaceService(text, 'wiki', unaware)).portal).toEqual(PORTAL);
    expect(find(replaceService(text, 'wiki', { ...unaware, portal: null })).portal).toBeNull();
    const patched = (body: Record<string, unknown>) => readServiceInput(mergeServicePatch(find(text), body)).portal;
    expect(patched({ tunnel: true })).toBeUndefined();
    expect(patched({ portalUsers: ['cem'] })).toEqual({ users: ['cem'], groups: ['technik'] });
    expect(patched({ portalUsers: [], portalGroups: [] })).toBeNull();
  });

  it('teilt lange Listen auf mehrere Zeilen', () => {
    const many = { users: Array.from({ length: 95 }, (_, index) => `konto${index}`), groups: ['technik'] };
    const text = addService(CONFIG, { ...SERVICE, portal: many });
    expect(find(text).portal).toEqual(many);
    expect(portalEntries(text)).toEqual([{ id: 'wiki', ...many }]);
  });

  it('sperrt die Oberfläche von Strix nicht hinter dem Portal ein', () => {
    const surface = { serviceId: 'wiki', scope: 'KUNDEN', host: 'wiki.example.org', url: 'https://wiki.example.org' };
    const refused = (next: Partial<CreateServiceInput>, ip: string | null) => refuseSurfaceLockout(surface, 'wiki', { ...SERVICE, ...next }, ip) !== null;
    expect(refused({}, '10.0.0.2')).toBe(true);
    expect(refused({}, null)).toBe(true);
    expect(refused({ allowedIps: ['10.0.0.0/8'] }, '10.0.0.2')).toBe(false);
  });
});

describe('An einer TCP-Weiterleitung', () => {
  it.each([[[]], [['192.0.2.0/24', '2001:db8::/32']]])('liest zurück, was geschrieben wurde (feste Adressen: %j)', (allowedSources) => {
    const text = addStream(CONFIG, { ...STREAM, allowedSources });
    expect(stream(text)).toMatchObject({ portal: PORTAL, allowedSources, extras: [], editable: true });
    expect(replaceStream(text, STREAM.id, toStreamInput(stream(text)))).toBe(text);
    expect(removeStream(text, STREAM.id)).toBe(CONFIG);
  });

  it('ist mit angemeldeten Adressen nie offen für alle', () => {
    expect(isOpenToAll(STREAM)).toBe(false);
    expect(isOpenToAll({ ...STREAM, portal: null })).toBe(true);
    expect(denyRule(addStream(CONFIG, STREAM))).toEqual(['tcp-request connection reject if !{ date,sub(sess.strix_portal) -m int lt 0 }']);
  });

  it('öffnet den Port nicht, wenn ein Aufrufer das Feld nicht kennt', () => {
    const text = addStream(CONFIG, STREAM);
    const { portal: _portal, ...unaware } = STREAM;
    expect(stream(replaceStream(text, STREAM.id, unaware)).portal).toEqual(PORTAL);
    expect(stream(replaceStream(text, STREAM.id, { ...unaware, portal: null })).portal).toBeNull();
    expect(readStreamInput(mergeStreamPatch(stream(text), { portalGroups: null })).portal).toEqual({ users: ['ada', 'ben'], groups: [] });
  });

  it('lässt sich nicht bearbeiten, wenn eine der Zeilen fehlt', () => {
    const text = addStream(CONFIG, STREAM);
    for (const part of ['acl portal_', 'map_ip_int']) {
      expect(stream(text.split('\n').filter((line) => !line.includes(part)).join('\n')).editable).toBe(false);
    }
  });
});

describe('Die Portalseite', () => {
  const PAGE: CreateServiceInput = {
    ...SERVICE,
    id: 'vpn',
    domains: ['vpn.example.org', 'vpn-v4.example.org', 'vpn-v6.example.org'],
    servers: [{ name: '', target: '127.0.0.1:7080', weight: null }],
    lockedDomains: [],
    portal: null,
    portalPage: true,
  };
  const text = addService(CONFIG, PAGE);

  it('liest zurück, was geschrieben wurde', () => {
    expect(find(text, 'vpn')).toMatchObject({ portalPage: true, editable: true, extras: [] });
    expect(portalPageId(text)).toBe('vpn');
    expect(portalPageId(CONFIG)).toBeNull();
    expect(replaceService(text, 'vpn', toCreateInput(find(text, 'vpn')))).toBe(text);
    expect(removeService(text, 'vpn')).toBe(CONFIG);
  });

  it('lässt nur genaue Pfade durch, und die Zeilen gehen bei keiner Änderung verloren', () => {
    expect(PORTAL_PAGE_LINES[0]).toMatch(/^http-request deny deny_status 404 if !\{ path -m str -- \/ /);
    const { portalPage: _page, ...unaware } = toCreateInput(find(text, 'vpn'));
    expect(find(replaceService(text, 'vpn', unaware), 'vpn').portalPage).toBe(true);
    const cut = text.split('\n').filter((line) => !line.includes(PORTAL_PAGE_LINES[1])).join('\n');
    expect(find(cut, 'vpn')).toMatchObject({ portalPage: false, editable: false });
  });

  it('nimmt keine Einstellungen an, die nur ein gewöhnliches Ziel hat', () => {
    expect(validateCreateInput(PAGE)).toBeNull();
    expect(validateCreateInput({ ...PAGE, paused: true })).toBeNull();
    for (const extra of [{ tunnel: true }, { lockedDomains: ['vpn.example.org'], allowedIps: ['192.0.2.1'] }]) {
      expect(validateCreateInput({ ...PAGE, ...extra })).not.toBeNull();
    }
  });

  it('bekommt die Rückkehradresse der Anbieter, auch ohne eine Sperre auf Benutzer', () => {
    const context = { port: 7080, generations: new Map(), groups: new Map(), returnTo: { host: 'strix.example.org', needed: false } };
    expect(usesAccess(text)).toBe(true);
    expect(syncAccess(text, context)).toContain('/.strix/rueckkehr');
    expect(syncAccess(text.replace('    # Globale HTTPS-Settings\n', ''), context)).toContain('/.strix/rueckkehr');
    expect(syncAccess(text, { ...context, returnTo: null })).toBe(text);
  });

  it('nennt die Namen für IPv4 und IPv6', () => {
    expect(familyDomain('vpn.example.org', 4, false)).toBe('vpn-v4.example.org');
    expect(familyDomain('example.org', 6, true)).toBe('v6.example.org');
    expect(familyHosts(PAGE.domains)).toEqual({ 4: 'vpn-v4.example.org', 6: 'vpn-v6.example.org' });
    expect(familyHosts(['example.org', 'v4.example.org', 'www.example.org'])).toEqual({ 4: 'v4.example.org' });
  });
});

describe('Die Listen', () => {
  it('halten Adresse und Ende', () => {
    const map = new Map([['2001:db8:1:2::/64', 1798761600], ['198.51.100.7', 1798765200]]);
    expect(parsePortalMap(renderPortalMap(map))).toEqual(map);
    expect(renderPortalMap(new Map())).toBe('');
  });

  it('legt jeder Vorgang selbst an: eine alte Fassung vermisst sie nicht', () => {
    expect(referencedFiles(addStream(addService(CONFIG, SERVICE), STREAM)).map((file) => file.path)).toEqual(['/etc/haproxy/certs']);
  });
});
