import { describe, it, expect } from 'vitest';
import { domainsWithoutCertificate, missingFilesMessage, referencedFiles } from '@/lib/haproxy/config-version-check';
import { refuseSurfaceLoss, type SurfaceCandidate } from '@/lib/haproxy/protected';
import { germanText } from '@/lib/i18n/translate';

const CONFIG = `
# errorfile 404 /etc/haproxy/errors/alt.http
defaults
    errorfile 503 /etc/haproxy/errors/503.http # Kommentar mit /etc/haproxy/nichts
frontend https
    bind :443 ssl crt /etc/haproxy/certs/ strict-sni
    acl gesperrt src -f /etc/haproxy/strix-geo/ru.lst
    http-request return status 401 file /etc/haproxy/strix-lock/lock.html if gesperrt
    acl strix_probe path,url_dec -m reg -i -f /etc/haproxy/strix-shield/paths.lst
    http-request return status 403 content-type "text/html" lf-file /etc/haproxy/strix-shield/challenge.html if strix_probe
    use_backend %[req.hdr(host),map(/etc/haproxy/ziele.map,standard)]
backend app
    server s1 10.0.0.5:443 ssl verify required ca-file /etc/haproxy/strix-ca/intern.pem
    server s2 10.0.0.6:443 ssl verify required ca-file /etc/ssl/certs/ca-certificates.crt
`;

describe('referencedFiles', () => {
  it('nennt, was HAProxy unter /etc/haproxy liest, und nicht, was der Vorgang selbst schreibt', () => {
    expect(referencedFiles(CONFIG)).toEqual([
      { kind: 'errorPage', path: '/etc/haproxy/errors/503.http' },
      { kind: 'certificate', path: '/etc/haproxy/certs' },
      { kind: 'other', path: '/etc/haproxy/ziele.map' },
      { kind: 'ca', path: '/etc/haproxy/strix-ca/intern.pem' },
    ]);
  });

  it('sagt je Art, was fehlt, das Zertifikat zuerst', () => {
    expect(missingFilesMessage([])).toBeNull();
    const text = (kind: 'certificate' | 'ca' | 'errorPage' | 'other') =>
      germanText(missingFilesMessage([{ kind, path: '/etc/haproxy/x/datei' }])!);
    expect(text('certificate')).toContain('Zertifikat, das es nicht mehr gibt: x/datei');
    expect(text('ca')).toContain('Zertifizierungsstelle');
    expect(text('errorPage')).toContain('Fehlerseite');
    expect(text('other')).toContain('Datei in /etc/haproxy');
    expect(
      germanText(
        missingFilesMessage([
          { kind: 'other', path: '/etc/haproxy/a' },
          { kind: 'certificate', path: '/etc/haproxy/certs/b.pem' },
        ])!
      )
    ).toContain('certs/b.pem');
  });
});

describe('domainsWithoutCertificate', () => {
  const next = [{ domains: ['alt.example.org', 'app.example.org'] }, { domains: ['a.b.example.net'] }];

  it('nennt nur Domains, die zurückkämen und die kein Zertifikat deckt', () => {
    expect(domainsWithoutCertificate(next, [], [['*.example.org'], ['*.example.net']])).toEqual(['a.b.example.net']);
  });

  it('lässt durch, was heute schon ohne Zertifikat dasteht', () => {
    expect(domainsWithoutCertificate(next, [{ domains: ['A.B.example.net', 'app.example.org'] }], [])).toEqual(['alt.example.org']);
  });
});

describe('refuseSurfaceLoss', () => {
  const service = (id: string, domains: string[], target: string, redirect: unknown = null): SurfaceCandidate => ({
    id,
    scope: 'STRIX',
    domains,
    servers: redirect ? [] : [{ target }],
    redirect,
  });
  const protection = { publicUrl: 'https://strix.example.org' };
  const today = [service('strix', ['strix.example.org'], '127.0.0.1:7080')];

  it('erlaubt es, solange die Adresse beim selben Backend landet', () => {
    expect(refuseSurfaceLoss(today, [service('anders', ['*.example.org'], '127.0.0.1:7080')], protection)).toBeNull();
  });

  it.each([
    ['das Ziel fehlt', [service('app', ['app.example.org'], '10.0.0.5:80')]],
    ['es zeigt auf einen anderen Port', [service('strix', ['strix.example.org'], '127.0.0.1:3000')]],
    ['es ist eine Weiterleitung', [service('strix', ['strix.example.org'], '', { to: 'https://x.example' })]],
    ['eine Wildcard darüber fängt die Adresse ab', [service('w', ['*.example.org'], '10.0.0.9:80'), ...today]],
  ])('lehnt ab: %s', (_name, next) => {
    expect(germanText(refuseSurfaceLoss(today, next, protection)!)).toContain('https://strix.example.org');
  });

  it('schützt nichts ohne Adresse oder wenn sie heute über kein Ziel läuft', () => {
    expect(refuseSurfaceLoss(today, [], { publicUrl: null })).toBeNull();
    expect(refuseSurfaceLoss([], [], protection)).toBeNull();
  });
});
