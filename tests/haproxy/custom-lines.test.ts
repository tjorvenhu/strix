import { describe, expect, it } from 'vitest';
import {
  customFrontendBlock,
  customProblems,
  customTarget,
  customWarnings,
  readCustomInput,
  readFrontendLines,
  toLines,
  type CustomArea,
  type CustomTarget,
} from '@/lib/haproxy/custom-lines';
import { HTTPS_MARKER } from '@/lib/haproxy/blocks';
import { SHIELD_MARKER } from '@/lib/haproxy/shield';
import { ACCESS_MARKER } from '@/lib/haproxy/user-lock';
import { germanText } from '@/lib/i18n/translate';
import { addService, parseHaproxyConfig, readServiceInput, removeService, replaceService, PROTECTION_MARKER, toCreateInput, validateCreateInput, type CreateServiceInput } from '@/lib/haproxy/config';
import { sortComplaints } from '@/lib/haproxy/custom-check';
import { mergeServicePatch } from '@/lib/haproxy/patch';

const problems = (area: CustomArea, line: string) => customProblems({ backend: [], frontend: [], [area]: [line] });
const warnings = (lines: string[], target: CustomTarget = { locked: true, deniedPaths: ['/admin'], clientCert: false, identity: [] }) => customWarnings({ backend: lines, frontend: [] }, target).map(germanText);

