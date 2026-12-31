import { describe, expect, it } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { addScope, addService, parseHaproxyConfig } from '@/lib/haproxy/config';
import { syncEdge } from '@/lib/haproxy/edge';
import { assessImport, parseImport, type ImportEntry, type ImportEnvironment } from '@/lib/haproxy/import';
import { addStream, parseStreams } from '@/lib/haproxy/streams';

const FRESH = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [503] }), 'IMPORTIERT');
const environment = (config = FRESH): ImportEnvironment => ({ config, exposure: 'public', dnsHooks: [], dnsHook: null, acmeReady: true, busyPorts: {} });

const SNI = `
frontend sni
    mode tcp
    bind :443
    tcp-request inspect-delay 5s
    tcp-request content accept if { req.ssl_hello_type 1 }
    acl mail req.ssl_sni -i mail.example.org imap.example.org
    use_backend mail_tls if mail
    use_backend vpn_tls if { req.ssl_sni -m end -i .vpn.example.org }
    default_backend local
backend mail_tls
    mode tcp
    server mail 192.0.2.10:443 send-proxy-v2 check
backend vpn_tls
    mode tcp
    server vpn 192.0.2.20:443
backend local
    mode tcp
    server https 127.0.0.1:8443 send-proxy
frontend https
    mode http
    bind 127.0.0.1:8443 ssl crt /etc/haproxy/certs/ accept-proxy
    acl app hdr(host) -i app.example.org
    use_backend app if app
backend app
    mode http
    server app 192.0.2.30:8080 send-proxy
`;

const by = (entries: ImportEntry[], key: string) => entries.find((entry) => entry.key === key)!;
const reasons = (result: ReturnType<typeof parseImport>) => result.skipped.map((entry) => entry.reason).join('\n');

describe('Import: TLS durchreichen nach dem Namen', () => {
  const result = parseImport(SNI);

  it('macht je Backend ein Ziel daraus und lässt den Umweg zum eigenen Frontend weg', () => {
    expect(result.entries.map((entry) => [entry.key, entry.kind, entry.problems])).toEqual([
      ['tls:mail.example.org,imap.example.org', 'passthrough', []],
      ['tls:*.vpn.example.org', 'passthrough', []],
      ['http:app.example.org', 'proxy', []],
    ]);
    expect(by(result.entries, 'tls:mail.example.org,imap.example.org').stream).toMatchObject({ port: 443, domains: ['mail.example.org', 'imap.example.org'], sendProxy: 'v2', check: true });
    expect(reasons(result)).toContain('Port 443 verteilt Strix selbst');
    expect(reasons(result)).not.toContain('keine Weiche');
  });

  it('ein Ziel hinter dem eigenen Frontend bringt das PROXY-Protokoll mit und nennt den inneren Port nicht', () => {
    const app = by(result.entries, 'http:app.example.org');
    expect(app.service).toMatchObject({ sendProxy: 'v1' });
    expect(app.notes.join(' ')).not.toContain('8443');
  });

  it('lässt sich anlegen: Datei schreiben und wieder lesen', () => {
    let config = FRESH;
    for (const entry of assessImport(result.entries, environment())) {
      expect(entry.state, entry.key).toBe('ready');
      config = entry.stream
        ? addStream(config, { ...entry.stream, scope: 'IMPORTIERT', id: entry.id! })
        : addService(config, { ...entry.service!, scope: 'IMPORTIERT', id: entry.id! });
    }
    const synced = syncEdge(config);
    expect(parseStreams(synced).map((stream) => [stream.id, stream.domains, stream.sendProxy, stream.extras])).toEqual([
      ['tls_mail_example_org', ['mail.example.org', 'imap.example.org'], 'v2', []],
      ['tls_wildcard_vpn_example_org', ['*.vpn.example.org'], null, []],
    ]);
    expect(parseHaproxyConfig(synced).find((service) => service.domains[0] === 'app.example.org')).toMatchObject({ sendProxy: 'v1', extras: [] });
  });

  it('eine Domain, die Strix schon hat, ist ein Konflikt, in beide Richtungen', () => {
    const passed = assessImport(result.entries, environment()).find((entry) => entry.kind === 'passthrough')!;
    const config = addStream(FRESH, { ...passed.stream!, scope: 'IMPORTIERT', id: passed.id! });
    expect(by(assessImport(result.entries, environment(config)), passed.key)).toMatchObject({ state: 'conflict' });
    const site = parseImport('frontend f\n mode http\n bind :443 ssl crt /x/\n use_backend b if { hdr(host) -i mail.example.org }\nbackend b\n mode http\n server a 192.0.2.1:80\n');
    expect(assessImport(site.entries, environment(config))[0].state).toBe('conflict');
  });

  it('eine Beschränkung davor hält auch die Ziele dahinter auf', () => {
    const guarded = parseImport(SNI.replace('    tcp-request inspect-delay', '    tcp-request connection reject if !{ src 198.51.100.0/24 }\n    tcp-request inspect-delay'));
    expect(by(guarded.entries, 'tls:*.vpn.example.org').stream?.allowedSources).toEqual(['198.51.100.0/24']);
    expect(by(guarded.entries, 'http:app.example.org').problems.join(' ')).toContain('beschränkt, wer Port 443 erreicht');
  });

  it('eine Wildcard vor dem genauen Namen ist ein Grund', () => {
    const shadowed = parseImport(SNI.replace('    acl mail', '    use_backend vpn_tls if { req.ssl_sni -m end -i .example.org }\n    acl mail'));
    expect(by(shadowed.entries, 'tls:mail.example.org,imap.example.org').problems.join(' ')).toContain('greift vorher');
  });

  it('eine Weiche mit weiterer Bedingung übernimmt Strix nicht', () => {
    const mixed = parseImport(SNI.replace('use_backend mail_tls if mail', 'use_backend mail_tls if mail { src 192.0.2.0/24 }'));
    expect(mixed.entries.find((entry) => entry.kind === 'passthrough')).toBeUndefined();
    expect(by(mixed.entries, 'tcp:443').problems.join(' ')).toContain('nur Weichen nach dem Namen');
  });
});

