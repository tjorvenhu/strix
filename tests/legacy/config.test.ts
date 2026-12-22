import { describe, expect, it } from 'vitest';
import { adoptOldEnvironment } from '@/bin/legacy-name.mjs';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { addScope, addService, applyGlobalSettings, parseGlobalSettings, parseHaproxyConfig, parseScopes, type CreateServiceInput } from '@/lib/haproxy/config';
import { renameConfig } from '@/lib/legacy/config';

/**
 * Eine Datei aus der Zeit vor der Umbenennung. Was Tyto selbst geschrieben hat, heißt
 * danach neu, was dem Benutzer gehört, bleibt Zeichen für Zeichen.
 */

const OLD = `# HAProxy, verwaltet von HAPM.
global
    log stdout format raw local0

frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/
    # Zugriffsschutz
    acl hapm_blocked_ips src 198.51.100.7
    acl hapm_blocked_countries src -f /etc/haproxy/hapm-geo/CN.lst
    http-request deny deny_status 403 if hapm_blocked_ips || hapm_blocked_countries
    # CrowdSec
    filter spoe engine crowdsec config /etc/haproxy/hapm-crowdsec/spoe.cfg
    acl hapm_crowdsec_done var(txn.crowdsec.remediation) -m found
    acl hapm_crowdsec_big req.body_size -m int gt 8192
    acl hapm_crowdsec_allow src -f /etc/haproxy/hapm-crowdsec/allow.lst
    http-request wait-for-body time 1s at-least 8k unless hapm_crowdsec_done || hapm_crowdsec_allow
    http-request send-spoe-group crowdsec crowdsec-http-body unless hapm_crowdsec_done || hapm_crowdsec_big || hapm_crowdsec_allow
    http-request send-spoe-group crowdsec crowdsec-http-no-body if hapm_crowdsec_big !hapm_crowdsec_done !hapm_crowdsec_allow
    http-request deny deny_status 403 if { var(txn.crowdsec.remediation) -m str ban captcha }

    # Globale HTTPS-Settings
    option forwardfor
# BEGIN AUTO HAPM SERVICES
    # AUTO: hapm_intern_example
    use_backend hapm_intern_example if { hdr(host) -i hapm.intern.example }
# END AUTO HAPM SERVICES

# BEGIN AUTO HAPM BACKENDS

# AUTO: hapm_intern_example
backend hapm_intern_example
    # hapm-app: nextcloud
    acl hapm_lock_auth http_auth(hapm_lock_hapm_intern_example)
    http-request return status 401 content-type text/html file /etc/haproxy/hapm-lock/lock.html if !hapm_lock_auth
    cookie HAPMSRV insert indirect nocache
    server a hapm-server.intern.example:443 ssl verify required ca-file /etc/haproxy/hapm-ca/intern.pem

# END AUTO HAPM BACKENDS

# CrowdSec: Verbindung zum Bouncer (HAPM)
backend hapm_crowdsec_spoa
    mode tcp
    timeout connect 1s
    timeout server 30s
    server bouncer 127.0.0.1:7423 check inter 5s

# Von Hand
listen eigenes
    bind :8080
`;

const NEW = `# HAProxy, verwaltet von Tyto.
global
    log stdout format raw local0

frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/
    # Zugriffsschutz
    acl tyto_blocked_ips src 198.51.100.7
    acl tyto_blocked_countries src -f /etc/haproxy/tyto-geo/CN.lst
    http-request deny deny_status 403 if tyto_blocked_ips || tyto_blocked_countries

    # Globale HTTPS-Settings
    option forwardfor
# BEGIN AUTO TYTO SERVICES
    # AUTO: hapm_intern_example
    use_backend hapm_intern_example if { hdr(host) -i hapm.intern.example }
# END AUTO TYTO SERVICES

# BEGIN AUTO TYTO BACKENDS

# AUTO: hapm_intern_example
backend hapm_intern_example
    acl tyto_lock_auth http_auth(tyto_lock_hapm_intern_example)
    http-request return status 401 content-type text/html file /etc/haproxy/tyto-lock/lock.html if !tyto_lock_auth
    cookie TYTOSRV insert indirect nocache
    server a hapm-server.intern.example:443 ssl verify required ca-file /etc/haproxy/tyto-ca/intern.pem

# END AUTO TYTO BACKENDS

# Von Hand
listen eigenes
    bind :8080
`;

