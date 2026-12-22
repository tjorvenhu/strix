import { describe, expect, it } from 'vitest';
import { exceptionPath, groupRejections, patternMatch, rejectionOf, type RejectionContext } from '@/lib/haproxy/rejections';
import { parseLogLine, type RequestEntry } from '@/lib/haproxy/log-view';

/** Warum HAProxy eine Anfrage abwies, aus der Logzeile und den Einstellungen. Die Zeilen sind die eines echten HAProxy. */

const CONTEXT: RejectionContext = {
  protection: { blockedIps: ['198.51.100.0/24'], blockedCountries: ['XK'], rateLimit: null },
  adminOnly: true,
  bot: true,
  countryOf: (ip) => (ip === '192.0.2.9' ? 'XK' : 'DE'),
};

function line(options: { ip?: string; status: number; end: string; target?: string; mark?: string; path?: string }): RequestEntry {
  const { ip = '203.0.113.7', status, end, target = 'https_in/<NOSRV>', mark = '{}', path = '/' } = options;
  const entry = parseLogLine(
    `2026-12-22T14:00:00Z haproxy: ${ip}:54321 [22/Dec/2026:14:00:00.123] https_in~ ${target} 0/-1/-1/-1/0 ${status} 212 - - ${end} 1/1/0/0/0 0/0 ${mark && `${mark} `}"GET ${path} HTTP/1.1"`
  );
  if (entry?.kind !== 'request') throw new Error('keine Anfrage');
  return entry;
}
const kind = (options: Parameters<typeof line>[0], context = CONTEXT) => rejectionOf(line(options), context)?.kind ?? null;

describe('Der Grund', () => {
  it('liest den Vermerk der Schutzregeln, auch neben anderen Feldern', () => {
    expect(line({ status: 403, end: 'PR--', mark: '{muster}' }).mark).toBe('muster');
    expect(line({ status: 403, end: 'PR--', mark: '{shop.test|sperre}' }).mark).toBe('sperre');
    expect(line({ status: 200, end: '----', mark: '{}' }).mark).toBeNull();
    expect(line({ status: 200, end: '----', mark: '', path: '/{muster}' }).mark).toBeNull();
  });

  it('unterscheidet, was abgewiesen hat', () => {
    expect(kind({ status: 403, end: 'PR--', mark: '{muster}', path: '/.env' })).toBe('pattern');
    expect(kind({ status: 403, end: 'PR--', mark: '{liste}' })).toBe('list');
    expect(kind({ status: 403, end: 'PR--', mark: '{sperre}' })).toBe('ban');
    expect(kind({ status: 403, end: 'PR--', ip: '198.51.100.7' })).toBe('blocked-ip');
    expect(kind({ status: 403, end: 'PR--', ip: '192.0.2.9' })).toBe('blocked-country');
    expect(kind({ status: 403, end: 'PR--' })).toBe('admin-only');
    expect(kind({ status: 403, end: 'PR--' }, { ...CONTEXT, adminOnly: false })).toBe('proxy');
    expect(kind({ status: 429, end: 'PR--' })).toBe('rate');
    expect(kind({ status: 403, end: 'LR--' })).toBe('bot');
    expect(kind({ status: 401, end: 'LR--' })).toBe('login');
  });

  it('trennt davon, was die Anwendung oder ihr Ausfall war', () => {
    expect(kind({ status: 403, end: '----', target: 'app/srv1' })).toBe('app');
    expect(kind({ status: 503, end: 'SC--', target: 'app/srv1' })).toBe('target-down');
    expect(kind({ status: 504, end: 'sH--', target: 'app/srv1' })).toBe('target-slow');
    expect(kind({ status: 404, end: '----', target: 'app/srv1' })).toBeNull();
    expect(kind({ status: 404, end: 'PR--', target: 'default_404/<NOSRV>' })).toBe('no-site');
    expect(kind({ status: 401, end: '----', target: 'strix_login/strix' })).toBe('login');
    // Nur gemeldet, nicht abgewiesen.
    expect(kind({ status: 200, end: '----', target: 'app/srv1', mark: '{muster}' })).toBeNull();
  });

  it('nennt das Stück, das ein Muster traf', () => {
    expect(patternMatch('/backup/.env?x=1')).toBe('/.env');
    expect(patternMatch('/suche?q=1%20UNION%20SELECT%20x')).toMatch(/union select/i);
    expect(patternMatch('/')).toBeNull();
    expect(patternMatch('/%E0%A4%A')).toBeNull();
  });
});

describe('Die Liste', () => {
  it('fasst je Adresse und Grund zusammen und lässt Fremdes weg', () => {
    const groups = groupRejections(
      [
        line({ status: 403, end: 'PR--', mark: '{muster}', path: '/.env' }),
        line({ status: 403, end: 'PR--', mark: '{muster}', path: '/.git/config' }),
        line({ status: 403, end: '----', target: 'app/srv1' }),
        line({ status: 403, end: 'PR--', ip: '198.51.100.7' }),
      ],
      CONTEXT
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ kind: 'pattern', count: 2, match: '/.env', paths: [{ host: null, path: '/.env' }, { host: null, path: '/.git/config' }] });
    expect(groups[1]).toMatchObject({ kind: 'blocked-ip', match: '198.51.100.0/24' });
  });

  it('schlägt nur Pfade vor, die in eine Regel dürfen', () => {
    expect(exceptionPath('/api/hook?x=1')).toBe('/api/hook');
    expect(exceptionPath('/')).toBe('');
    expect(exceptionPath('/a%20b')).toBe('');
  });
});
