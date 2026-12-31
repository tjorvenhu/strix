import { describe, expect, it, vi } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { applyBaseConfigDrifts, diffBaseConfig } from '@/lib/haproxy/base-config-diff';
import { readBaseSettings, writeBaseSettings } from '@/lib/haproxy/base-settings';
import {
  addScope,
  addService,
  applyGlobalSettings,
  parseGlobalSettings,
  parseHaproxyConfig,
  readServiceInput,
  removeService,
  toCreateInput,
  validateNewService,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import * as configModule from '@/lib/haproxy/config';
import { syncEdge } from '@/lib/haproxy/edge';
import { plainListeners, PROXY_FROM_MAX, readProxyFrom, validateProxyFrom } from '@/lib/haproxy/listeners';
import { nameRules, passthroughEntries } from '@/lib/haproxy/passthrough';
import { mergeStreamPatch } from '@/lib/haproxy/patch';
import { refuseSurfaceOptions, refuseSurfacePassthrough } from '@/lib/haproxy/protected';
import { proxyProtocolWarning } from '@/lib/haproxy/protection-guard';
import { addStream, parseBindPorts, parseStreams, removeStream, replaceStream, validateNewStream, type CreateStreamInput } from '@/lib/haproxy/streams';
import { toStreamInput } from '../helpers/stream-input';
import { fromTrialPorts, inRealPorts, toTrialPorts } from '@/lib/haproxy/trial-ports';
import { germanText, type Message } from '@/lib/i18n/translate';

/**
 * Was Strix an Port 80 und 443 einsetzt und wieder herausnimmt. Ob HAProxy damit das Richtige tut, zeigt
 * `scripts/verify-tls-edge.ts`.
 */

const OPTIONS = { ipv6: true, errorStatuses: [404, 503] };
const BASE = addScope(renderBaseConfig(OPTIONS), 'KUNDEN');
const site = (id: string, domains: string[], extra: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
  ...readServiceInput({ scope: 'KUNDEN', id, domains, servers: [{ name: 'server1', target: '192.0.2.4:80' }] }),
  ...extra,
});
const passed = (id: string, domains: string[], extra: Partial<CreateStreamInput> = {}): CreateStreamInput => ({
  scope: 'KUNDEN',
  id,
  name: '',
  port: 443,
  domains,
  servers: [{ name: 'server1', target: '192.0.2.9:443', weight: null }],
  balance: null,
  check: true,
  allowedSources: [],
  ...extra,
});
const CERT = { ca: 'firma', required: true, header: null };

const WITH_SITE = addService(BASE, site('app', ['app.example.org']));
const PASSED = syncEdge(addStream(WITH_SITE, passed('tls_mail', ['mail.example.org'])));
const LB = ['192.0.2.1', '2001:db8::/64'];
const ALL = syncEdge(addStream(addService(BASE, site('app', ['app.example.org'], { clientCert: CERT })), passed('tls_mail', ['mail.example.org'])), LB);
const text = (message: Message | null) => (message ? germanText(message) : null);

describe('Ohne eingeschaltete Funktion', () => {
  it('bleibt die Datei Zeichen für Zeichen dieselbe', () => {
    expect(syncEdge(WITH_SITE)).toBe(WITH_SITE);
    expect(syncEdge(WITH_SITE, [])).toBe(WITH_SITE);
    expect(plainListeners(WITH_SITE)).toBe(WITH_SITE);
    const foreign = 'frontend web\r\n  bind *:80\r\n  bind :443 ssl crt /x.pem # eigenes\r\n';
    expect(syncEdge(foreign)).toBe(foreign);
  });

  it('auch wieder, nachdem alles ausgeschaltet ist', () => {
    const off = syncEdge(removeStream(ALL, 'tls_mail'), []);
    expect(off).toContain('crt-list');
    expect(syncEdge(removeService(off, 'app'))).toBe(removeService(WITH_SITE, 'app'));
    expect(plainListeners(PASSED)).toBe(addStream(WITH_SITE, passed('tls_mail', ['mail.example.org'])));
  });
});

