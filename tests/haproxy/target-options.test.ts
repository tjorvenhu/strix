import { describe, expect, it } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import {
  addScope,
  addService,
  applyGlobalSettings,
  onReserve,
  parseGlobalSettings,
  parseHaproxyConfig,
  parseProtection,
  readGlobalSettingsPatch,
  readServiceInput,
  removeService,
  replaceService,
  serviceKind,
  toCreateInput,
  validateCreateInput,
  type CreateServiceInput,
  type HaproxyService,
} from '@/lib/haproxy/config';
import { COMPRESSION_LINES } from '@/lib/haproxy/compression';
import { countryLines, geoBlockCountries, NO_COUNTRIES, refusesAddress, type CountryRule } from '@/lib/haproxy/countries';
import { readRewriteLine, rewriteLine, rewritePath, validateRewrite } from '@/lib/haproxy/path-rewrite';
import { countryLockout } from '@/lib/haproxy/protection-guard';
import { refuseSurfaceOptions, surfaceTarget } from '@/lib/haproxy/protected';
import { mergeServicePatch, mergeStreamPatch } from '@/lib/haproxy/patch';
import { addStream, parseStreams, readStreamInput, removeStream, replaceStream, validateStreamInput, type CreateStreamInput } from '@/lib/haproxy/streams';
import { toStreamInput } from '../helpers/stream-input';
import { germanText, type Message } from '@/lib/i18n/translate';

/** Healthcheck, Reserve, Umschreiben, Komprimierung und Länder: schreiben, zurücklesen, ändern, wegnehmen. */

const FRAME = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'TEST');
const de = (message: Message | null) => (message ? germanText(message) : message);

const BASE: CreateServiceInput = {
  scope: 'TEST', id: 'app', domains: ['app.example.org'], servers: [{ name: 'server1', target: '10.0.0.5:80', weight: null }], redirect: null, routes: [],
  balance: null, sticky: false, lockedDomains: [], passwordLock: null, responseHeaders: [], requestHeaders: [], tunnel: false,
  healthcheck: true, backendTls: 'off',
};
const RESERVE = [...BASE.servers, { name: 'server2', target: '10.0.0.6:80', weight: null, backup: true }];
const ROUTE = { name: 'ws', paths: ['/ws'], servers: [{ name: 'server1', target: '10.0.0.7:81' }], check: true, backendTls: 'off' as const };

const write = (patch: Partial<CreateServiceInput>) => addService(FRAME, { ...BASE, ...patch });
const only = (text: string): HaproxyService => parseHaproxyConfig(text)[0];
/** Schreiben, lesen, noch einmal schreiben: dieselbe Datei. Und entfernt bleibt nichts zurück. */
function roundTrip(patch: Partial<CreateServiceInput>): { text: string; service: HaproxyService } {
  const text = write(patch);
  const service = only(text);
  expect(service.editable, service.extras.join(' | ')).toBe(true);
  expect(replaceService(text, 'app', toCreateInput(service))).toBe(text);
  // So kommt es aus dem Formular und über die API.
  expect(replaceService(text, 'app', readServiceInput(JSON.parse(JSON.stringify(toCreateInput(service)))))).toBe(text);
  expect(replaceService(text, 'app', readServiceInput(mergeServicePatch(service, {})))).toBe(text);
  expect(removeService(text, 'app')).toBe(FRAME);
  return { text, service };
}
const readOnly = (text: string, needle: string) => {
  const service = only(text);
  expect(service.editable).toBe(false);
  expect(service.extras.join('\n')).toContain(needle);
};

describe('ohne die neuen Angaben', () => {
  it('steht dasselbe da wie immer', () => {
    const { text, service } = roundTrip({});
    expect(text).toContain(
      'backend app\n    option httpchk\n    http-check send meth GET uri / ver HTTP/1.1 hdr Host app.example.org\n    http-check expect status 200-499\n\n    server server1 10.0.0.5:80 check\n'
    );
    expect(service).toMatchObject({
      healthcheckPath: '/', healthcheckHost: null, healthcheckStatus: '200-499', compression: false, rewrite: null, ...NO_COUNTRIES,
    });
    expect(toCreateInput(service)).toEqual(BASE);
  });
});

