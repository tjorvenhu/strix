import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { locate, readTakeoverArchive } from '@/lib/takeover/archive';

/** Archive von dem `tar`, das auf dieser Maschine liegt (GNU oder BSD). */

let root: string;
const write = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
};
const pack = (...args: string[]) => execFileSync('tar', ['-czf', '-', '-C', root, ...args], { env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] });
const read = (packed: Buffer) => readTakeoverArchive(packed);
const reason = (packed: Buffer) => {
  try {
    read(packed);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
};

const LONG = `etc/haproxy/certs/${'sehr-langer-name-'.repeat(8)}.example.org.pem`;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-takeover-'));
  write('etc/haproxy/haproxy.cfg', 'global\n');
  write('etc/haproxy/certs/a.pem', 'x'.repeat(1500));
  write(LONG, 'lang');
  write('root/.acme.sh/app.example.org_ecc/app.example.org.conf', "Le_Domain='app.example.org'\n");
  write('root/.acme.sh/account.conf', '');
  fs.symlinkSync('a.pem', path.join(root, 'etc/haproxy/certs/b.pem'));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('readTakeoverArchive', () => {
  it('liest, was tar schreibt, auch lange Namen und Verweise innerhalb', () => {
    const files = read(pack('etc/haproxy', 'root/.acme.sh'));
    expect(files.get('etc/haproxy/certs/a.pem')?.content.toString()).toBe('x'.repeat(1500));
    expect(files.get('etc/haproxy/certs/b.pem')?.content.length).toBe(1500);
    expect(files.get(LONG)?.content.toString()).toBe('lang');
    expect(locate(files)).toEqual({ haproxyDir: 'etc/haproxy', acmeDir: 'root/.acme.sh' });
  });

  it('nimmt auch die GNU-Form der langen Namen und das pax-Format', () => {
    for (const format of ['ustar', 'pax', 'gnutar']) {
      let packed: Buffer;
      try {
        packed = pack(`--format=${format}`, 'etc/haproxy');
      } catch {
        continue;
      }
      if (packed.length > 0 && format !== 'ustar') expect(read(packed).has(LONG)).toBe(true);
    }
  });

  it('findet den Ordner von acme.sh an seinem Inhalt', () => {
    write('srv/zertifikate/www.example.org/www.example.org.conf', "Le_Domain='www.example.org'\n");
    const files = read(pack('etc/haproxy', 'srv'));
    expect(locate(files).acmeDir).toBe('srv/zertifikate');
    expect(locate(read(pack('etc/haproxy'))).acmeDir).toBeNull();
  });

  it('lehnt einen Verweis ab, dessen Datei nicht im Archiv liegt, und nennt den Schalter', () => {
    fs.symlinkSync('/etc/ssl/private/x.pem', path.join(root, 'etc/haproxy/certs/draussen.pem'));
    expect(reason(pack('etc/haproxy'))).toContain('-h');
    fs.rmSync(path.join(root, 'etc/haproxy/certs/draussen.pem'));
  });

  it('lehnt Beschädigtes, Abgeschnittenes und Fremdes ab', () => {
    const packed = pack('etc/haproxy');
    expect(reason(packed.subarray(0, 200))).toContain('nicht vollständig');
    expect(reason(Buffer.from('kein Archiv'))).toContain('nicht vollständig');
    expect(reason(gzipSync(Buffer.alloc(512, 65)))).toContain('nicht vollständig');
  });

  it('lehnt Namen ab, die hinausführen, und Geräte', () => {
    const entry = (name: string, kind: string) => {
      const head = Buffer.alloc(512);
      head.write(name, 0);
      head.write('0000644\0', 100);
      head.write('00000000000\0', 124);
      head.write(kind, 156);
      head.write('ustar\0', 257);
      head.write('        ', 148);
      head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
      return gzipSync(Buffer.concat([head, Buffer.alloc(1024)]));
    };
    for (const name of ['../etc/passwd', '/etc/passwd', 'etc/../../x']) expect(reason(entry(name, '0'))).toContain('außerhalb');
    for (const kind of ['3', '4', '6']) expect(reason(entry('etc/geraet', kind))).toContain('Geräte');
    expect(reason(entry('etc/datei', '0'))).toBeNull();
  });
});
