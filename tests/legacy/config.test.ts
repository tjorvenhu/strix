import { describe, expect, it } from 'vitest';
import { adoptOldEnvironment } from '@/bin/legacy-name.mjs';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { addScope, addService, applyGlobalSettings, parseGlobalSettings, parseHaproxyConfig, parseScopes, type CreateServiceInput } from '@/lib/haproxy/config';
import { syncShield } from '@/lib/haproxy/config';
import { BAN_DEFAULT, DEFAULT_SHIELD, GUARD_DEFAULT, type ShieldSettings } from '@/lib/haproxy/shield';
import { renameConfig } from '@/lib/legacy/config';

/**
 * Eine Datei aus der Zeit vor der Umbenennung. Was Strix selbst geschrieben hat, heißt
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

const NEW = `# HAProxy, verwaltet von Strix.
global
    log stdout format raw local0

frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/
    # Zugriffsschutz
    acl strix_blocked_ips src 198.51.100.7
    acl strix_blocked_countries src -f /etc/haproxy/strix-geo/CN.lst
    http-request deny deny_status 403 if strix_blocked_ips || strix_blocked_countries

    # Globale HTTPS-Settings
    option forwardfor
# BEGIN AUTO STRIX SERVICES
    # AUTO: hapm_intern_example
    use_backend hapm_intern_example if { hdr(host) -i hapm.intern.example }
# END AUTO STRIX SERVICES

# BEGIN AUTO STRIX BACKENDS

# AUTO: hapm_intern_example
backend hapm_intern_example
    acl strix_lock_auth http_auth(strix_lock_hapm_intern_example)
    http-request return status 401 content-type text/html file /etc/haproxy/strix-lock/lock.html if !strix_lock_auth
    cookie STRIXSRV insert indirect nocache
    server a hapm-server.intern.example:443 ssl verify required ca-file /etc/haproxy/strix-ca/intern.pem

# END AUTO STRIX BACKENDS

# Von Hand
listen eigenes
    bind :8080
`;

describe('renameConfig', () => {
  it('benennt um, was Strix gehört, nimmt CrowdSec heraus und lässt den Rest', () => {
    expect(renameConfig(OLD)).toBe(NEW);
  });

  it('ändert beim zweiten Mal nichts mehr', () => {
    expect(renameConfig(NEW)).toBe(NEW);
  });

  it('nennt acme.sh nicht mehr, seit Strix selbst ausstellt', () => {
    const base = renderBaseConfig({ ipv6: true, errorStatuses: [] });
    const before = base.replace('# Prüfung für Zertifikate an Strix weiterleiten', '# ACME-Challenge an acme.sh weiterleiten');
    expect(before).not.toBe(base);
    expect(renameConfig(before)).toBe(base);
  });

  it('fasst eine heutige Datei nicht an', () => {
    const base = renderBaseConfig({ ipv6: true, errorStatuses: [404, 503] });
    expect(renameConfig(base)).toBe(base);
  });

  it('ergibt aus einer Datei mit allen Zusätzen wieder genau die heutige', () => {
    const input: CreateServiceInput = {
      scope: 'STRIX', id: 'shop', domains: ['shop.example.org'],
      servers: [
        { name: 'server1', target: '10.0.0.5:80', weight: null },
        { name: 'server2', target: '10.0.0.6:80', weight: null },
      ],
      redirect: null, routes: [], balance: 'roundrobin', sticky: true, lockedDomains: [], passwordLock: null,
      responseHeaders: [], requestHeaders: [], tunnel: false, botCheck: false, healthcheck: false, backendTls: 'off',
    };
    const today = addService(addScope(renderBaseConfig({ ipv6: false, errorStatuses: [] }), 'STRIX'), input);
    const before = today.replace(/STRIXSRV/g, 'HAPMSRV').replace(/AUTO STRIX/g, 'AUTO HAPM').replace(/^#.*/gm, (line) => line.replace(/\bStrix\b/g, 'HAPM'));
    expect(before).not.toBe(today);
    expect(renameConfig(before)).toBe(today);
    expect(parseHaproxyConfig(renameConfig(before))[0]).toMatchObject({ id: 'shop', sticky: true, editable: true, extras: [] });
  });

  it('stellt auch die Schutzregeln aus 0.7 um, und danach gelten sie als unverändert', () => {
    const settings: ShieldSettings = {
      ...DEFAULT_SHIELD, probes: 'block', lists: ['spamhaus'],
      ban: BAN_DEFAULT, guard: GUARD_DEFAULT, bot: 'always',
    };
    const today = syncShield(renderBaseConfig({ ipv6: false, errorStatuses: [] }), { settings, newKey: 'a2V5', freeHost: 'strix.example.org' });
    const before = today.replaceAll('strix', 'tyto').replaceAll('Strix', 'Tyto').replaceAll('tyto.example.org', 'strix.example.org');
    expect(before).toContain('tyto_bans');
    expect(before).toContain('txn.tyto_bot_ok');
    expect(renameConfig(before)).toBe(today);
  });

  it('benennt das Ziel der Oberfläche mit um, unter beiden früheren Namen und auch gemischt', () => {
    const target = (id: string, group: string) => `    # BEGIN AUTO ${group} SERVICES

    # AUTO: ${id}
    acl host_${id} hdr(host),lower -i ${'proxy.example.org'}
    http-request deny deny_status 403 if host_${id} !admin_ips
    use_backend ${id} if host_${id}
    # END AUTO ${group} SERVICES

# BEGIN AUTO ${group} BACKENDS

# AUTO: ${id}
backend ${id}
    server server1 127.0.0.1:7080 check
# END AUTO ${group} BACKENDS
`;
    for (const [id, group] of [['hapm', 'HAPM'], ['hapm', 'TYTO'], ['tyto', 'TYTO']]) {
      expect(renameConfig(target(id, group)), `${id} in ${group}`).toBe(target('strix', 'STRIX'));
    }
  });

  it('lässt ein Ziel der Oberfläche, wenn der neue Name vergeben ist', () => {
    const text = '# AUTO: tyto\nbackend tyto\n# AUTO: strix\nbackend strix\n';
    expect(renameConfig(text)).toBe(text);
  });

  it('lässt die Gruppe, wenn es schon eine mit dem neuen Namen gibt', () => {
    const text = '# END AUTO HAPM SERVICES\n# END AUTO STRIX SERVICES\n';
    expect(renameConfig(text)).toBe(text);
  });

  it('liest danach Gruppen und Schutz wie jede heutige Datei', () => {
    expect(parseScopes(NEW).map((scope) => scope.label)).toEqual(['Strix']);
    const base = renderBaseConfig({ ipv6: false, errorStatuses: [] });
    const protection = { ...parseGlobalSettings(base).protection!, blockedIps: ['198.51.100.7'], blockedCountries: ['CN'] };
    const today = applyGlobalSettings(base, { httpsLines: parseGlobalSettings(base).httpsLines ?? [], adminIps: [], protection });
    const before = today.replace(/strix_blocked/g, 'hapm_blocked').replace(/strix-geo/g, 'hapm-geo');
    expect(before).not.toBe(today);
    expect(renameConfig(before)).toBe(today);
  });
});