describe('Healthcheck', () => {
  it('nimmt Pfad, Host und Statuscodes', () => {
    const { text, service } = roundTrip({ healthcheckPath: '/health?voll=1', healthcheckHost: 'innen.example.org:8080', healthcheckStatus: '200,204,300-399' });
    expect(text).toContain('    http-check send meth GET uri /health?voll=1 ver HTTP/1.1 hdr Host innen.example.org:8080\n    http-check expect status 200,204,300-399\n');
    expect(service).toMatchObject({ healthcheckPath: '/health?voll=1', healthcheckHost: 'innen.example.org:8080', healthcheckStatus: '200,204,300-399' });
  });

  it('geht mit eigenem Host auch unter einer Wildcard', () => {
    const wildcard = { domains: ['*.example.org'], servers: BASE.servers, scope: 'TEST', healthcheck: true };
    expect(readServiceInput(wildcard).healthcheck).toBe(false);
    expect(readServiceInput({ ...wildcard, healthcheckHost: 'App.example.org' })).toMatchObject({ healthcheck: true, healthcheckHost: 'app.example.org' });
    roundTrip({ domains: ['*.example.org'], healthcheckHost: 'app.example.org' });
  });

  it('nennt im SNI denselben Namen wie im Host-Header, eine Adresse nie', () => {
    expect(roundTrip({ backendTls: 'insecure', healthcheckHost: 'innen.example.org:8443' }).text).toContain('check-sni innen.example.org\n');
    expect(roundTrip({ backendTls: 'insecure', healthcheckHost: '10.0.0.5' }).text).toContain('check-sni app.example.org\n');
    expect(roundTrip({ backendTls: 'verify', healthcheckHost: 'innen.example.org', backendVerifyHost: 'fest.example.org' }).text).toContain('check-sni fest.example.org\n');
  });

  it('ist die Hauptdomain der Host, ist er keine eigene Angabe', () => {
    expect(readServiceInput({ ...BASE, healthcheckHost: 'app.example.org' })).not.toHaveProperty('healthcheckHost');
    // Wechselt die Hauptdomain, geht der Host nur dann mit, wenn er nicht eigens gesetzt ist.
    expect(readServiceInput(mergeServicePatch(only(write({})), { domains: ['neu.example.org'] }))).not.toHaveProperty('healthcheckHost');
    const own = only(write({ healthcheckHost: 'innen.example.org' }));
    expect(readServiceInput(mergeServicePatch(own, { domains: ['neu.example.org'] })).healthcheckHost).toBe('innen.example.org');
  });

  it('lehnt ab, was die Zeile zerlegt oder HAProxy nicht liest', () => {
    const check = (patch: Partial<CreateServiceInput>) => de(validateCreateInput({ ...BASE, ...patch }));
    for (const path of ['health', '/a b', '/a#b', '/a"b', '/a\\b', '/ä']) expect(check({ healthcheckPath: path })).toMatch(/Ungültiger Pfad für den Healthcheck/);
    for (const host of ['https://a.example', 'a b', 'a/b', '-a', 'a:port']) expect(check({ healthcheckHost: host })).toMatch(/Ungültiger Host/);
    for (const status of ['', '99', '600', '200-', '399-200', '200;204', '2xx']) expect(check({ healthcheckStatus: status })).toMatch(/Ungültige Statuscodes/);
    expect(readServiceInput({ ...BASE, healthcheckStatus: ' 200 - 399 , 401 ' }).healthcheckStatus).toBe('200-399,401');
  });

  it('liest eine unvollständige Prüfung nicht als seine eigene', () => {
    readOnly(write({}).replace('    http-check expect status 200-499\n', ''), 'http-check send');
    readOnly(write({}).replace('expect status 200-499', 'expect rstatus ^2'), 'rstatus');
  });
});