describe('Eigene Zeilen', () => {
  it.each([
    'timeout server 5m',
    'http-response set-header X-Frame-Options DENY',
    'option httpchk',
    'http-request set-header X-A "if a || b" if { path_beg /a }',
    '# Für die Kasse, siehe Ticket 4711',
    'compression algo gzip',
  ])('lässt zu: %s', (line) => {
    expect(problems('backend', line)).toEqual([]);
  });

  it.each([
    'backend anderes', 'frontend x', 'global', 'listen x', 'userlist x', 'resolvers x', 'cache x', 'crt-store x', 'fcgi-app x', 'defaults',
    '.if defined(X)', '.endif', 'http-request lua.foo', 'http-request use-service lua.x', 'lua-load /x.lua',
    '# BEGIN AUTO X SERVICES', '# AUTO: x', '# END EIGENE ZEILEN x', '# ======', HTTPS_MARKER, PROTECTION_MARKER, SHIELD_MARKER, ACCESS_MARKER, '#schutzregeln', '# Admin-IPs', '# Durchgereichte Domains', '# PROXY-Protokoll vom Load Balancer davor',
    'http-request set-var(txn.strix_tls) bool(true)', 'tcp-request connection expect-proxy layer4', 'http-send-name-header X-SSL-Client-CN', 'http-request deny if sni_tls_mail',
    'http-request set-var(txn.strix_user_ok) bool(true)', 'use_backend strix_login', 'http-request deny if host_wiki',
    'server x 10.0.0.1:80', 'mode tcp', 'bind :81', `http-request deny ${'x'.repeat(1000)}`, 'http-request allow # if { path /a }', 'http-request set-header X "a', "http-request set-header X 'a", 'http-request set-header X a\\',
    '"backend" x', 'b\\ackend x', '\\x62ackend x', 'http-request lu\\a.foo', 'http-request set-var(txn.str\\ix_user_ok) bool(true)', 'http-request set-header "${X-Host}" a', 'http-request deny\u0000',
  ])('lehnt ab: %s', (line) => {
    expect(problems('backend', line)).toHaveLength(1);
  });

  it.each(['timeout server 5m', 'http-response deny', 'acl x path /a', 'http-request', 'http-request set-header Host a', 'http-request replace-header "host" a b', 'http-request set-uri /x', 'http-request deny unless { path /a }', 'http-request set-header \\x48ost a', 'http-request deny "unless" { path /a }', 'http-request deny if', 'http-request del-header hos -m beg', 'http-request set-headers-bin var(txn.x)'])(
    'im Frontend zusätzlich nicht: %s',
    (line) => {
      expect(problems('frontend', line)).toHaveLength(1);
    }
  );

  it('nennt die Zeile', () => {
    expect(customProblems({ backend: ['timeout server 5m', '', 'backend x'], frontend: ['acl a path /'] }).map(({ area, line }) => [area, line])).toEqual([['backend', 2], ['frontend', 0]]);
    expect(customProblems({ backend: Array(51).fill('timeout server 5m'), frontend: [] })).toMatchObject([{ area: 'backend', line: 50 }]);
  });

  it.each([
    ['http-request deny', 'http-request deny if host_x'],
    ['http-request deny if { path /a }', 'http-request deny if host_x { path /a }'],
    ['http-request deny if { path /a } || { path /b } !{ src 10.0.0.0/8 }', 'http-request deny if host_x { path /a } || host_x { path /b } !{ src 10.0.0.0/8 }'],
    ['http-request set-header X-A "wenn if a" if METH_POST', 'http-request set-header X-A "wenn if a" if host_x METH_POST'],
    ['http-request return status 200 string "a || b" if { hdr(x) -m str or }', 'http-request return status 200 string "a || b" if host_x { hdr(x) -m str or }'],
    ['# Kommentar', '# Kommentar'],
    // HAProxy liest `"||"` wie `||`: stünde dahinter keine Bedingung auf das Ziel, gälte die Regel überall.
    ['http-request allow if { path /a } "||" TRUE', 'http-request allow if host_x { path /a } || host_x TRUE'],
    ['http-request allow if { path /a } \\or TRUE', 'http-request allow if host_x { path /a } || host_x TRUE'],
  ])('gilt nur für die Domains des Ziels: %s', (line, written) => {
    const [, middle] = customFrontendBlock('x', 'host_x', { backend: [], frontend: [line] });
    expect(middle.trim()).toBe(written);
    expect(readFrontendLines([written], 'host_x')).toEqual([line.replace(/"\|\|"|\\or/, '||')]);
  });

  // So trennt HAProxy die Alternativen (`parse_acl_cond`). Eine übersehene gälte für jedes Ziel.
  it.each([
    ['{ path /a } OR { path /b }', 'host_x { path /a } || host_x { path /b }'],
    ['{ path /a } !|| { path /b }', 'host_x { path /a } || host_x { path /b }'],
    ['{ path { } || { path /b }', 'host_x { path { } || host_x { path /b }'],
    ['!{ path || } "Or" x', 'host_x !{ path || } || host_x x'],
    ['! { path /a } || b', 'host_x ! { path /a } || host_x b'],
  ])('setzt das Ziel vor jede Alternative: %s', (given, written) => {
    const block = customFrontendBlock('x', 'host_x', { backend: [], frontend: [`http-request allow if ${given}`] });
    expect(block[1].trim()).toBe(`http-request allow if ${written}`);
    expect(readFrontendLines(['http-request allow if host_x { path /a } OR { path /b }'], 'host_x')).toBeNull();
  });

  it('liest nicht als eigene Zeile, was für mehr als dieses Ziel gilt', () => {
    for (const line of ['http-request deny', 'http-request deny if { path /a }', 'http-request deny if host_x { path /a } || { path /b }', 'http-request deny if host_y']) {
      expect(readFrontendLines([line], 'host_x')).toBeNull();
    }
  });

  it('nimmt Text und Listen an, und sagt, wenn nichts genannt ist', () => {
    expect(toLines('\n  timeout server 5m  \r\n\n\n  http-reuse always\n')).toEqual(['timeout server 5m', '', 'http-reuse always']);
    expect(toLines('  \n ')).toEqual([]);
    expect(toLines(['a\nbackend x'])).toEqual(['a', 'backend x']);
    expect(readCustomInput({})).toBeUndefined();
    expect(readCustomInput({ custom: null })).toEqual({ backend: [], frontend: [] });
    expect(readCustomInput({ customBackend: 'timeout server 5m' })).toEqual({ backend: ['timeout server 5m'], frontend: [] });
  });

  it('warnt, wo sich eine Sperre oder die Herkunft umgehen lässt', () => {
    expect(warnings(['timeout server 5m', '# http-request set-path /x'])).toEqual([]);
    expect(warnings(['http-request set-path /admin'])).toHaveLength(1);
    expect(warnings(['http-request set-path /admin'], customTarget({ lockedDomains: [] }))).toEqual([]);
    expect(warnings(['http-request set-header X-Forwarded-For 1.2.3.4'])).toHaveLength(1);
    expect(warnings(['http-request set-header Remote-User admin'])).toHaveLength(1);
    expect(warnings(['http-request return status 200 file /etc/haproxy/haproxy.cfg'])).toHaveLength(1);
  });

  it('sagt es, wenn eine Zeile an der Identität oder am Client-Zertifikat vorbeigeht', () => {
    const target = customTarget({ lockedDomains: [], clientCert: { ca: 'firma', required: true, header: 'X-Wer' } });
    expect(warnings(['http-request set-header "x_wer" a'], target)[0]).toContain('als wer jemand');
    expect(warnings(['http-request set-header X-Anderer a'], target)).toEqual([]);
    const answer = (custom: CustomTarget) => customWarnings({ backend: [], frontend: ['http-request return status 200'] }, custom).map(germanText);
    expect(answer(target)[0]).toContain('Client-Zertifikat prüft HAProxy erst danach');
    expect(answer({ ...target, clientCert: false })).toEqual([]);
  });
});

