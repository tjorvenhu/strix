import { describe, it, expect } from 'vitest';
import { maskHeader, maskSecrets } from '@/lib/haproxy/config-secrets';
import { passAclLine, passwordLockRules } from '@/lib/haproxy/config';
import { DEFAULT_SHIELD, shieldLines } from '@/lib/haproxy/shield';
import { renderBaseConfig } from '@/lib/haproxy/base-config';

/** Was im Unterschied einer Fassung nie stehen darf, egal ob Oberfläche, API oder MCP. */
describe('maskSecrets', () => {
  it('blendet Salz, Hash und Cookie-Wert der Passwortsperre aus', () => {
    const lock = { salt: 'ab'.repeat(16), hash: 'cd'.repeat(32), token: 'ef'.repeat(32) };
    const lines = [passAclLine('app', lock), ...passwordLockRules('app', 'host_app', lock)].map(maskSecrets);
    for (const line of lines) {
      for (const secret of Object.values(lock)) expect(line).not.toContain(secret);
    }
    // Woran man die Regel erkennt, bleibt stehen.
    expect(lines[0]).toBe('acl pass_app req.cook(strix_lock_app) -m str ***');
    expect(lines.join('\n')).toContain('file /etc/haproxy/strix-lock/lock.html');
  });

  it('blendet den Schlüssel der Bot-Prüfung aus und lässt die Regeln sonst stehen', () => {
    // Base64 mit allen Sonderzeichen: mit dem Schlüssel ließe sich jede Aufgabe vorab lösen.
    const botKey = 'q+/Zx8Kd3vT1nB5hYw7RsLm2PcE9uGfA4jXoQ6iMtk0=';
    const state = { ...DEFAULT_SHIELD, probes: 'block' as const, ban: { hits: 5, duration: '1h' as const }, bot: 'always' as const, botKey, freeHost: 'strix.example.org' };
    const lines = shieldLines(state, true);
    const keyed = lines.filter((line) => line.includes(botKey));
    expect(keyed.length).toBeGreaterThan(0);
    for (const line of lines) expect(maskSecrets(line)).toBe(line.replaceAll(botKey, '***'));
  });

  const CASES: [string, string][] = [
    ['    user max password $5$abc$XYZ/def.', '    user max password ***'],
    ['    user max insecure-password geheim groups admin', '    user max insecure-password *** groups admin'],
    ['    user max insecure-password "ge heim"', '    user max insecure-password ***'],
    ['    # stats auth admin:geheim', '    # stats auth admin:***'],
    ['    setenv DB_PASS geheim', '    setenv DB_PASS ***'],
    ['    http-request set-header X-Api-Key "ge heim" if host_app', '    http-request set-header X-Api-Key *** if host_app'],
    ['    http-request set-header Authorization Basic\\ Z2VoZWlt', '    http-request set-header Authorization ***'],
    ['    http-request deny unless { req.hdr(X-Api-Key) -m str geheim }', '    http-request deny unless { req.hdr(X-Api-Key) -m str *** }'],
    ['    acl ok url_param(token) geheim', '    acl ok url_param(token) ***'],
    ['    acl ok req.hdr(authorization) -m str "Bearer geheim"', '    acl ok req.hdr(authorization) -m str ***'],
    ['    http-check send hdr Authorization "Basic geheim"', '    http-check send hdr Authorization ***'],
    ['    option httpchk GET / HTTP/1.1\\r\\nAuthorization:\\ Basic\\ geheim', '    option httpchk GET / HTTP/1.1\\r\\nAuthorization:\\ Basic\\ ***'],
    ['    tcp-check send AUTH\\ geheim\\r\\n', '    tcp-check send AUTH\\ ***'],
    ['    http-request set-var(txn.s) path,hmac(sha256,geheim),hex', '    http-request set-var(txn.s) path,hmac(sha256,***),hex'],
    ['    redirect location https://max:geheim@app.example/', '    redirect location https://max:***@app.example/'],
    ['    redirect location https://app.example/?token=geheim&a=1', '    redirect location https://app.example/?token=***&a=1'],
    ['    dynamic-cookie-key geheim', '    dynamic-cookie-key ***'],
  ];
  it.each(CASES)('%s', (line, masked) => {
    expect(maskSecrets(line)).toBe(masked);
    expect(maskSecrets(line)).not.toContain('geheim');
  });

  it('lässt eine gewöhnliche Konfiguration, wie sie ist', () => {
    const text = renderBaseConfig({ ipv6: true, errorStatuses: [404, 503] });
    for (const line of text.split('\n')) expect(maskSecrets(line)).toBe(line);
    for (const line of [
      '    server server1 10.0.0.5:8443 check ssl verify required ca-file /etc/haproxy/strix-ca/intern-root.pem',
      '    acl host_app hdr(host) -i app.example.org',
      '    http-response set-header Strict-Transport-Security "max-age=31536000; includeSubDomains"',
      '    use_backend app if host_app',
    ]) {
      expect(maskSecrets(line)).toBe(line);
    }
  });
});

describe('ein Ziel für „Nur lesen“', () => {
  it('zeigt Header, aber keinen Zugang darin', () => {
    expect(maskHeader({ name: 'X-Api-Key', value: 'geheim' }).value).toBe('***');
    expect(maskHeader({ name: 'Authorization', value: 'Basic eDp5' }).value).toBe('***');
    expect(maskHeader({ name: 'X-Weiter', value: 'Bearer abc.def' }).value).not.toContain('abc');
    const plain = { name: 'X-Frame-Options', value: 'DENY' };
    expect(maskHeader(plain)).toBe(plain);
  });
});