describe('Reserve', () => {
  it('steht als backup in der Zeile und macht aus einem Ziel keine Lastverteilung', () => {
    const { text, service } = roundTrip({ servers: RESERVE });
    expect(text).toContain('    server server1 10.0.0.5:80 check\n    server server2 10.0.0.6:80 check backup\n');
    expect(service.servers.map((server) => server.backup)).toEqual([undefined, true]);
    expect(serviceKind(service)).toBe('proxy');
  });

  it('trägt bei Sitzungsbindung keine Marke: sonst blieben Besucher auf ihr', () => {
    const servers = [{ ...BASE.servers[0], weight: 3 }, { name: 'server3', target: '10.0.0.8:80', weight: null }, RESERVE[1]];
    const { text, service } = roundTrip({ servers, sticky: true, balance: 'leastconn' });
    expect(text).toContain('check weight 3 cookie server1\n    server server3 10.0.0.8:80 check cookie server3\n    server server2 10.0.0.6:80 check backup\n');
    expect(service.sticky).toBe(true);
    expect(serviceKind(service)).toBe('balance');
    readOnly(text.replace('check backup', 'check cookie server2 backup'), 'cookie server2 backup');
  });

  it('steht hinter HTTPS und seinem SNI', () => {
    expect(roundTrip({ servers: RESERVE, backendTls: 'insecure' }).text).toContain('sni req.hdr(host) check-sni app.example.org backup\n');
  });

  it('braucht die Prüfung, ein gewöhnliches Ziel und kein Gewicht', () => {
    const check = (patch: Partial<CreateServiceInput>) => de(validateCreateInput({ ...BASE, servers: RESERVE, ...patch }));
    expect(check({})).toBeNull();
    expect(check({ healthcheck: false })).toMatch(/springt nie ein/);
    expect(check({ servers: [RESERVE[1]] })).toMatch(/mindestens ein gewöhnliches Ziel/);
    expect(check({ servers: [RESERVE[0], { ...RESERVE[1], weight: 2 }] })).toMatch(/kein Gewicht/);
  });

  it('lässt eine von Hand geschriebene, die nie einspringt, in Ruhe', () => {
    readOnly(write({ healthcheck: false }).replace('server server1 10.0.0.5:80', 'server server1 10.0.0.5:80\n    server server2 10.0.0.6:80 backup'), 'backup');
    readOnly(write({ routes: [ROUTE] }).replace('10.0.0.7:81 check', '10.0.0.7:81 check\n    server server2 10.0.0.8:81 check backup'), 'backup');
  });

  it('bleibt bei einem Teil-Patch stehen und wirft ihr Gewicht ab', () => {
    const current = only(write({ servers: RESERVE }));
    expect(mergeServicePatch(current, { servers: [{ name: 'server1', target: '10.0.0.9:80' }, { name: 'server2' }] }).servers).toEqual([
      { name: 'server1', target: '10.0.0.9:80', weight: null, backup: false },
      { name: 'server2', target: '10.0.0.6:80', weight: null, backup: true },
    ]);
    const weighted = only(write({ servers: [{ ...BASE.servers[0], weight: 2 }, { name: 'server2', target: '10.0.0.6:80', weight: 1 }] }));
    const next = readServiceInput(mergeServicePatch(weighted, { servers: [{ name: 'server1' }, { name: 'server2', backup: true }] }));
    expect(de(validateCreateInput(next))).toBeNull();
  });

  it('sagt, wenn sie eingesprungen ist', () => {
    const service = only(write({ servers: RESERVE }));
    const states = (first: string, second: string) => [
      { backend: 'app', server: 'server1', status: first },
      { backend: 'app', server: 'server2', status: second },
    ];
    expect(onReserve(service, states('DOWN', 'UP'))).toBe(true);
    expect(onReserve(service, states('UP 1/3', 'UP'))).toBe(false);
    expect(onReserve(service, states('DOWN', 'DOWN'))).toBe(false);
    expect(onReserve(service, [])).toBe(false);
    expect(onReserve({ id: 'app', servers: service.servers.slice(0, 1) }, states('DOWN', 'UP'))).toBe(false);
  });
});