describe('Import: Client-Zertifikate', () => {
  const site = (bind: string, rules = '') =>
    parseImport(`frontend f\n mode http\n bind :443 ssl crt /etc/haproxy/certs/ ${bind}\n${rules} use_backend b if { hdr(host) -i app.example.org }\nbackend b\n mode http\n server a 192.0.2.1:80\n`).entries[0];
  const CA = 'ca-file /etc/haproxy/strix-ca/firma.pem';

  it('mit hinterlegter Stelle kommt die Pflicht mit', () => {
    expect(site(`${CA} verify required crl-file /etc/haproxy/strix-ca/firma.crl`)).toMatchObject({ problems: [], service: { clientCert: { ca: 'firma', required: true, header: null } } });
  });

  it('mit fremder Stelle oder Sperrliste wird die Domain nicht für jeden geöffnet', () => {
    expect(site('ca-file /etc/ssl/firma.pem verify required')).toMatchObject({ service: null, problems: [expect.stringContaining('nicht hinterlegt')] });
    expect(site(`${CA} verify required crl-file /etc/ssl/firma.crl`)).toMatchObject({ service: null });
  });

  it('freiwillig und fremd ist nur ein Hinweis, eine Abweisung danach wieder ein Grund', () => {
    const optional = site('ca-file /etc/ssl/firma.pem verify optional');
    expect(optional).toMatchObject({ problems: [] });
    expect(optional.notes.join(' ')).toContain('entfällt');
    expect(site('ca-file /etc/ssl/firma.pem verify optional', ' http-request deny if !{ ssl_c_used }\n').problems).not.toEqual([]);
  });

  it('die Abweisung ohne Zertifikat ist die Pflicht, der Name geht als Kopfzeile mit', () => {
    const rules = ' http-request deny if !{ ssl_c_used }\n http-request set-header X-Client-Name %{+Q}[ssl_c_s_dn(cn)] if { ssl_c_used }\n';
    expect(site(`${CA} verify optional`, rules)).toMatchObject({ problems: [], service: { clientCert: { ca: 'firma', required: true, header: 'X-Client-Name' } } });
  });

  it('eine crt-list kann danach fragen, ohne dass es an der Zeile steht: ein Grund für jede Domain', () => {
    const list = site('crt-list /etc/haproxy/list.txt');
    expect(list).toMatchObject({ service: null, problems: [expect.stringContaining('/etc/haproxy/list.txt')] });
    expect(site(`${CA} verify optional crt-list /etc/haproxy/list.txt`).problems).toHaveLength(1);
  });

  it('verify none fragt niemanden', () => {
    expect(site(`${CA} verify none`).service?.clientCert).toBeUndefined();
  });
});

describe('Import: PROXY-Protokoll', () => {
  it('ein Load Balancer davor wird genannt', () => {
    const text = (extra: string, rule = '') => `frontend f\n mode http\n bind :443 ssl crt /x/ ${extra}\n${rule} use_backend b if { hdr(host) -i app.example.org }\nbackend b\n mode http\n server a 192.0.2.1:80\n`;
    expect(reasons(parseImport(text('accept-proxy')))).toContain('Tragen Sie den Load Balancer');
    const rule = parseImport(text('', ' tcp-request connection expect-proxy layer4 if { src 192.0.2.9 }\n'));
    expect(reasons(rule)).toContain('Tragen Sie den Load Balancer');
    expect(rule.entries[0].problems).toEqual([]);
  });

  it('der Healthcheck schickt es von selbst mit, allein kennt Strix es dort nicht', () => {
    const server = (words: string) => parseImport(`listen db\n mode tcp\n bind :5432\n server a 192.0.2.1:5432 check ${words}\n`).entries[0];
    expect(server('check-send-proxy send-proxy-v2').stream).toMatchObject({ sendProxy: 'v2' });
    expect(server('check-send-proxy').problems.join(' ')).toContain('check-send-proxy');
  });

  it('verschiedene Fassungen in einem Backend sind ein Grund', () => {
    const mixed = parseImport('listen db\n mode tcp\n bind :5432\n server a 192.0.2.1:5432 send-proxy\n server b 192.0.2.2:5432\n');
    expect(mixed.entries[0].problems.join(' ')).toContain('PROXY-Protokoll');
  });
});