describe('renameConfig', () => {
  it('benennt um, was Tyto gehört, nimmt CrowdSec heraus und lässt den Rest', () => {
    expect(renameConfig(OLD)).toBe(NEW);
  });

  it('ändert beim zweiten Mal nichts mehr', () => {
    expect(renameConfig(NEW)).toBe(NEW);
  });

  it('fasst eine heutige Datei nicht an', () => {
    const base = renderBaseConfig({ ipv6: true, errorStatuses: [404, 503] });
    expect(renameConfig(base)).toBe(base);
  });

  it('ergibt aus einer Datei mit allen Zusätzen wieder genau die heutige', () => {
    const input: CreateServiceInput = {
      scope: 'TYTO', id: 'shop', domains: ['shop.example.org'],
      servers: [
        { name: 'server1', target: '10.0.0.5:80', weight: null },
        { name: 'server2', target: '10.0.0.6:80', weight: null },
      ],
      redirect: null, routes: [], balance: 'roundrobin', sticky: true, lockedDomains: [], passwordLock: null,
      responseHeaders: [], requestHeaders: [], tunnel: false, botCheck: false, healthcheck: false, backendTls: 'off',
    };
    const today = addService(addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'TYTO'), input);
    const before = today.replace(/TYTOSRV/g, 'HAPMSRV').replace(/AUTO TYTO/g, 'AUTO HAPM').replace(/^#.*/gm, (line) => line.replace(/\bTyto\b/g, 'HAPM'));
    expect(before).not.toBe(today);
    expect(renameConfig(before)).toBe(today);
    expect(parseHaproxyConfig(renameConfig(before))[0]).toMatchObject({ id: 'shop', sticky: true, editable: true, extras: [] });
  });

  it('lässt die Gruppe, wenn es schon eine mit dem neuen Namen gibt', () => {
    const text = '# END AUTO HAPM SERVICES\n# END AUTO TYTO SERVICES\n';
    expect(renameConfig(text)).toBe(text);
  });

  it('liest danach Gruppen und Schutz wie jede heutige Datei', () => {
    expect(parseScopes(NEW).map((scope) => scope.label)).toEqual(['Tyto']);
    const base = renderBaseConfig({ ipv6: false, errorStatuses: [] });
    const protection = { ...parseGlobalSettings(base).protection!, blockedIps: ['198.51.100.7'], blockedCountries: ['CN'] };
    const today = applyGlobalSettings(base, { httpsLines: parseGlobalSettings(base).httpsLines ?? [], adminIps: [], protection });
    const before = today.replace(/tyto_blocked/g, 'hapm_blocked').replace(/tyto-geo/g, 'hapm-geo');
    expect(before).not.toBe(today);
    expect(renameConfig(before)).toBe(today);
  });
});

describe('adoptOldEnvironment', () => {
  it('übernimmt Variablen und die Namen der alten Container', () => {
    const env: Record<string, string | undefined> = { HAPM_ACME_SERVER: 'letsencrypt_test', HAPM_VERSION: '0.6.1', TYTO_VERSION: '0.7.0' };
    expect(adoptOldEnvironment(env)).toBe(true);
    expect(env).toMatchObject({
      TYTO_ACME_SERVER: 'letsencrypt_test',
      TYTO_VERSION: '0.7.0',
      TYTO_HAPROXY_CONTAINER: 'hapm-haproxy',
      TYTO_POSTGRES_CONTAINER: 'hapm-postgres',
      TYTO_DATABASE_NAME: 'hapm',
      TYTO_DATABASE_USER: 'hapm',
    });
  });

  it('ändert an einer heutigen Installation nichts', () => {
    const env = { TYTO_ACME_SERVER: 'letsencrypt' };
    expect(adoptOldEnvironment(env)).toBe(false);
    expect(env).toEqual({ TYTO_ACME_SERVER: 'letsencrypt' });
  });
});
