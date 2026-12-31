import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLOCKLIST_SOURCES } from '@/lib/haproxy/blocklist-sources';
import { blockEntry, blocklistContent, parseBlocklist, readBlocklistHead } from '@/lib/haproxy/blocklists';
import { fetchBlocklist } from '@/lib/haproxy/blocklist-fetch';
import { BLOCKLIST_IDS, shieldListFiles } from '@/lib/haproxy/shield';

vi.mock('@/lib/settings', () => ({ getSettings: async () => ({ publicUrl: 'https://strix.example.org' }) }));
vi.mock('@/lib/setup/address', () => ({ ownAddresses: async () => ['192.168.1.5', '192.0.2.7'] }));

/** Eine kaputte oder gekaperte Liste darf niemanden aussperren, der nicht darauf gehört. */

describe('blockEntry', () => {
  it.each(['198.51.100.7', '203.0.113.0/24', '2001:db8::/32', '2001:db8::1'])('nimmt %s', (entry) => {
    expect(blockEntry(entry)).toBe(entry);
  });

  it.each([
    '10.0.0.5', '192.168.1.0/24', '172.20.0.1', '127.0.0.1', '100.64.0.1', '169.254.1.1', '::1', 'fd00::1', 'fe80::1',
    '192.0.0.0/8', '172.0.0.0/8', '100.0.0.0/8',
    '0.0.0.0/0', '198.0.0.0/4', '::/0', '2001::/16', '2001:db8::1%eth0', '2a00:1::%x/64', '198.51.100.7/33', '198.51.100.7/8/8', 'example.org', '-f /etc/passwd', '',
  ])('lehnt %s ab', (entry) => {
    expect(blockEntry(entry)).toBeNull();
  });
});

describe('parseBlocklist', () => {
  it('liest Zeilen, Kommentare und die JSON-Zeilen von Spamhaus', () => {
    const body = '# Kopf\n198.51.100.7\n203.0.113.0/24 ; SBL1\n{"cidr":"192.0.2.0/24","sblid":"SBL2"}\n{"type":"metadata"}\n198.51.100.7\n10.0.0.1\n<html>\n';
    expect(parseBlocklist(body)).toEqual(['198.51.100.7', '203.0.113.0/24', '192.0.2.0/24']);
  });
});

describe('Adressen, die immer durchkommen', () => {
  it('liest die Dateien von Google, Bing und Apple', () => {
    const google = '{\n  "creationTime": "2026-12-01T10:00:00.0",\n  "prefixes": [{\n    "ipv6Prefix": "2001:db8:4801::/48"\n  }, {\n    "ipv4Prefix": "198.51.100.0/27"\n  }]\n}\n';
    const apple = '203.0.113.0/31,DE,DE-BE,Berlin,\n2001:db8:a::/64,US,US-CA,Los Angeles,\n';
    expect(parseBlocklist(google + apple)).toEqual(['2001:db8:4801::/48', '198.51.100.0/27', '203.0.113.0/31', '2001:db8:a::/64']);
  });

  it('holt sie, sobald VPN oder Rechenzentren an der Reihe sind, und nur dann', () => {
    expect(shieldListFiles({ lists: ['spamhaus', 'tor'], checks: [] })).toEqual(['spamhaus', 'tor']);
    expect(shieldListFiles({ lists: ['hosting'], checks: [] })).toEqual(['hosting', 'known']);
    expect(shieldListFiles({ lists: ['spamhaus'], checks: ['tor'] })).toEqual(['spamhaus', 'tor', 'known']);
  });

  it('nimmt den eigenen Server dazu und hält einen Ausfall einer Suchmaschine aus', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bekannt-'));
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('duckduckgo')) return new Response('', { status: 404 });
      if (url.includes('icloud')) return new Response(Array.from({ length: 1024 }, (_, i) => `23.0.${i >> 8}.${i & 255}/32,DE,DE-BE,Berlin,`).join('\n'));
      return new Response(Array.from({ length: 100 }, (_, i) => `"ipv4Prefix": "${url.includes('google') ? 24 : url.includes('bing') ? 25 : 26}.0.${i}.0/24"`).join('\n'));
    });
    await fetchBlocklist('known', dir);
    const lines = (await readFile(join(dir, 'list-known.lst'), 'utf8')).split('\n').filter((line) => line && !line.startsWith('#'));
    // 1024 einzelne Adressen nebeneinander sind ein Netz. Die private des Servers steht nicht darin.
    expect(lines).toHaveLength(302);
    expect(lines).toContain('192.0.2.7');
    expect(lines).toContain('23.0.0.0/22');
    vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('google') ? '' : '1.1.1.1', { status: url.includes('google') ? 503 : 200 }));
    await expect(fetchBlocklist('known', dir)).rejects.toThrow('503');
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });
});

describe('die Datei', () => {
  it('nennt Stand und Zahl im Kopf', () => {
    const text = blocklistContent('https://example.org/', ['198.51.100.7'], new Date('2026-12-22T10:00:00.000Z'));
    expect(readBlocklistHead(text)).toEqual({ at: '2026-12-22T10:00:00.000Z', entries: 1 });
    expect(text.split('\n').filter((line) => line && !line.startsWith('#'))).toEqual(['198.51.100.7']);
  });

  it('gibt es für jede Kennung genau eine Quelle, geholt über https', () => {
    expect(BLOCKLIST_SOURCES.map((source) => source.id)).toEqual([...BLOCKLIST_IDS]);
    for (const url of BLOCKLIST_SOURCES.flatMap((source) => source.urls)) expect(url).toMatch(/^https:/);
  });
});

describe('fetchBlocklist', () => {
  let dir: string;
  const answer = (count: number) =>
    vi.stubGlobal('fetch', async () => new Response(Array.from({ length: count }, (_, i) => `198.51.${i >> 8}.${i & 255}`).join('\n')));
  const file = () => readFile(join(dir, 'list-tor.lst'), 'utf8');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sperrliste-'));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });

  it('meldet, ob sich etwas geändert hat', async () => {
    answer(150);
    expect(await fetchBlocklist('tor', dir)).toBe(true);
    expect(await fetchBlocklist('tor', dir)).toBe(false);
    answer(151);
    expect(await fetchBlocklist('tor', dir)).toBe(true);
  });

  it('behält die alte Liste, wenn die Quelle nichts Brauchbares liefert', async () => {
    answer(150);
    await fetchBlocklist('tor', dir);
    const before = await file();
    answer(3);
    await expect(fetchBlocklist('tor', dir)).rejects.toThrow('nur 3 Einträge');
    vi.stubGlobal('fetch', async () => new Response('kaputt', { status: 503 }));
    await expect(fetchBlocklist('tor', dir)).rejects.toThrow('503');
    expect(await file()).toBe(before);
  });
});