describe('Pfade umschreiben', () => {
  it.each([
    [{ from: '/app', to: '/' }, [['/app', '/'], ['/app/', '/'], ['/app/x', '/x'], ['/app//boese.example', '/boese.example'], ['/apple', '/apple'], ['/', '/']]],
    [{ from: '/app', to: '/neu' }, [['/app', '/neu'], ['/app/', '/neu/'], ['/app/x', '/neu/x'], ['/apple', '/apple']]],
    [{ from: '/', to: '/neu/v1' }, [['/', '/neu/v1/'], ['/x', '/neu/v1/x']]],
    [{ from: '/a.b+c', to: '/x' }, [['/a.b+c/1', '/x/1'], ['/aXbbc/1', '/aXbbc/1']]],
  ] as const)('%o', (rewrite, cases) => {
    const line = rewriteLine(rewrite);
    expect(readRewriteLine(line)).toEqual(rewrite);
    // Dieselbe Regel, wie HAProxy sie liest, und wie das Formular sie vorrechnet.
    const [, pattern, format] = /replace-path (\S+) (\S+)$/.exec(line)!;
    for (const [path, expected] of cases) {
      const match = new RegExp(pattern).exec(path);
      expect(match ? format.replace(/\\(\d)/g, (_, group: string) => match[Number(group)] ?? '') : path, path).toBe(expected);
      expect(rewritePath(rewrite, path), path).toBe(expected);
    }
  });

  it('steht nur im eigenen Backend, am Ziel wie an der Regel', () => {
    const { text, service } = roundTrip({
      rewrite: { from: '/', to: '/shop' },
      routes: [{ ...ROUTE, rewrite: { from: '/ws', to: '/' } }, { ...ROUTE, name: 'api', paths: ['/api'] }],
      requestHeaders: [{ name: 'X-Test', value: '1' }],
    });
    expect(text).toContain('backend app\n    http-request set-header X-Test "1"\n    http-request replace-path ^(/.*)$ /shop\\1\n');
    expect(text).toContain('backend app_ws\n    http-request set-header X-Test "1"\n    http-request replace-path ^/ws(/+|$)(.*)$ /\\2\n');
    expect(service.rewrite).toEqual({ from: '/', to: '/shop' });
    expect(service.routes.map((route) => route.rewrite)).toEqual([{ from: '/ws', to: '/' }, null]);
    // Alles, was über Zugriff und Weiche entscheidet, steht vorher und sieht den Pfad des Besuchers.
    expect(text.slice(0, text.indexOf('backend app\n'))).not.toContain('replace-path');
  });

  it('nimmt einen Schrägstrich am Ende nicht wörtlich und lehnt ab, was ein Muster wäre', () => {
    expect(readServiceInput({ ...BASE, rewrite: { from: '/app/', to: '/neu//' } }).rewrite).toEqual({ from: '/app', to: '/neu' });
    expect(readServiceInput({ ...BASE, rewrite: { from: '', to: '' } })).not.toHaveProperty('rewrite');
    for (const path of ['app', '', '/a b', '/a(b)', '/a/../b', '/%61', '/a*', '/a?b', '/a\\1', `/${'a'.repeat(200)}`]) {
      expect(de(validateRewrite({ from: path, to: '/x' })), path).toMatch(/Ungültiger Pfad/);
      expect(de(validateRewrite({ from: '/x', to: path })), path).toMatch(/Ungültiger Pfad/);
    }
    expect(de(validateRewrite({ from: '/x', to: '/x' }))).toMatch(/durch sich selbst/);
  });

  it('fasst fremde Regeln nicht an', () => {
    const own = write({ rewrite: { from: '/app', to: '/' } });
    readOnly(own.replace('replace-path ^/app', 'replace-path ^/(app|web)'), 'replace-path');
    readOnly(own.replace(' /\\2\n', ' /\\2 if METH_GET\n'), 'if METH_GET');
    readOnly(own.replace(/( +http-request replace-path .*\n)/, '$1$1'), 'replace-path');
  });
});