describe('adoptOldEnvironment', () => {
  it('übernimmt Variablen und die Namen der alten Container', () => {
    const env: Record<string, string | undefined> = { HAPM_ACME_SERVER: 'letsencrypt_test', HAPM_VERSION: '0.6.1', STRIX_VERSION: '0.7.0' };
    expect(adoptOldEnvironment(env)).toBe(true);
    expect(env).toMatchObject({
      STRIX_ACME_SERVER: 'letsencrypt_test',
      STRIX_VERSION: '0.7.0',
      STRIX_HAPROXY_CONTAINER: 'hapm-haproxy',
      STRIX_POSTGRES_CONTAINER: 'hapm-postgres',
      STRIX_DATABASE_NAME: 'hapm',
      STRIX_DATABASE_USER: 'hapm',
    });
  });

  it('nimmt die Namen der Compose-Datei und nicht die, die das Abbild aus 0.7 mitbrachte', () => {
    const env: Record<string, string | undefined> = { HAPM_ACME_SERVER: 'letsencrypt', TYTO_VERSION: '0.7.1', TYTO_DATA_DIR: '/data' };
    expect(adoptOldEnvironment(env)).toBe(true);
    expect(env).toMatchObject({ STRIX_HAPROXY_CONTAINER: 'hapm-haproxy', STRIX_DATABASE_NAME: 'hapm' });
    expect(env.STRIX_VERSION).toBeUndefined();
  });

  it('erkennt eine Installation aus 0.7', () => {
    const env: Record<string, string | undefined> = { TYTO_ACME_SERVER: 'letsencrypt_test' };
    expect(adoptOldEnvironment(env)).toBe(true);
    expect(env).toMatchObject({ STRIX_ACME_SERVER: 'letsencrypt_test', STRIX_POSTGRES_CONTAINER: 'tyto-postgres' });
  });

  it('ändert an einer heutigen Installation nichts', () => {
    const env = { STRIX_ACME_SERVER: 'letsencrypt' };
    expect(adoptOldEnvironment(env)).toBe(false);
    expect(env).toEqual({ STRIX_ACME_SERVER: 'letsencrypt' });
  });
});
