import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLOCKLIST_SOURCES } from '@/lib/haproxy/blocklist-sources';
import { blockEntry, blocklistContent, parseBlocklist, readBlocklistHead } from '@/lib/haproxy/blocklists';
import { fetchBlocklist } from '@/lib/haproxy/blocklist-fetch';
import { BLOCKLIST_IDS } from '@/lib/haproxy/shield';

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

describe('die Datei', () => {
  it('nennt Stand und Zahl im Kopf', () => {
    const text = blocklistContent(BLOCKLIST_SOURCES[0], ['198.51.100.7'], new Date('2026-12-22T10:00:00.000Z'));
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
