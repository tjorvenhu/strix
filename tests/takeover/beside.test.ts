import { describe, expect, it } from 'vitest';
import { portalAclLines } from '@/lib/haproxy/portal';
import { filesBeside } from '@/lib/takeover/run';

/** Was `haproxy -c` neben dem gültigen Stand vorfindet, bevor etwas eingesetzt wird. */

const BESIDE = '/etc/haproxy/.probe';

describe('filesBeside', () => {
  it('legt die Listen des Captive Portals leer dazu: sie sind in keinem Archiv, und ohne sie lehnte HAProxy ab', () => {
    const config = [
      'listen tcp_2222',
      ...portalAclLines('tcp_2222', { users: ['abcdef0123456789'], groups: [] }),
      'tcp-request connection set-var(sess.strix_portal) src,map_ip_int(/etc/haproxy/strix-portal/tcp_2222.map,0)',
    ].join('\n');
    const files = filesBeside(config, new Map([['certs/a.pem', { content: Buffer.from('pem'), mode: 0o600 }]]), BESIDE);
    expect([...files.keys()].sort()).toEqual(['certs/a.pem', 'haproxy.cfg', 'strix-portal/tcp_2222.map']);
    expect(files.get('strix-portal/tcp_2222.map')).toBe('');
    expect(files.get('haproxy.cfg')).toContain(`map_ip_int(${BESIDE}/strix-portal/tcp_2222.map,0)`);
  });

  it('zeigt auch in einer Liste von Zertifikaten auf den Ordner daneben', () => {
    const list = { content: Buffer.from('/etc/haproxy/certs/a.pem a.example.org'), mode: 0o600 };
    const files = filesBeside('bind :443 ssl crt-list /etc/haproxy/strix-mtls/domains.list', new Map([['strix-mtls/domains.list', list]]), BESIDE);
    expect(files.get('strix-mtls/domains.list')).toBe(`${BESIDE}/certs/a.pem a.example.org`);
  });
});