describe('Komprimierung', () => {
  it('steht in jedem Backend und gilt nur ganz', () => {
    const { text, service } = roundTrip({ compression: true, routes: [ROUTE] });
    expect(service.compression).toBe(true);
    expect(text.split(COMPRESSION_LINES[0])).toHaveLength(3);
    readOnly(text.replaceAll(`    ${COMPRESSION_LINES[1]}\n`, ''), COMPRESSION_LINES[0]);
    readOnly(text.replaceAll('compression algo gzip', 'compression algo gzip deflate'), 'deflate');
  });

  it('lässt Ereignisse, Bilder und Archive aus', () => {
    // HAProxy vergleicht den Anfang der Art.
    const packed = (type: string) => COMPRESSION_LINES[1].split(' ').slice(2).some((entry) => type.startsWith(entry));
    for (const type of ['text/event-stream', 'image/png', 'video/mp4', 'application/zip', 'application/x-ndjson', 'font/woff2']) expect(packed(type), type).toBe(false);
    for (const type of ['text/html; charset=utf-8', 'application/json', 'image/svg+xml']) expect(packed(type), type).toBe(true);
  });
});

const DE_AT: CountryRule = { blockedCountries: [], allowedCountries: ['AT', 'DE'] };
const NO_CN: CountryRule = { blockedCountries: ['CN'], allowedCountries: [] };

describe('Länder an einem Ziel', () => {
  it('stehen in jedem Backend zuerst, vor der Pause und der Umschreibung', () => {
    const { text, service } = roundTrip({ ...DE_AT, paused: true, rewrite: { from: '/a', to: '/' }, routes: [ROUTE] });
    const block = countryLines(DE_AT, 'http').map((line) => `    ${line}\n`).join('');
    expect(text).toContain(`backend app\n${block}    http-request return status 503`);
    expect(text).toContain(`backend app_ws\n${block}`);
    expect(service).toMatchObject(DE_AT);
    expect(geoBlockCountries(text)).toEqual(['AT', 'DE']);
    // Nicht im Frontend: die ACL einer Wildcard träfe auch andere Ziele.
    expect(text.slice(0, text.indexOf('backend app\n'))).not.toContain('strix_allowed_countries');
  });

  it('gelten auch für eine Weiterleitung und neben einer Sperre', () => {
    const redirect = { to: 'https://example.org', keepPath: false, permanent: false };
    expect(roundTrip({ ...NO_CN, servers: [], healthcheck: false, redirect }).service.redirect).toEqual(redirect);
    // Offene Pfade und durchgelassene Adressen setzen Variablen, die diese Regel nicht liest.
    const { text } = roundTrip({ ...NO_CN, lockedDomains: ['app.example.org'], allowedIps: ['192.0.2.0/24'], openPaths: ['/health'], bypassIps: ['198.51.100.9'] });
    expect(text).toMatch(/deny_status 403 if strix_blocked_countries !\{ path_reg [^}]+ \}\n/);
  });

  it('lassen nur ganze, genaue Pfade durch', () => {
    const pattern = new RegExp(/path_reg (\S+) \}/.exec(countryLines(NO_CN, 'http').at(-1)!)![1]);
    for (const path of ['/.well-known/acme-challenge/aB_-9', '/api/sync/node']) expect(pattern.test(path), path).toBe(true);
    for (const path of ['/.well-known/acme-challenge/../../login', '/.well-known/acme-challenge/a/b', '/xwell-known/acme-challenge/a', '/api/sync/node/x', '/.well-known/acme-challenge/']) {
      expect(pattern.test(path), path).toBe(false);
    }
  });

  it('teilen lange Listen auf Zeilen, die HAProxy liest', () => {
    const many = { blockedCountries: [], allowedCountries: Array.from({ length: 45 }, (_, i) => `${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`) };
    for (const line of countryLines(many, 'http')) expect(line.split(' ').length).toBeLessThanOrEqual(64);
    roundTrip(many);
  });

  it('lassen Fremdes in Ruhe', () => {
    const own = write(DE_AT);
    readOnly(own.replace('100.64.0.0/10 ', ''), 'strix_allowed_countries');
    readOnly(write({ ...NO_CN, routes: [ROUTE] }).replace(/backend app_ws\n +acl.*\n/, 'backend app_ws\n'), 'strix_blocked_countries');
  });

  it('entscheiden für private und unbekannte Adressen eindeutig', () => {
    const cases: [ip: string, country: string | null, blocked: boolean, allowed: boolean][] = [
      ['198.51.100.7', 'CN', true, true],
      ['198.51.100.7', 'DE', false, false],
      ['198.51.100.7', null, false, true],
      ['2001:db8::1', null, false, true],
      ['192.168.1.5', null, false, false],
      ['100.101.102.103', null, false, false],
      ['fd12::1', null, false, false],
      ['unknown', null, false, false],
    ];
    for (const [ip, country, blocked, allowed] of cases) {
      expect(refusesAddress(NO_CN, ip, country), `${ip} ${country} sperren`).toBe(blocked);
      expect(refusesAddress(DE_AT, ip, country), `${ip} ${country} zulassen`).toBe(allowed);
    }
  });

  it('stellen um, wenn ein Teil-Patch nur die andere Liste nennt', () => {
    const current = only(write(NO_CN));
    const next = (body: Record<string, unknown>) => {
      const { blockedCountries, allowedCountries } = readServiceInput(mergeServicePatch(current, body));
      return [blockedCountries, allowedCountries];
    };
    expect(next({})).toEqual([['CN'], undefined]);
    expect(next({ allowedCountries: ['de'] })).toEqual([undefined, ['DE']]);
    expect(next({ allowedCountries: [] })).toEqual([['CN'], undefined]);
    expect(next({ blockedCountries: null })).toEqual([undefined, undefined]);
    expect(de(validateCreateInput({ ...BASE, blockedCountries: ['CN'], allowedCountries: ['DE'] }))).toMatch(/beides zugleich/);
  });
});

