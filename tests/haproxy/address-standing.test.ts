import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Was oben im Fenster einer Adresse steht: ihre Sperrlisten, was daraus folgt, und eine Sperre auf Zeit. */

const world = vi.hoisted(() => ({ dir: '', hits: [] as { address: string; reason: string; hits: number; expiresIn: number }[] | null }));
vi.mock('@/lib/haproxy/bans', () => ({ listShieldHits: async () => world.hits }));
vi.mock('@/lib/haproxy/shield', async (original) => {
  const real = await original<typeof import('@/lib/haproxy/shield')>();
  return { ...real, blocklistFile: (id: string) => `${world.dir}/list-${id}.lst` };
});

const { addressStanding } = await import('@/lib/haproxy/address-standing');
const { DEFAULT_SHIELD } = await import('@/lib/haproxy/shield');

world.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strix-standing-'));
const list = (id: string, ...entries: string[]) => fs.writeFileSync(path.join(world.dir, `list-${id}.lst`), `# Von Strix geschrieben.\n# Stand: x\n${entries.join('\n')}\n`);
const ask = (ip: string, shield: Partial<typeof DEFAULT_SHIELD>, banHits: number | null = null) =>
  addressStanding(ip, { shield: { ...DEFAULT_SHIELD, ...shield }, timed: banHits !== null, banHits });

beforeEach(() => {
  list('attackers', '198.51.100.7', '2001:db8::/32');
  list('hosting', '198.51.100.0/24');
  list('known', '198.51.100.99');
  world.hits = [];
});
afterAll(() => fs.rmSync(world.dir, { recursive: true, force: true }));

describe('addressStanding', () => {
  it('nennt jede eingeschaltete Liste, auf der die Adresse steht, mit der Folge', async () => {
    expect((await ask('198.51.100.7', { lists: ['attackers'], checks: ['hosting' as const] })).lists).toEqual([
      { id: 'attackers', effect: 'block' },
      { id: 'hosting', effect: 'check' },
    ]);
    expect((await ask('2001:db8::1', { lists: ['attackers'] })).lists).toEqual([{ id: 'attackers', effect: 'block' }]);
    expect((await ask('203.0.113.7', { lists: ['attackers', 'hosting'] })).lists).toEqual([]);
  });

  it('nennt keine Liste, die niemand eingeschaltet hat, und stolpert nicht über eine fehlende', async () => {
    expect((await ask('198.51.100.7', {})).lists).toEqual([]);
    expect((await ask('198.51.100.7', { lists: ['spamhaus'] })).lists).toEqual([]);
  });

  it('sagt dazu, wenn eine Ausnahme sie durchlässt', async () => {
    expect((await ask('198.51.100.7', { lists: ['attackers'], freeIps: ['198.51.100.0/24'] })).lists).toEqual([{ id: 'attackers', effect: 'none' }]);
    expect((await ask('198.51.100.99', { lists: ['hosting'] })).lists).toEqual([{ id: 'hosting', effect: 'none' }]);
  });

  it('liest eine neu geholte Liste', async () => {
    expect((await ask('192.0.2.1', { lists: ['attackers'] })).lists).toEqual([]);
    list('attackers', '192.0.2.1', '192.0.2.2', '192.0.2.3');
    expect((await ask('192.0.2.1', { lists: ['attackers'] })).lists).toHaveLength(1);
  });

  it('kennt eine Sperre auf Zeit erst ab der eingestellten Zahl von Treffern', async () => {
    world.hits = [{ address: '192.0.2.1', reason: 'pattern', hits: 3, expiresIn: 600 }];
    expect((await ask('192.0.2.1', {}, 5)).bannedFor).toBeNull();
    expect((await ask('192.0.2.1', {}, 3)).bannedFor).toBe(600);
    world.hits = null;
    expect((await ask('192.0.2.1', {}, 3)).bannedFor).toBeNull();
  });
});