describe('In haproxy.cfg', () => {
  const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

# END AUTO KUNDEN SERVICES

# ============================================================

# END AUTO KUNDEN BACKENDS
`;
  const CUSTOM = { backend: ['timeout server 5m', '', '# für die Kasse', 'http-response set-header X-A "b # c"'], frontend: ['http-request deny if { path_beg /alt } || { path_beg /neu }', 'http-request set-path /x if { path /y }'] };
  const SERVICE: CreateServiceInput = {
    scope: 'KUNDEN', id: 'wiki', domains: ['wiki.example.org'], servers: [{ name: 'server1', target: '10.10.0.4:3000', weight: null }], redirect: null,
    routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: 'server1', target: '10.10.0.4:6001' }], check: true, backendTls: 'off' }],
    balance: null, sticky: false, lockedDomains: ['wiki.example.org'], passwordLock: null, allowedIps: ['192.0.2.0/24'], responseHeaders: [], requestHeaders: [],
    tunnel: false, healthcheck: true, backendTls: 'off', custom: CUSTOM,
  };
  const text = addService(CONFIG, SERVICE);
  const find = (config: string) => parseHaproxyConfig(config).find((service) => service.id === 'wiki')!;

  it('liest zurück, was geschrieben wurde, und geht spurlos weg', () => {
    expect(find(text)).toMatchObject({ custom: CUSTOM, extras: [], editable: true });
    expect(replaceService(text, 'wiki', toCreateInput(find(text)))).toBe(text);
    expect(removeService(text, 'wiki')).toBe(CONFIG);
  });

  it('steht hinter der Sperre und vor den Weichen', () => {
    const lines = text.split('\n');
    const at = (part: string) => lines.findIndex((line) => line.includes(part));
    expect(at('deny_status 403')).toBeLessThan(at('# BEGIN EIGENE ZEILEN wiki'));
    expect(at('# END EIGENE ZEILEN wiki')).toBeLessThan(at('use_backend wiki_ws'));
  });

  it('bleibt, wenn ein Aufrufer sie nicht kennt, und geht auf ausdrücklichen Wunsch', () => {
    const { custom: _custom, ...unaware } = toCreateInput(find(text));
    expect(find(replaceService(text, 'wiki', unaware)).custom).toEqual(CUSTOM);
    expect(find(replaceService(text, 'wiki', { ...unaware, custom: null })).custom).toBeNull();
    const patched = (body: Record<string, unknown>) => readServiceInput(mergeServicePatch(find(text), body)).custom;
    expect(patched({ tunnel: true })).toBeUndefined();
    expect(patched({ customBackend: null })).toEqual({ backend: [], frontend: CUSTOM.frontend });
    expect(patched({ customBackend: [], customFrontend: [] })).toBeNull();
  });

  it('ist nur lesbar, wenn jemand eine Regel im Frontend auf alle Domains ausgedehnt hat', () => {
    expect(find(text.replace('deny if host_wiki { path_beg /alt } || host_wiki', 'deny if host_wiki { path_beg /alt } ||'))).toMatchObject({ editable: false });
  });

  it('nimmt eine Anfangsmarke ohne Ende als Kommentar, statt den Rest der Datei zu verschlucken', () => {
    expect(find(text.replace('    # END EIGENE ZEILEN wiki\n    use_backend', '    use_backend')).servers).toHaveLength(1);
  });

  it('gibt es nicht an einer Weiterleitung', () => {
    expect(validateCreateInput({ ...SERVICE, servers: [], routes: [], healthcheck: false, redirect: { to: 'https://example.org', keepPath: true, permanent: true } })).not.toBeNull();
  });

  it('findet zu einer Beanstandung von HAProxy die Zeile im Formular', () => {
    const lines = text.split('\n');
    const at = (part: string) => lines.findIndex((line) => line.includes(part)) + 1;
    const complaint = (line: number, message: string) => `[ALERT]    (8) : config : parsing [/etc/haproxy/haproxy.cfg.strix-new:${line}] : ${message}`;
    const output = [complaint(at('X-A'), "'http-response' expects …"), complaint(at('set-path /x'), 'missing …'), complaint(3, 'etwas anderes'), '[ALERT]    (8) : config : Fatal errors found in configuration.'].join('\n');
    expect(sortComplaints(output, text, 'wiki')).toEqual({
      problems: [{ area: 'backend', line: 3, text: "'http-response' expects …" }, { area: 'frontend', line: 1, text: 'missing …' }],
      other: 'etwas anderes',
    });
    const [{ text: short }] = sortComplaints(complaint(at('X-A'), "'http-response' expects 'a', 'b', but got 'set-headerr'. Did you mean 'set-header' maybe ?"), text, 'wiki').problems;
    expect(short).toMatchObject({ params: { word: 'set-headerr', guess: 'set-header' } });
  });
});

describe('Eigene Zeilen vor einem Ziel mit Wildcard', () => {
  const FRAME = `frontend https_in\n    bind :443\n\n    ${HTTPS_MARKER}\n\n# END AUTO WEB SERVICES\n\n# END AUTO WEB BACKENDS\n`;
  const target = (id: string, domains: string[], extra: object = {}) => readServiceInput({ scope: 'WEB', id, domains, servers: [{ target: '10.0.0.5:80' }], ...extra });
  const find = (config: string, id: string) => parseHaproxyConfig(config).find((service) => service.id === id)!;
  const wild = target('wild', ['*.example.org'], { customFrontend: ['http-request deny if { path /a } || { path /b }', 'http-request return status 410'] });
  const alone = addService(FRAME, wild);
  const both = addService(alone, target('app', ['app.example.org']));
  /** Ohne Leerzeilen und ohne den Teil der Backends: dort wandert ein geändertes Ziel ans Ende. */
  const front = (config: string) => config.slice(0, config.indexOf('# END AUTO WEB SERVICES')).replace(/\n+/g, '\n');

  it('nimmt die Domains anderer Ziele aus, ohne dass es das Formular zeigt', () => {
    expect(alone).not.toContain('strix_others_');
    expect(both).toContain('    acl strix_others_wild hdr(host),lower -i app.example.org\n    # BEGIN EIGENE ZEILEN wild\n');
    expect(both).toContain('deny if host_wild !strix_others_wild { path /a } || host_wild !strix_others_wild { path /b }');
    expect(both).toContain('return status 410 if host_wild !strix_others_wild\n');
    expect(find(both, 'wild')).toMatchObject({ editable: true, extras: [], custom: wild.custom });
    expect(front(replaceService(both, 'wild', toCreateInput(find(both, 'wild'))))).toBe(front(both));
    expect(front(replaceService(both, 'app', toCreateInput(find(both, 'app'))))).toBe(front(both));
  });

  it('zieht mit, wenn ein Ziel kommt, geht, umzieht oder die Wildcard erst danach entsteht', () => {
    expect(removeService(both, 'app')).toBe(alone);
    expect(removeService(both, 'wild')).not.toContain('strix_others_');
    expect(front(addService(addService(FRAME, target('app', ['app.example.org'])), wild))).toBe(front(both));
    const moved = replaceService(both, 'app', target('app', ['neu.example.org', 'andere.example']));
    expect(moved).toContain('acl strix_others_wild hdr(host),lower -i neu.example.org\n');
    expect(addService(both, target('eng', ['*.lab.example.org']))).toContain('acl strix_others_wild hdr(host),lower -m end -i .lab.example.org\n');
  });

  it('liest eine Datei von vorher und berichtigt sie mit der nächsten Änderung', () => {
    const before = both.replace(/ {4}acl strix_others_wild .*\n/, '').replaceAll(' !strix_others_wild', '');
    expect(find(before, 'wild')).toMatchObject({ editable: true, custom: wild.custom });
    expect(front(replaceService(before, 'app', toCreateInput(find(before, 'app'))))).toBe(front(both));
  });

  it('behält doppelte Leerzeichen und Tabulatoren, das Ziel bleibt bearbeitbar', () => {
    for (const line of ['http-request  set-header X-A 1', 'http-request\tset-header X-A   "a  b"']) {
      const config = addService(FRAME, target('x', ['x.example'], { customFrontend: [line] }));
      expect(find(config, 'x'), line).toMatchObject({ editable: true, custom: { frontend: [line] } });
      expect(replaceService(config, 'x', toCreateInput(find(config, 'x')))).toBe(config);
    }
  });
});