describe('TLS durchreichen', () => {
  it('stellt ein Frontend vor Port 443 und lässt HTTP/3, wo es ist', () => {
    const [front, back] = [PASSED.slice(PASSED.indexOf('frontend strix_sni')), PASSED.slice(0, PASSED.indexOf('frontend strix_sni'))];
    expect(front).toMatch(/^ {4}bind :443$/m);
    expect(front).toContain('use_backend tls_mail if { req.ssl_sni -i mail.example.org }');
    expect(front).toContain('default_backend strix_https');
    expect(front).toContain('send-proxy-v2');
    expect(back).toContain('# STRIX SNI: bind :443 ');
    expect(back).toMatch(/^ {4}bind unix@\S+ accept-proxy .*mode 600 .*\bssl crt \/etc\/haproxy\/certs\//m);
    expect(back.match(/^ {4}bind quic\S+/gm)).toEqual(BASE.match(/^ {4}bind quic\S+/gm));
    expect(back).not.toMatch(/^ {4}bind :443/m);
  });

  it('ist beim zweiten Mal unverändert und schreibt jeden Port nur einmal', () => {
    expect(syncEdge(PASSED)).toBe(PASSED);
    expect(syncEdge(ALL)).toBe(ALL);
    const sections = parseBindPorts(ALL).filter((bind) => bind.port === 443).map((bind) => bind.section);
    expect(new Set(sections)).toEqual(new Set([...parseBindPorts(BASE).filter((bind) => bind.port === 443 && bind.section !== 'frontend public_https').map((bind) => bind.section), ...sections]));
    expect(sections).toContain('frontend strix_sni');
  });

  it('liest das Ziel wieder, und derselbe Eintrag noch einmal ändert nichts', () => {
    const input = passed('tls_mail', ['mail.example.org', '*.mail.example.org'], { sendProxy: 'v1', allowedSources: ['198.51.100.0/24'], name: 'Post' });
    const config = syncEdge(addStream(WITH_SITE, input));
    const stream = parseStreams(config).find((entry) => entry.id === 'tls_mail')!;
    expect(stream).toMatchObject({ domains: input.domains, port: 443, sendProxy: 'v1', allowedSources: input.allowedSources, name: 'Post', extras: [], editable: true });
    expect(syncEdge(replaceStream(config, 'tls_mail', toStreamInput(stream)!))).toBe(config);
    // Gelesen werden weiter alle anderen Ziele, und keine Sperre greift hinter dem Backend.
    expect(parseHaproxyConfig(config).map((service) => service.id)).toContain('app');
    expect(config).toContain('tcp-request content reject if !{ src 198.51.100.0/24 }');
  });

  it('kennt Reserve, Länder und angemeldete Adressen, in einem Backend geprüft', () => {
    const input = passed('tls_mail', ['mail.example.org'], {
      servers: [{ name: 'server1', target: '192.0.2.9:443', weight: null }, { name: 'server2', target: '192.0.2.10:443', weight: null, backup: true }],
      sendProxy: 'v2',
      allowedCountries: ['AT', 'DE'],
      portal: { users: ['ada'], groups: [] },
      allowedSources: ['198.51.100.0/24'],
    });
    const config = syncEdge(addStream(WITH_SITE, input));
    const stream = parseStreams(config).find((entry) => entry.id === 'tls_mail')!;
    expect(stream).toMatchObject({ sendProxy: 'v2', allowedCountries: ['AT', 'DE'], portal: input.portal, allowedSources: input.allowedSources, extras: [], editable: true });
    expect(stream.servers.map((server) => server.backup ?? false)).toEqual([false, true]);
    expect(replaceStream(config, 'tls_mail', toStreamInput(stream))).toBe(config);
    const own = config.slice(config.indexOf('backend tls_mail'), config.indexOf('# END AUTO KUNDEN BACKENDS'));
    // In einem Backend lehnt HAProxy `connection` ab.
    expect(own).not.toContain('tcp-request connection');
    expect(own).toContain('server2 192.0.2.10:443 check send-proxy-v2 backup');
    // Von Hand vertauscht ist nicht mehr, was Strix schreibt.
    expect(parseStreams(config.replace('tcp-request content reject if !strix_allowed', 'tcp-request connection reject if !strix_allowed')).find((entry) => entry.id === 'tls_mail')).toMatchObject({ editable: false });
  });

  it('der genauere Name gewinnt, auch gegen eine durchgereichte Wildcard', () => {
    const entries = [{ id: 'tls_alle', domains: ['*.example.org'] }, { id: 'tls_lab', domains: ['*.lab.example.org', 'x.example.org'] }];
    expect(nameRules(entries, ['app.example.org', 'www.example.com'])).toEqual([
      { name: 'x.example.org', id: 'tls_lab' },
      { name: 'app.example.org', id: null },
      { name: '*.lab.example.org', id: 'tls_lab' },
      { name: '*.example.org', id: 'tls_alle' },
    ]);
    // Auch ein Name mit nur einem Buchstaben davor, so lang wie die Wildcard selbst.
    expect(nameRules([{ id: 'tls_alle', domains: ['*.example.org'] }], ['a.example.org'])[0]).toEqual({ name: 'a.example.org', id: null });
    const config = syncEdge(addStream(WITH_SITE, passed('tls_alle', ['*.example.org'])));
    expect(config).toContain('use_backend strix_https if { req.ssl_sni -i app.example.org }');
    // Kommt ein Ziel dazu, kommt sein Name dazu.
    expect(syncEdge(addService(config, site('neu', ['neu.example.org'])))).toMatch(/use_backend strix_https if \{ req\.ssl_sni -i [^}]*neu\.example\.org/);
  });

  it('dieselbe Domain geht nicht zweimal', () => {
    expect(() => addStream(PASSED, passed('tls_b', ['mail.example.org']))).toThrow();
    expect(() => addStream(PASSED, passed('tls_b', ['app.example.org']))).toThrow();
    expect(() => addService(PASSED, site('b', ['mail.example.org']))).toThrow();
    expect(() => addService(PASSED, site('strix_sni', ['b.example.org']))).toThrow();
  });

  it('prüft die Eingabe', () => {
    const check = (extra: Partial<CreateStreamInput>) => text(validateNewStream(passed('', ['mail.example.org'], extra)));
    expect(check({})).toBeNull();
    expect(check({ port: 8443 })).toContain('nur auf Port 443');
    expect(check({ domains: ['mail'] })).toContain('Ungültiger Domainname');
    expect(check({ domains: ['a.example.org', 'a.example.org'] })).toContain('doppelt');
    expect(check({ domains: ['a*.example.org'] })).toContain('Wildcard');
    expect(check({ sendProxy: 'v3' as 'v2' })).toContain('PROXY-Protokoll');
    expect(check({ domains: [] })).toContain('Websites');
  });

  it('eine Änderung ohne Domains lässt sie stehen', () => {
    const stream = parseStreams(PASSED).find((entry) => entry.id === 'tls_mail')!;
    expect(mergeStreamPatch(stream, { name: 'Post' }).domains).toEqual(['mail.example.org']);
  });

  it('von Hand geänderte Namen sind nicht mehr zu ändern', () => {
    const changed = PASSED.replace('acl sni_tls_mail req.ssl_sni -i mail.example.org', 'acl sni_tls_mail req.ssl_sni -m beg -i mail');
    expect(parseStreams(changed).find((entry) => entry.id === 'tls_mail')).toMatchObject({ editable: false });
    expect(passthroughEntries(changed)).toEqual([]);
  });

  it('die Oberfläche von Strix geht nicht ans falsche Ziel', () => {
    const refused = (own: string, domains: string[], host = 'strix.example.org') => refuseSurfacePassthrough({ serviceId: 'app', scope: 'KUNDEN', host, url: `https://${host}` }, addStream(addService(BASE, site('app', [own])), passed('tls_a', domains)), [own]) !== null;
    expect(refused('*.example.org', ['strix.example.org'])).toBe(true);
    expect(refused('strix.example.org', ['*.example.org'])).toBe(false);
    expect(refused('*.lab.example.org', ['*.example.org'], 'strix.lab.example.org')).toBe(false);
    expect(refused('*.example.org', ['mail.example.org'])).toBe(false);
  });

  it('braucht einen eigenen Port 443', () => {
    const bare = addScope('frontend web\n    mode http\n    bind :80\n\n    # Globale HTTPS-Settings\n    option forwardfor\n', 'KUNDEN');
    expect(() => syncEdge(addStream(bare, passed('tls_a', ['a.example.org'])))).toThrow(/Port 443/);
  });

  it('der Socket liegt im chroot, oder ohne einen dort, wo HAProxy ihn findet', () => {
    const socket = (config: string) => /server https (\S+)/.exec(syncEdge(addStream(config, passed('tls_a', ['a.example.org']))))![1];
    expect(BASE).toContain('chroot /var/lib/haproxy');
    expect(socket(BASE)).toBe('unix@/strix-https.sock');
    expect(socket(BASE.replace('    chroot /var/lib/haproxy\n', ''))).toBe('unix@/var/lib/haproxy/strix-https.sock');
    expect(() => socket(BASE.replace('chroot /var/lib/haproxy', 'chroot auto'))).toThrow(/chroot auto/);
  });

  it('deutet nur neben einer durchgereichten Wildcard die ganze Datei', () => {
    const parse = vi.spyOn(configModule, 'parseHaproxyConfig');
    syncEdge(PASSED);
    syncEdge(addService(BASE, site('app', ['app.example.org'], { clientCert: CERT })));
    expect(parse).not.toHaveBeenCalled();
    syncEdge(addStream(WITH_SITE, passed('tls_alle', ['*.example.org'])));
    expect(parse).toHaveBeenCalled();
    parse.mockRestore();
  });
});

describe('Von Hand geändert', () => {
  const edits: [string, string | RegExp, string, string][] = [
    ['eine eigene Regel im Frontend davor', '    mode tcp\n    option tcplog\n', '    mode tcp\n    option tcplog\n    maxconn 500\n', 'maxconn 500'],
    ['eine eigene Weiche davor', '    default_backend strix_https', '    use_backend tls_x if { req.ssl_sni -i x.example.org }\n    default_backend strix_https', 'x.example.org'],
    ['eine Zeile hinter dem Block', / send-proxy-v2\n*$/, ' send-proxy-v2\n\n    timeout server 5m\n', 'timeout server 5m'],
    ['eine Angabe an der inneren bind-Zeile', /( {4}bind unix@.*)/, '$1 ssl-min-ver TLSv1.3', 'ssl-min-ver TLSv1.3'],
    ['eine fehlende Leerzeile vor den globalen Einstellungen', '-m bool }\n\n', '-m bool }\n', 'Leerzeile'],
    ['eine fehlende Zeile', '    tcp-request inspect-delay 5s\n', '', 'inspect-delay'],
    ['ein fehlendes Ende', /\nbackend strix_https\n[^]*$/, '\n', 'backend strix_https'],
    ['umgeschriebene Domains', 'acl sni_tls_mail req.ssl_sni -i mail', 'acl sni_tls_mail req.ssl_sni -m str -i mail', 'acl sni_tls_mail'],
  ];

  it.each(edits)('%s hält jede Änderung auf, statt still zu verschwinden', (_name, from, to, named) => {
    const changed = PASSED.replace(from, to);
    expect(changed).not.toBe(PASSED);
    const attempts = [
      () => syncEdge(addService(changed, site('neu', ['neu.example.org']))),
      () => syncEdge(changed, LB),
      () => writeBaseSettings(changed, OPTIONS, { client: 77 }),
    ];
    for (const attempt of attempts) expect(attempt).toThrow(named);
  });

  it('beim Entfernen des letzten Ziels bleiben die globalen Einstellungen auch ohne die Leerzeile', () => {
    const plain = plainListeners(PASSED.replace('-m bool }\n\n', '-m bool }\n'));
    for (const kept of ['# Globale HTTPS-Settings', 'Strict-Transport-Security', 'acl host_app']) expect(plain).toContain(kept);
  });

  it('auch während einer Probe erkennt Strix seine eigenen Zeilen', () => {
    const trial = toTrialPorts(PASSED, 8000).text;
    expect(fromTrialPorts(writeBaseSettings(trial, OPTIONS, { client: 77 }))).toBe(writeBaseSettings(PASSED, OPTIONS, { client: 77 }));
  });
});

describe('PROXY-Protokoll vom Load Balancer', () => {
  it('steht einmal je Frontend mit Port 80 oder 443 und wird wieder gelesen', () => {
    const config = syncEdge(WITH_SITE, LB);
    const rule = 'tcp-request connection expect-proxy layer4 if { src 192.0.2.1 2001:db8::/64 }';
    expect(config.split(rule)).toHaveLength(3);
    expect(readProxyFrom(config)).toEqual(LB);
    expect(parseGlobalSettings(config).proxyProtocolFrom).toEqual(LB);
    expect(syncEdge(config)).toBe(config);
    expect(syncEdge(config, [])).toBe(WITH_SITE);
  });

  it('mit durchgereichtem TLS nur an den Ports nach außen', () => {
    const inner = ALL.slice(ALL.indexOf('frontend public_https'), ALL.indexOf('frontend strix_sni'));
    expect(ALL.match(/expect-proxy/g)).toHaveLength(2 + (/bind quic/.test(inner) && inner.includes('expect-proxy') ? 1 : 0));
    expect(ALL.slice(ALL.indexOf('frontend strix_sni'))).toContain('expect-proxy');
  });

  it('von Hand eingerichtet bleibt es und lässt sich hier nicht ändern', () => {
    const own = WITH_SITE.replace('    bind :443', '    tcp-request connection expect-proxy layer4 if { src 192.0.2.77 }\n    bind :443');
    expect(readProxyFrom(own)).toBeNull();
    expect(syncEdge(own)).toBe(own);
    expect(() => syncEdge(own, LB)).toThrow(/von Hand/);
  });

  it('nimmt nur Adressen, die ein Load Balancer sein können', () => {
    expect(validateProxyFrom(LB)).toBeNull();
    expect(text(validateProxyFrom(['0.0.0.0/0']))).toContain('zu groß');
    expect(text(validateProxyFrom(['::/0']))).toContain('zu groß');
    expect(text(validateProxyFrom(['lb.example.org']))).toContain('Keine gültige Adresse');
    // Darin liegt jede IPv4-Adresse, in der Schreibweise, in der HAProxy sie vergleicht.
    for (const mapped of ['::/16', '::ffff:0:0/96', '::ffff:0:0/90', '::ffff:c000:200/120', '::ffff:c000:201']) expect(text(validateProxyFrom([mapped])), mapped).toContain('IPv4');
    for (const fine of ['::1', '64:ff9b::/96', '::fffe:0:0/96', 'fd00::/16']) expect(validateProxyFrom([fine]), fine).toBeNull();
    expect(text(validateProxyFrom(['192.0.2.1', '192.0.2.1']))).toContain('doppelt');
    expect(text(validateProxyFrom(Array.from({ length: PROXY_FROM_MAX + 1 }, (_, i) => `192.0.2.${i}`)))).toContain('Mehr als');
  });

  it('warnt, wenn die eigene Verbindung abreißen könnte', () => {
    expect(text(proxyProtocolWarning([], ['192.0.2.0/24'], '192.0.2.5'))).toContain('192.0.2.5');
    expect(proxyProtocolWarning([], ['192.0.2.0/24'], '198.51.100.5')).toBeNull();
    expect(proxyProtocolWarning(LB, LB, '192.0.2.1')).toBeNull();
    expect(text(proxyProtocolWarning(LB, [], '198.51.100.5'))).toContain('Schalten Sie es dort');
  });
});

describe('Zusammen mit dem, was sonst an den Ports hängt', () => {
  it('die Probe auf anderen Ports findet zurück', () => {
    const trial = toTrialPorts(ALL, 8000).text;
    expect(trial).toContain('bind :8443');
    expect(fromTrialPorts(trial)).toBe(ALL);
    expect(syncEdge(trial)).toBe(trial);
    const added = inRealPorts(trial, (config) => syncEdge(addStream(config, passed('tls_b', ['b.example.org']))));
    expect(fromTrialPorts(added)).toBe(syncEdge(addStream(ALL, passed('tls_b', ['b.example.org']))));
  });

  it('der Vergleich mit der Grundkonfiguration meldet keine Abweichung', () => {
    const before = diffBaseConfig(BASE, OPTIONS);
    for (const config of [PASSED, ALL, syncEdge(WITH_SITE, LB)]) expect(diffBaseConfig(config, OPTIONS)).toEqual(before);
  });

  it('eine Abweichung wird angeglichen, ohne die Zusätze zu verlieren', () => {
    const line = /^ {4}bind quic.*\n/m.exec(ALL)![0];
    const broken = ALL.replace(line, '');
    const fixed = applyBaseConfigDrifts(broken, OPTIONS, diffBaseConfig(broken, OPTIONS).drifts.map((drift) => drift.id));
    expect(fixed).toContain(line);
    expect(readProxyFrom(fixed)).toEqual(LB);
    expect(syncEdge(fixed)).toBe(fixed);
  });

  it('die Werte der Grundkonfiguration landen in der richtigen Zeile', () => {
    expect(readBaseSettings(ALL, OPTIONS)).toEqual(readBaseSettings(BASE, OPTIONS));
    expect(writeBaseSettings(ALL, OPTIONS, {})).toBe(ALL);
    const change = { client: 77, tlsMin: 'TLSv1.3' };
    expect(writeBaseSettings(BASE, OPTIONS, change)).not.toBe(BASE);
    const changed = writeBaseSettings(ALL, OPTIONS, change);
    expect(readBaseSettings(changed, OPTIONS)).toEqual(readBaseSettings(writeBaseSettings(BASE, OPTIONS, change), OPTIONS));
    expect(syncEdge(changed, LB)).toBe(changed);
    expect(fromTrialPorts(writeBaseSettings(toTrialPorts(ALL, 8000).text, OPTIONS, change))).toBe(changed);
  });

  it('die globalen Einstellungen lassen sich speichern', () => {
    const settings = parseGlobalSettings(ALL);
    expect(applyGlobalSettings(ALL, { ...settings, httpsLines: settings.httpsLines ?? [], protection: settings.protection ?? undefined, shield: settings.shield ?? undefined, proxyProtocolFrom: LB })).toBe(ALL);
  });

  it('Healthcheck mit eigenem Host, Reserve und Umschreiben gehen mit PROXY-Protokoll und Client-Zertifikat zusammen', () => {
    const input = site('app', ['app.example.org'], {
      servers: [{ name: 'server1', target: '192.0.2.4:443', weight: null }, { name: 'server2', target: '192.0.2.5:443', weight: null, backup: true }],
      sendProxy: 'v2', clientCert: { ...CERT, header: 'X-Wer' }, healthcheck: true, healthcheckPath: '/health', healthcheckHost: 'innen.example.org', backendTls: 'insecure',
      rewrite: { from: '/a', to: '/' }, compression: true, blockedCountries: ['CN'],
      custom: { backend: ['timeout server 5m'], frontend: ['http-request deny if { path /alt }'] },
    });
    const config = syncEdge(addService(BASE, input));
    const service = parseHaproxyConfig(config).find((entry) => entry.id === 'app')!;
    expect(service).toMatchObject({ extras: [], editable: true, sendProxy: 'v2', clientCert: input.clientCert, rewrite: input.rewrite, healthcheckHost: 'innen.example.org' });
    expect(syncEdge(addService(BASE, toCreateInput(service)))).toBe(config);
  });

  it('die Oberfläche selbst bekommt kein PROXY-Protokoll', () => {
    const surface = { serviceId: 'app', scope: 'KUNDEN', host: 'app.example.org', url: 'https://app.example.org' };
    expect(refuseSurfaceOptions(surface, 'app', { sendProxy: 'v2', healthcheck: false })).not.toBeNull();
    expect(refuseSurfaceOptions(surface, 'app', { sendProxy: null, healthcheck: false })).toBeNull();
  });

  it('die Portalseite kennt weder das eine noch das andere', () => {
    const portal = (extra: Partial<CreateServiceInput>) => validateNewService({ ...site('', ['vpn.example.org']), portalPage: true, healthcheck: false, ...extra });
    expect(portal({})).toBeNull();
    expect(portal({ clientCert: CERT })).not.toBeNull();
    expect(portal({ sendProxy: 'v1' })).not.toBeNull();
  });

  it('ein Ziel mit PROXY-Protokoll und Pfad-Regel wird gelesen, wie es geschrieben wurde', () => {
    const input = site('app', ['app.example.org'], {
      sendProxy: 'v2',
      healthcheck: true,
      backendTls: 'insecure',
      routes: [{ name: 'api', paths: ['/api'], servers: [{ name: 'server1', target: '192.0.2.4:81' }], check: true, backendTls: 'off', sendProxy: 'v1' }],
    });
    const config = addService(BASE, input);
    const service = parseHaproxyConfig(config).find((entry) => entry.id === 'app')!;
    expect(service).toMatchObject({ sendProxy: 'v2', extras: [], editable: true, routes: [{ sendProxy: 'v1' }] });
    expect(addService(BASE, toCreateInput(service))).toBe(config);
  });
});