describe('Länder für alle Ziele', () => {
  const HTTPS = parseGlobalSettings(FRAME).httpsLines!;
  const settings = (rule: CountryRule) => applyGlobalSettings(FRAME, { httpsLines: HTTPS, protection: { blockedIps: [], ...rule, rateLimit: null } });

  it('schreibt und liest „nur diese zulassen“', () => {
    const text = settings(DE_AT);
    expect(parseProtection(text)).toEqual({ blockedIps: [], ...DE_AT, rateLimit: null });
    expect(text).toContain('    http-request deny deny_status 403 if !strix_allowed_countries !{ path_reg ');
    expect(text.slice(text.indexOf('frontend public_http\n'), text.indexOf('frontend public_https'))).not.toContain('strix_');
    expect(geoBlockCountries(text)).toEqual(['AT', 'DE']);
    expect(applyGlobalSettings(text, { httpsLines: HTTPS, protection: { blockedIps: [], ...NO_COUNTRIES, rateLimit: null } })).toBe(FRAME);
  });

  it('„sperren“ und „zulassen“ aus der Statistik meinen dann die Liste der zugelassenen', () => {
    const patch = (rule: CountryRule, body: Record<string, unknown>) => {
      const result = readGlobalSettingsPatch(body, parseGlobalSettings(settings(rule)));
      return 'error' in result ? germanText(result.error) : [result.protection?.blockedCountries, result.protection?.allowedCountries];
    };
    expect(patch(DE_AT, { addBlockedCountries: ['at'] })).toEqual([[], ['DE']]);
    expect(patch(DE_AT, { removeBlockedCountries: ['CH'] })).toEqual([[], ['AT', 'CH', 'DE']]);
    expect(patch({ ...DE_AT, allowedCountries: ['DE'] }, { addBlockedCountries: ['DE'] })).toMatch(/letzte zugelassene Land/);
    expect(patch(DE_AT, { blockedCountries: ['CN'] })).toEqual([['CN'], []]);
    expect(patch(NO_CN, { allowedCountries: ['DE'] })).toEqual([[], ['DE']]);
    expect(patch(NO_CN, { addBlockedIps: ['198.51.100.7'] })).toEqual([['CN'], []]);
  });

  it('sagt, wer sich selbst aussperrt', () => {
    expect(de(countryLockout(DE_AT, { ip: '198.51.100.7', country: 'FR' }))).toMatch(/FR, und dieses Land ist nicht zugelassen/);
    expect(de(countryLockout(DE_AT, { ip: '198.51.100.7', country: null }))).toMatch(/kein Land bekannt/);
    expect(de(countryLockout(NO_CN, { ip: '198.51.100.7', country: 'CN' }))).toMatch(/gesperrten Land CN/);
    expect(countryLockout(DE_AT, { ip: '10.0.0.7', country: null })).toBeNull();
    expect(countryLockout(NO_CN, { ip: '198.51.100.7', country: null })).toBeNull();
  });
});

