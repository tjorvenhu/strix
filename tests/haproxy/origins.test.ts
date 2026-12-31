import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileNetworks } from '@/lib/geoip/network-kinds';
import { groupOrigins, parseSeen } from '@/lib/haproxy/origins';
import { originsCommand } from '@/lib/haproxy/origins-read';

/** Woher die Besucher kommen: jede Adresse einmal, alle zusammen ergeben das Ganze. */

const table = {
  search: compileNetworks(['198.51.100.0/28']),
  vpn: compileNetworks(['203.0.113.0/24']),
  hosting: compileNetworks(['198.51.100.0/24', '203.0.113.0/24']),
};
const isLocal = (ip: string) => ip.startsWith('10.');

describe('Gruppen', () => {
  it('zählt jede Adresse in genau einer', () => {
    const seen = [
      { ip: '203.0.113.9', requests: 50, refused: 5 },
      { ip: '198.51.100.3', requests: 30, refused: 0 },
      { ip: '198.51.100.99', requests: 20, refused: 20 },
      { ip: '10.0.0.4', requests: 10, refused: 0 },
      { ip: '192.0.2.1', requests: 1, refused: 0 },
    ];
    const rows = groupOrigins(seen, table, isLocal);
    const of = (group: string) => rows.find((row) => row.group === group)!;
    expect(of('vpn')).toMatchObject({ addresses: 1, requests: 50, refused: 5 });
    expect(of('search').top.map((entry) => entry.ip)).toEqual(['198.51.100.3']);
    expect(of('hosting').requests).toBe(20);
    expect(of('local').requests).toBe(10);
    expect(of('other').requests).toBe(1);
    expect(of('relay')).toMatchObject({ addresses: 0, requests: 0, top: [] });
    expect(rows.reduce((sum, row) => sum + row.requests, 0)).toBe(111);
  });

  it('übergeht Zeilen ohne Adresse', () => {
    expect(parseSeen(['3 0 -', '', '2 1 2001:db8::1', '4 0 <BADREQ>'])).toEqual([{ ip: '2001:db8::1', requests: 2, refused: 1 }]);
  });
});

describe('das Log', () => {
  it('zählt Anfragen je Adresse, ohne TCP und ohne was davor lag', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-origins-'));
    try {
      const line = (at: string, ip: string, status: number, end = '--NN') =>
        `2026-12-22T${at}Z haproxy: ${ip}:5000 [22/Dec/2026:${at}.000] public_https~ app/s1 0/0/1/2/3 ${status} 120 - - ${end} 1/1/0/0/0 0/0 "GET / HTTP/1.1"`;
      const file = path.join(dir, 'haproxy.log');
      fs.writeFileSync(
        file,
        [
          line('09:00:00', '192.0.2.200', 200),
          line('10:00:00', '192.0.2.1', 200),
          line('10:01:00', '192.0.2.1', 403, 'PR--'),
          line('10:02:00', '192.0.2.1', 403),
          line('10:03:00', '2001:db8::1', 404),
          '2026-12-22T10:04:00Z haproxy: 192.0.2.9:5000 [22/Dec/2026:10:04:00.000] tcp_5432 tcp_5432/s1 1/0/9 200 -- 1/1/0/0/0 0/0',
          '2026-12-22T10:05:00Z haproxy: [WARNING] (1) : Reload',
        ].join('\n') + '\n'
      );
      const posix = file.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
      const out = execFileSync('bash', ['-c', originsCommand(posix, '2026-12-22T10:00:00Z')], { encoding: 'utf8' }).trim().split('\n');
      expect(out[0]).toBe('2026-12-22T09:00:00Z 7 0');
      expect(parseSeen(out.slice(1))).toEqual([
        { ip: '192.0.2.1', requests: 3, refused: 1 },
        { ip: '2001:db8::1', requests: 1, refused: 0 },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
