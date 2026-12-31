import { addScope, addService, lockCookieFor, LOCK_FIELD, LOCK_PAGE_DIR, STICKY_COOKIE, type CreateServiceInput } from '@/lib/haproxy/config';
import { addStream } from '@/lib/haproxy/streams';
import type { ArchiveFiles } from '@/lib/takeover/archive';
import { LEAF_CERT, LEAF_KEY, CA_CERT } from '../haproxy/fixtures/upload-certs';

/**
 * Ein Server mit HAProxy unter systemd und Zertifikaten von acme.sh, wie ihn ein verwandtes
 * Werkzeug („kite“) eingerichtet haben könnte.
 */

export const PASSWORD_LOCK = { salt: '0123456789abcdef0123456789abcdef', hash: 'a'.repeat(64), token: 'b'.repeat(64) };

const FRAME = `global
    log /dev/log local0
    log /dev/log local1 notice
    chroot /var/lib/haproxy
    stats socket /run/haproxy/admin.sock mode 660 level admin expose-fd listeners
    stats timeout 30s
    user haproxy
    group haproxy
    daemon

    ca-base /etc/ssl/certs
    crt-base /etc/ssl/private

defaults
    log global
    mode http
    option httplog
    timeout connect 5s
    timeout client 50s
    timeout server 50s
    errorfile 503 /etc/haproxy/errors/503.http

frontend http_in
    bind :80
    acl acme path_beg /.well-known/acme-challenge/
    http-request redirect scheme https code 301 unless acme
    use_backend acme_challenge if acme

frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/ alpn h2,http/1.1 strict-sni

    # Globale HTTPS-Settings
    http-response set-header Strict-Transport-Security "max-age=31536000"

    default_backend default_404

backend acme_challenge
    server acme 127.0.0.1:8080

backend default_404
    http-request deny deny_status 404
`;

const target = (id: string, domain: string, extra: Partial<CreateServiceInput> = {}): CreateServiceInput => ({
  scope: 'WEB',
  id,
  domains: [domain],
  servers: [{ name: 'web1', target: '10.0.0.10:80', weight: null }],
  redirect: null,
  routes: [],
  balance: null,
  sticky: false,
  lockedDomains: [],
  passwordLock: null,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
  ...extra,
});

/** Dieselbe Datei mit den Namen des anderen Werkzeugs. */
const kite = (text: string) =>
  text
    .replaceAll(`${LOCK_PAGE_DIR}/`, '/etc/haproxy/kite-lock/')
    .replaceAll(LOCK_FIELD, 'kite_lock_password')
    .replaceAll(lockCookieFor('preview'), 'kite_lock_preview')
    .replaceAll(`cookie ${STICKY_COOKIE} `, 'cookie KITESRV ');

const entries = [
  target('app', 'app.example.org'),
  target('preview', 'preview.example.org', { lockedDomains: ['preview.example.org'], passwordLock: PASSWORD_LOCK }),
  target('shop', 'shop.example.org', {
    balance: 'leastconn',
    sticky: true,
    servers: [
      { name: 'web1', target: '10.0.0.10:80', weight: null },
      { name: 'web2', target: '10.0.0.11:80', weight: null },
    ],
  }),
].reduce(addService, addScope(FRAME, 'WEB'));

export const HOST_CONFIG = kite(
  addStream(entries, {
    scope: 'WEB',
    id: 'tcp_5432',
    name: '',
    port: 5432,
    servers: [{ name: 'db1', target: '10.0.0.20:5432', weight: null }],
    balance: null,
    check: true,
    allowedSources: ['192.0.2.0/24'],
  })
);

export const renewal = (lines: Record<string, string>) =>
  Object.entries(lines).map(([name, value]) => `${name}='${value}'`).join('\n') + '\n';

const text = (content: string) => ({ content: Buffer.from(content), mode: 0o644 });

export function hostFiles(extra: Record<string, string> = {}): ArchiveFiles {
  const files: Record<string, string> = {
    'etc/haproxy/haproxy.cfg': HOST_CONFIG,
    'etc/haproxy/certs/web.pem': `${LEAF_CERT}\n${CA_CERT}\n${LEAF_KEY}\n`,
    'etc/haproxy/errors/503.http': 'HTTP/1.0 503 Service Unavailable\r\n\r\n',
    'etc/haproxy/kite-lock/lock.html': '<input name="kite_lock_password">',
    'root/.acme.sh/acme.sh': '#!/bin/sh',
    'root/.acme.sh/account.conf': "SAVED_CF_Token='from-host'\nUSER_PATH='/usr/bin'\n",
    'root/.acme.sh/app.example.org_ecc/app.example.org.conf': renewal({
      Le_Domain: 'app.example.org',
      Le_Alt: 'www.example.org',
      Le_Webroot: 'no',
      Le_Keylength: 'ec-384',
      Le_API: 'https://acme-v02.api.letsencrypt.org/directory',
      Le_CertCreateTimeStr: '2026-11-25T08:41:42Z',
      Le_NextRenewTimeStr: '2027-01-24T08:41:42Z',
      Le_ReloadCmd: `__ACME_BASE64__START_${Buffer.from('cat /root/.acme.sh/x > /etc/haproxy/certs/web.pem && systemctl reload haproxy').toString('base64')}__ACME_BASE64__END_`,
      Le_RealFullChainPath: '/etc/haproxy/certs/web.pem',
    }),
    'root/.acme.sh/app.example.org_ecc/app.example.org.cer': LEAF_CERT,
    'root/.acme.sh/app.example.org_ecc/fullchain.cer': `${LEAF_CERT}\n${CA_CERT}\n`,
    'root/.acme.sh/app.example.org_ecc/app.example.org.key': LEAF_KEY,
    ...extra,
  };
  return new Map(Object.entries(files).map(([path, content]) => [path, text(content)]));
}
