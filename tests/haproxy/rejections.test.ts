import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exceptionPath, groupRejections, patternMatch, rejectionOf, summariseRejections, type RejectionContext } from '@/lib/haproxy/rejections';
import { parseCoverage, rejectionsCommand } from '@/lib/haproxy/rejections-read';
import { parseLogLine, type RequestEntry } from '@/lib/haproxy/log-view';

/** Warum HAProxy eine Anfrage abwies, aus der Logzeile und den Einstellungen. Die Zeilen sind die eines echten HAProxy. */

const CONTEXT: RejectionContext = {
  protection: { blockedIps: ['198.51.100.0/24'], blockedCountries: ['XK'], allowedCountries: [], rateLimit: null },
  adminOnly: true,
  bot: true,
  probesLogged: false,
  lists: false,
  passwordTargets: new Set(['geheim']),
  deniedPath: (entry) => entry.path === '/intern',
  countryOf: (ip) => (ip === '192.0.2.9' ? 'XK' : ip === '203.0.113.99' ? null : 'DE'),
  countryRules: new Map([['nur_at', { blockedCountries: [], allowedCountries: ['AT'] }]]),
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
    expect(kind({ status: 403, end: 'PR--', mark: '{netz}' })).toBe('origin');
    expect(kind({ status: 403, end: 'PR--', mark: '{sperre}' })).toBe('ban');
    expect(kind({ status: 403, end: 'PR--', ip: '198.51.100.7' })).toBe('blocked-ip');
    expect(kind({ status: 403, end: 'PR--', ip: '192.0.2.9' })).toBe('blocked-country');
    expect(kind({ status: 403, end: 'PR--', target: 'nur_at/<NOSRV>' })).toBe('target-country');
    const onlyDe = { ...CONTEXT, protection: { ...CONTEXT.protection!, blockedCountries: [], allowedCountries: ['DE'] } };
    expect(rejectionOf(line({ status: 403, end: 'PR--', ip: '203.0.113.99' }), onlyDe)).toEqual({ kind: 'blocked-country', match: null });
    expect(kind({ status: 403, end: 'PR--' }, onlyDe)).toBe('admin-only');
    expect(kind({ status: 403, end: 'PR--', path: '/intern' })).toBe('denied-path');
    expect(kind({ status: 403, end: 'PR--' })).toBe('admin-only');
    expect(kind({ status: 403, end: 'PR--' }, { ...CONTEXT, adminOnly: false })).toBe('proxy');
    expect(kind({ status: 429, end: 'PR--' })).toBe('rate');
    expect(kind({ status: 403, end: 'LR--' })).toBe('bot');
    expect(kind({ status: 403, end: 'LR--', target: 'geheim/<NOSRV>' })).toBe('login');
    expect(kind({ status: 403, end: 'LR--' }, { ...CONTEXT, bot: false })).toBe('login');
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

  it('gibt einem nur gemeldeten Muster nicht die Schuld', () => {
    const denied = { status: 403, end: 'PR--', mark: '{muster}', path: '/.env' };
    const logged = { ...CONTEXT, probesLogged: true };
    expect(kind(denied, logged)).toBe('admin-only');
    expect(kind(denied, { ...logged, adminOnly: false })).toBe('proxy');
    // Der Vermerk überschreibt den der Sperrliste: beides kann es gewesen sein.
    expect(kind(denied, { ...logged, lists: true })).toBe('proxy');
    expect(kind(denied, { ...logged, lists: true, adminOnly: false })).toBe('list');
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

describe('Die Zahlen der Übersicht', () => {
  it('sagt nur dann „vollständig“, wenn das Log so weit reicht', () => {
    const from = Date.parse('2026-12-22T10:00:00Z');
    expect(parseCoverage('2026-12-22T09:00:00Z 7 4', from)).toEqual({ since: '2026-12-22T10:00:00.000Z', complete: true, scanned: 7, truncated: false });
    expect(parseCoverage('2026-12-22T12:00:00Z 5 3', from)).toMatchObject({ since: '2026-12-22T12:00:00.000Z', complete: false });
    // Ohne Log (fehlend oder leer) ist unbekannt, wer abgewiesen wurde.
    expect(parseCoverage(' 0 0', from)).toMatchObject({ complete: false, scanned: 0 });
    expect(parseCoverage('', from)).toMatchObject({ complete: false, scanned: 0 });
  });

  it('rechnet Summe, Adressen, Gründe und Verlauf aus denselben Zeilen', () => {
    const from = Date.parse('2026-12-22T13:00:00Z');
    const summary = summariseRejections(
      [
        line({ status: 403, end: 'PR--', mark: '{muster}', path: '/.env' }),
        line({ status: 403, end: 'PR--', mark: '{muster}', path: '/.git/config' }),
        line({ status: 403, end: 'PR--', mark: '{liste}', ip: '192.0.2.44' }),
        line({ status: 404, end: 'PR--', target: 'default_404/<NOSRV>' }),
      ],
      CONTEXT,
      from,
      3
    );
    expect(summary).toMatchObject({ total: 3, addresses: 2, reasons: [{ kind: 'pattern', count: 2 }, { kind: 'list', count: 1 }] });
    expect(summary.hours).toEqual([
      { at: '2026-12-22T13:00:00.000Z', count: 0 },
      { at: '2026-12-22T14:00:00.000Z', count: 3 },
      { at: '2026-12-22T15:00:00.000Z', count: 0 },
    ]);
  });

  it('liest auch die vorige Datei und lässt weg, wer die Prüfung danach löste', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-rejections-'));
    const file = path.join(dir, 'haproxy.log').replaceAll('\\', '/');
    const row = (time: string, ip: string, status: number, end: string, target = 'https_in/<NOSRV>') =>
      `2026-12-22T${time}:00Z haproxy: ${ip}:54321 [22/Dec/2026:${time}:00.123] https_in~ ${target} 0/-1/-1/-1/0 ${status} 212 - - ${end} 1/1/0/0/0 0/0 {} "GET / HTTP/1.1"\n`;
    fs.writeFileSync(`${file}.1`, row('09:00', '192.0.2.1', 403, 'PR--') + row('11:00', '192.0.2.2', 403, 'PR--'));
    fs.writeFileSync(
      file,
      row('12:00', '192.0.2.3', 403, 'LR--') +
        row('12:01', '192.0.2.3', 200, '----', 'app/srv1') +
        row('12:02', '192.0.2.4', 403, 'LR--') +
        row('12:03', '2001:db8::5', 429, 'PR--') +
        row('12:04', '192.0.2.6', 403, '----', 'app/srv1')
    );
    try {
      const out = execFileSync('bash', ['-c', rejectionsCommand(file, '2026-12-22T10:00:00Z')], { encoding: 'utf8' }).trim().split('\n');
      expect(out[0]).toBe('2026-12-22T09:00:00Z 7 4');
      expect(out.slice(1).map((text) => text.split(' ')[2])).toEqual(['192.0.2.2:54321', '192.0.2.4:54321', '2001:db8::5:54321']);
      // Reicht die Datei selbst weit genug zurück, bleibt die vorige liegen.
      expect(execFileSync('bash', ['-c', rejectionsCommand(file, '2026-12-22T12:00:00Z')], { encoding: 'utf8' })).toMatch(/^2026-12-22T12:00:00Z 5 3\n/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
