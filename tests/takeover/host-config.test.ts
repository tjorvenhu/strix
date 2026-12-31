import { describe, expect, it } from 'vitest';
import { adaptHostConfig, type HostContext } from '@/lib/takeover/host-config';
import { HOST_CONFIG } from './fixture';

const EVERYTHING: HostContext = { has: (path) => (path === '/etc/haproxy/certs' ? 'dir' : 'file'), certificate: () => null };
const NOTHING: HostContext = { has: () => null, certificate: () => null };
const adapt = (text: string, context = EVERYTHING) => adaptHostConfig(text, context);
const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const reasons = (list: { reason: { text: string } }[]) => list.map((entry) => entry.reason.text).join('\n');

describe('adaptHostConfig', () => {
  it('passt an, was im Container anders ist, und nennt jede Zeile', () => {
    const { text, changed, notes, missing, httpChallenge } = adapt(HOST_CONFIG);
    const now = lines(text);
    expect(now).not.toContain('daemon');
    expect(now.filter((line) => line.startsWith('log '))).toEqual(['log stdout format raw local0 info', 'log global']);
    expect(now).toContain('stats socket /run/haproxy/admin.sock mode 660 level admin');
    expect(now).toContain('server acme 127.0.0.1:8888');
    expect(httpChallenge).toBe('ready');
    expect(notes).toEqual([]);
    expect(missing).toEqual([]);
    const source = HOST_CONFIG.split('\n');
    for (const entry of changed) if (entry.line !== null) expect(source[entry.line - 1].trim()).toBe(entry.text);
    expect(changed.map((entry) => entry.text)).toEqual([
      // „option forwardfor“, siehe unten.
      null,
      'log /dev/log local0',
      'log /dev/log local1 notice',
      'stats socket /run/haproxy/admin.sock mode 660 level admin expose-fd listeners',
      'daemon',
      'server acme 127.0.0.1:8080',
    ]);
  });

  it('lässt eine Datei, die schon passt, Zeichen für Zeichen stehen', () => {
    const { text } = adapt(HOST_CONFIG);
    expect(adapt(text)).toMatchObject({ text, changed: [], notes: [] });
  });

  it('ergänzt Log und Socket, wenn beides fehlt, und behält ein Ziel im Netz', () => {
    const { text } = adapt('global\n    log 192.0.2.5:514 local0\n\ndefaults\n    mode http\n');
    expect(lines(text).slice(0, 4)).toEqual([
      'global', 'log stdout format raw local0 info', 'stats socket /run/haproxy/admin.sock mode 660 level admin', 'log 192.0.2.5:514 local0',
    ]);
  });

  describe('die Adresse des Besuchers', () => {
    const front = (rules: string, defaults = 'mode http') =>
      `defaults\n    ${defaults}\nfrontend web\n    bind :80\n    bind :443 ssl crt /etc/haproxy/certs/\n${rules}    default_backend b\n`;
    const added = (text: string) => lines(adapt(text).text).filter((line) => line === 'option forwardfor').length;

    it('ergänzt sie, wo ein Besucher sie sonst selbst bestimmte, und nennt es', () => {
      const { text, changed } = adapt(front(''));
      expect(lines(text).slice(3, 6)).toEqual(['bind :80', 'bind :443 ssl crt /etc/haproxy/certs/', 'option forwardfor']);
      expect(reasons(changed)).toContain('option forwardfor');
      expect(changed[0].reason.params).toEqual({ section: 'frontend web' });
    });

    it('lässt stehen, was sie schon setzt oder kein HTTP über TLS ist', () => {
      expect(added(front('    http-request set-header X-Forwarded-For %[src]\n'))).toBe(0);
      expect(added(front('    option forwardfor except 127.0.0.0/8\n'))).toBe(0);
      expect(added(front('', 'mode http\n    option forwardfor'))).toBe(1);
      expect(added(front('    mode tcp\n'))).toBe(0);
      expect(added(front('', 'mode tcp'))).toBe(0);
      expect(added('defaults a\n    mode http\n    option forwardfor\ndefaults b\n    mode http\nfrontend x from a\n    bind :443 ssl crt /etc/haproxy/certs/\n')).toBe(1);
      expect(added('defaults\n    mode http\nfrontend x\n    bind :80\n')).toBe(0);
    });

    it('nennt „if-none“, das dem Besucher glaubt, und ändert es nicht', () => {
      const { text, notes } = adapt(front('    option forwardfor if-none\n'));
      expect(text).toContain('option forwardfor if-none');
      expect(notes).toMatchObject([{ line: 6, text: 'option forwardfor if-none' }]);
    });
  });

  it('stellt Benutzer, Ordner und Zeilen des Dienstes um', () => {
    const { text } = adapt('global\n    user www-data\n    gid 33\n    chroot /srv/haproxy\n    pidfile /run/haproxy.pid\n    master-worker no-exit-on-failure\n');
    expect(lines(text)).toEqual(expect.arrayContaining(['user haproxy', 'group haproxy', 'chroot /var/lib/haproxy']));
    expect(text).not.toMatch(/pidfile|master-worker|srv/);
  });

  it('holt Dateien von außerhalb unter /etc/haproxy und nennt, was im Archiv fehlt', () => {
    const config = [
      'global', '    lua-load /usr/local/share/haproxy/auth.lua', 'frontend a', '    bind :443 ssl crt /etc/ssl/haproxy/',
      '    acl vip src -f /srv/listen/vip.lst', '    http-request set-header X-Land %[src,map_ip(/srv/listen/land.map,-)]',
      '    acl a path_beg /srv', '    errorfile 503 /etc/haproxy/errors/503.http',
    ].join('\n');
    const has = (path: string) => (path === '/etc/ssl/haproxy' ? 'dir' : /lua$|vip\.lst$/.test(path) ? 'file' : null);
    const { text, moved, missing, certDirs } = adapt(config, { has, certificate: () => null });
    expect(text).toContain('lua-load /etc/haproxy/host-files/usr/local/share/haproxy/auth.lua');
    expect(text).toContain('src -f /etc/haproxy/host-files/srv/listen/vip.lst');
    expect(text).toContain('crt /etc/haproxy/certs/');
    expect(text).toContain('acl a path_beg /srv');
    expect([...certDirs]).toEqual(['/etc/ssl/haproxy']);
    expect([...moved]).toHaveLength(2);
    expect(missing).toEqual([{ path: '/srv/listen/land.map', line: 6 }, { path: '/etc/haproxy/errors/503.http', line: 8 }]);
  });

  it('rät nicht: Unbekanntes bleibt stehen und wird genannt', () => {
    const config = [
      'global', '    stats socket /run/haproxy/admin.sock mode 660 level admin', '    log stdout format raw local0 info',
      '    stats socket /run/zweiter.sock', 'frontend a', '    bind ":${PORT}"', '    bind /run/a.sock', 'backend b', '    server s /run/app.sock',
    ].join('\n');
    const { text, changed, notes } = adapt(config);
    expect(text).toBe(config);
    expect(changed).toEqual([]);
    expect(notes.map((entry) => entry.line)).toEqual([4, 6, 7, 9]);
    expect(reasons(notes)).toContain('Umgebungsvariable');
    expect(adapt('global\n    setenv PORT 80\nfrontend a\n    bind ":${PORT}"').notes).toEqual([]);
  });

  describe('die Prüfung für Zertifikate', () => {
    const front = (rules: string, server: string) => `frontend http_in\n    bind :80\n${rules}\nbackend le\n    server s ${server}\n`;
    const RULE = '    use_backend le if { path_beg /.well-known/acme-challenge/ }';

    it('geht nur dann auf den Port von Strix, wenn sie bisher auf dem Server selbst ankam', () => {
      expect(adapt(front(RULE, '127.0.0.1:9080 check')).text).toContain('server s 127.0.0.1:8888 check');
      const other = adapt(front(RULE, '10.0.0.9:80'));
      expect(other.httpChallenge).toBe('elsewhere');
      expect(other.text).toContain('10.0.0.9:80');
      expect(reasons(other.notes)).toContain('anderes Ziel');
    });

    it('fehlt, oder HAProxy beantwortet sie selbst', () => {
      expect(adapt(front('', '10.0.0.9:80')).httpChallenge).toBe('missing');
      const own = adapt(front('    http-request return status 200 content-type text/plain lf-string "%[path].x" if { path_beg /.well-known/acme-challenge/ }', '10.0.0.9:80'));
      expect(own.httpChallenge).toBe('elsewhere');
    });

    it('beantwortet eine Umleitung auf HTTPS nicht, auch wenn sie die Prüfung selbst nennt', () => {
      const path = '{ path_beg /.well-known/acme-challenge/ }';
      for (const rule of [`redirect scheme https code 301 if !${path}`, `redirect location https://x.example/ if !${path}`, `deny if !${path}`]) {
        const result = adapt(front(`    http-request ${rule}\n${RULE}`, '127.0.0.1:9080'));
        expect(result.httpChallenge, rule).toBe('ready');
        expect(result.text).toContain('server s 127.0.0.1:8888');
      }
    });
  });

  it('meldet ohne Archiv jede Datei, nicht nur die erste', () => {
    expect(adapt(HOST_CONFIG, NOTHING).missing.map((entry) => entry.path)).toEqual(
      expect.arrayContaining(['/etc/haproxy/errors/503.http', '/etc/haproxy/kite-lock/lock.html'])
    );
  });
});