describe('das Ziel der Oberfläche', () => {
  it('behält seinen Pfad und seinen Healthcheck', () => {
    const surface = surfaceTarget([{ id: 'strix', scope: 'STRIX', domains: ['strix.example.org'] }], { publicUrl: 'https://strix.example.org' });
    expect(de(refuseSurfaceOptions(surface, 'strix', { ...BASE, rewrite: { from: '/', to: '/x' } }))).toMatch(/nicht umschreiben/);
    expect(de(refuseSurfaceOptions(surface, 'strix', { ...BASE, healthcheckStatus: '200' }))).toMatch(/bleiben hier/);
    expect(refuseSurfaceOptions(surface, 'strix', { ...BASE, healthcheckStatus: '200-499' })).toBeNull();
    expect(refuseSurfaceOptions(surface, 'app', { ...BASE, healthcheckStatus: '200' })).toBeNull();
  });
});

describe('TCP-Weiterleitung', () => {
  const STREAM: CreateStreamInput = {
    scope: 'TEST', id: 'tcp_5432', name: '', port: 5432, servers: RESERVE, balance: null, check: true, allowedSources: ['10.0.0.0/8'],
  };
  const read = (text: string) => parseStreams(text)[0];

  it('kennt Reserve und Länder, und beides kommt unverändert zurück', () => {
    for (const rule of [DE_AT, NO_CN]) {
      const text = addStream(FRAME, { ...STREAM, ...rule });
      const stream = read(text);
      expect(stream.editable, stream.extras.join(' | ')).toBe(true);
      expect(stream).toMatchObject(rule);
      expect(text).toContain('    server server2 10.0.0.6:80 check backup\n');
      // Zuerst die Länder, dann die Absender: keine Freigabe hebt die Länder auf.
      expect(text.indexOf('_countries')).toBeLessThan(text.indexOf('if !{ src 10.0.0.0/8 }'));
      expect(text).toMatch(/tcp-request connection reject if !?strix_(allowed|blocked)_countries\n/);
      expect(replaceStream(text, 'tcp_5432', toStreamInput(stream))).toBe(text);
      expect(replaceStream(text, 'tcp_5432', readStreamInput(mergeStreamPatch(stream, {})))).toBe(text);
      expect(removeStream(text, 'tcp_5432')).toBe(FRAME);
    }
  });

  it('verlangt für eine Reserve die Verbindungsprüfung', () => {
    expect(de(validateStreamInput(STREAM))).toBeNull();
    expect(de(validateStreamInput({ ...STREAM, check: false }))).toMatch(/springt nie ein/);
    const text = addStream(FRAME, STREAM).replaceAll(' check', '');
    expect(read(text)).toMatchObject({ editable: false });
  });
});
