import { describe, expect, it } from 'vitest';
import { addScope, addService, applyGlobalSettings, backendCaTls, parseHaproxyConfig, parseProtection } from '@/lib/haproxy/config';
import { adoptNames } from '@/lib/takeover/names';
import { HOST_CONFIG, PASSWORD_LOCK } from './fixture';

const service = (text: string, id: string) => parseHaproxyConfig(text).find((entry) => entry.id === id)!;
const texts = (list: { reason: { text: string } }[]) => list.map((entry) => entry.reason.text).join('\n');

describe('adoptNames', () => {
  it('erkennt eine fremde Passwortsperre an der Form und behält Passwort und Cookie', () => {
    expect(service(HOST_CONFIG, 'preview').editable).toBe(false);
    const { text, changed, kept } = adoptNames(HOST_CONFIG);
    expect(kept).toEqual([]);
    expect(changed).toHaveLength(1);
    expect(service(text, 'preview')).toMatchObject({ editable: true, passwordLock: { ...PASSWORD_LOCK, cookie: 'kite_lock_preview' } });
    expect(text).not.toContain('kite-lock');
    expect(text).not.toContain('kite_lock_password');
    expect(service(text, 'shop')).toMatchObject({ editable: true, stickyCookie: 'KITESRV' });
  });

  it('lässt eine Sperre stehen, die danach nicht vollständig erkannt würde, Zeichen für Zeichen', () => {
    const odd = HOST_CONFIG.replace('gt 10 }', 'gt 500 }');
    const { text, changed, kept } = adoptNames(odd);
    expect(text).toBe(odd);
    expect(changed).toEqual([]);
    expect(texts(kept)).toContain('weicht von der Form ab');
    expect(kept[0].line).toBe(1 + odd.split('\n').findIndex((line) => line.includes('acl pass_preview')));
  });

  it('entscheidet je Eintrag', () => {
    const two = addService(HOST_CONFIG, { ...base('zweite', 'zweite.example.org'), lockedDomains: ['zweite.example.org'], passwordLock: PASSWORD_LOCK })
      .replaceAll('/etc/haproxy/strix-lock/', '/etc/haproxy/other-lock/')
      .replaceAll('strix_lock_password', 'other_lock_password')
      .replace(/(track-sc2 src table zweite if .*)/, '$1 { always_true }');
    const { text, changed, kept } = adoptNames(two);
    expect(changed).toHaveLength(1);
    expect(kept).toHaveLength(1);
    expect(text).toContain('/etc/haproxy/other-lock/lock.html');
    expect(text).toContain('/etc/haproxy/strix-lock/lock.html');
  });

  it('nimmt Zertifizierungsstellen und Zugriffsschutz mit', () => {
    const tls = addService(HOST_CONFIG, { ...base('intern', 'intern.example.org'), backendTls: backendCaTls('firma') });
    const safe = applyGlobalSettings(tls, {
      httpsLines: ['http-response set-header Strict-Transport-Security "max-age=31536000"'],
      protection: { blockedIps: ['198.51.100.7'], blockedCountries: ['AQ'], allowedCountries: [], rateLimit: null },
    });
    const foreign = safe.replaceAll('/etc/haproxy/strix-', '/etc/haproxy/kite-').replaceAll('strix_blocked', 'kite_blocked');
    const { text, dirs, kept } = adoptNames(foreign);
    expect(kept).toEqual([]);
    expect(service(text, 'intern')).toMatchObject({ editable: true, backendTls: 'ca:firma' });
    expect(parseProtection(text)).toMatchObject({ blockedIps: ['198.51.100.7'], blockedCountries: ['AQ'] });
    expect([...dirs]).toEqual([['kite-ca', 'strix-ca'], ['kite-geo', 'strix-geo'], ['kite-shield', 'strix-shield']]);

    // Von Hand geändert: dann bleibt der ganze Block, wie er ist.
    const odd = foreign.replace('http-request deny deny_status 403 if kite_blocked_ips', 'http-request deny deny_status 451 if kite_blocked_ips');
    expect(adoptNames(odd).text).toContain('kite_blocked_ips');
    expect(texts(adoptNames(odd).kept)).toContain('Zugriffsschutz');
  });

  it('rührt eine Datei von Strix und Ziele, die zufällig so heißen, nicht an', () => {
    const own = addService(addScope('frontend a\n    bind :443\n    # Globale HTTPS-Settings\n    default_backend x\n\nbackend x\n', 'WEB'), base('shop_watch', 'uhren.example.org'));
    expect(adoptNames(own)).toMatchObject({ text: own, changed: [], kept: [] });
  });
});

function base(id: string, domain: string) {
  return {
    scope: 'WEB', id, domains: [domain], servers: [{ name: 'web1', target: '10.0.0.10:443', weight: null }], redirect: null, routes: [], balance: null,
    sticky: false, lockedDomains: [] as string[], passwordLock: null as typeof PASSWORD_LOCK | null, responseHeaders: [], requestHeaders: [], tunnel: false,
    healthcheck: false, backendTls: 'off' as const,
  };
}
