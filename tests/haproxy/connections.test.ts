import { describe, expect, it } from 'vitest';
import { ageSeconds, groupConnections, parseEstablished, parseSessions } from '@/lib/haproxy/connections';

/** Ausgaben von HAProxy 3.4 und iproute2 im Stack aus docker-compose.dev.yml, mit Dokumentations-Adressen. */
const SESSIONS = `0x7a921c037ed0: proto=unix_stream src=unix:3 fe=GLOBAL be=<NONE> srv=<none> ts=404 epoch=0 age=0s calls=1 rate=0 cpu=0 lat=0 exp=30s rc=0 c_exp=
0x7a9270041310: proto=tcpv4 src=192.0.2.1:44746 fe=public_https be=blog srv=server1 ts=00 epoch=0 age=4s calls=2 rate=0 cpu=0 lat=0 exp=1s rc=0 c_exp=
0x7a9270041311: proto=tcpv4 src=192.0.2.1:44746 fe=public_https be=cloud srv=server1 ts=00 epoch=0 age=2h5m calls=2 rate=0 cpu=0 lat=0 exp=1s rc=0 c_exp=
0x7a9270041312: proto=quic6 src=2001:db8::7:5000 fe=public_https be=blog srv=server1 ts=00 epoch=0 age=1m3s calls=2 rate=0 cpu=0 lat=0 exp=1s rc=0 c_exp=
0x7a9270041313: proto=tcpv4 src=192.0.2.9:1000 fe=public_https be=<NONE> srv=<none> ts=00 epoch=0 age=0s calls=1 rate=0 cpu=0 lat=0 exp=1s rc=0 c_exp=
`;
const ESTABLISHED = `0      0       198.51.100.1:443    192.0.2.1:44746
0      0       198.51.100.1:443    192.0.2.1:44770
0      0      [::ffff:198.51.100.1]:80 [::ffff:192.0.2.5]:59714
0      0      [2001:db8::1]:443 [2001:db8::8]:6000
0      0       198.51.100.1:5432   192.0.2.6:7000
0      0       198.51.100.1:44754  192.0.2.7:443
`;

const view = (scope?: string, established = ESTABLISHED) =>
  groupConnections({
    streams: parseSessions(SESSIONS),
    tcp: parseEstablished(established, new Set([80, 443, 5432])),
    scope,
    portTargets: new Map([[5432, 'tcp_5432']]),
    countryOf: () => null,
    now: 0,
  });

describe('offene Verbindungen', () => {
  it('liest das Alter, wie HAProxy es schreibt', () => {
    expect(['0s', '4s', '1m3s', '2h5m', '3d4h', ''].map(ageSeconds)).toEqual([0, 4, 63, 7500, 273_600, 0]);
  });

  it('lässt den eigenen Aufruf am Socket weg und kennt eine Verbindung ohne Ziel', () => {
    expect(parseSessions(SESSIONS).map(({ address, backend }) => [address, backend])).toEqual([
      ['192.0.2.1', 'blog'], ['192.0.2.1', 'cloud'], ['2001:db8::7', 'blog'], ['192.0.2.9', null],
    ]);
  });

  it('nimmt aus ss nur, was zu einem Port von HAProxy hereinkommt', () => {
    expect(parseEstablished(ESTABLISHED, new Set([80, 443]))?.map(({ address }) => address)).toEqual([
      '192.0.2.1', '192.0.2.1', '192.0.2.5', '2001:db8::8',
    ]);
    expect(parseEstablished('', new Set([443]))).toBeNull();
  });

  it('zählt eine Verbindung mit zwei Anfragen einmal und wartende mit', () => {
    const all = view();
    expect(all).toMatchObject({ total: 7, active: 3, addresses: 6, complete: true });
    expect(all.groups[0]).toEqual({
      address: '192.0.2.1', country: null, connections: 2,
      targets: [{ backend: 'cloud', seconds: 7500 }, { backend: 'blog', seconds: 4 }],
    });
  });

  it('zeigt zu einem Ziel nur, wer es gerade benutzt, zu einem Port alle', () => {
    expect(view('blog').groups.map((group) => group.address).sort()).toEqual(['192.0.2.1', '2001:db8::7']);
    expect(view('blog').total).toBe(2);
    expect(view('tcp_5432').groups.map((group) => group.address)).toEqual(['192.0.2.6']);
  });

  it('zählt den Umweg über strix_https nicht noch einmal', () => {
    const line = (frontend: string, backend: string) =>
      `0x7a9270041310: proto=tcpv4 src=192.0.2.1:44746 fe=${frontend} be=${backend} srv=https ts=00 epoch=0 age=4s calls=2 rate=0 cpu=0 lat=0 exp=1s rc=0 c_exp=\n`;
    expect(parseSessions(line('strix_sni', 'strix_https') + line('public_https', 'blog') + line('strix_sni', 'tls_mail')).map((entry) => entry.backend)).toEqual(['blog', 'tls_mail']);
  });

  it('sagt es, wenn die wartenden unbekannt sind', () => {
    expect(view(undefined, '')).toMatchObject({ total: 3, complete: false });
  });
});
