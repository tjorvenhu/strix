import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExperimentalFeature } from '@/lib/haproxy/experimental-features';

const ALL: ExperimentalFeature[] = ['patterns', 'behaviour', 'lists', 'bot'];

/**
 * Der Schalter für Experimentelles: Ausschalten darf keine Einstellung verlieren, und
 * scheitert der Lauf, darf die Oberfläche nicht „aus“ sagen, während HAProxy weiter sperrt.
 */

const state = vi.hoisted(() => ({
  settings: { experimental: ['patterns', 'behaviour', 'lists', 'bot'] as ExperimentalFeature[], shieldParked: null as string | null },
  raw: '',
  readable: true,
  run: 'success',
  patch: vi.fn(async (_body: Record<string, unknown>, _actor: unknown, _options: unknown) => ({ runId: 'lauf1' })),
}));

vi.mock('@/lib/settings', () => ({
  getSettings: vi.fn(async () => ({ ...state.settings })),
  updateSettings: vi.fn(async (patch: object) => Object.assign(state.settings, patch)),
}));
vi.mock('@/lib/helpers', () => ({ LOCAL_SERVER_ID: 'local', getServer: vi.fn(async () => ({})) }));
vi.mock('@/lib/haproxy/api-actions', () => ({ patchProxySettings: state.patch }));
vi.mock('@/lib/haproxy/provision', () => ({ probeProxy: vi.fn(async () => ({ configReadable: state.readable, raw: state.raw })) }));
vi.mock('@/lib/haproxy/runner', () => ({ waitForRun: vi.fn(async () => ({ status: state.run })) }));

const { switchExperimental } = await import('@/lib/haproxy/experimental');
const { renderBaseConfig } = await import('@/lib/haproxy/base-config');

const { BOT_LINE, DEFAULT_SHIELD } = await import('@/lib/haproxy/shield');

const BASE = renderBaseConfig({ ipv6: false, errorStatuses: [] });
const actor = { userId: 'u', email: 'admin@example.org', ip: '192.0.2.1' };
const listed = { ...DEFAULT_SHIELD, lists: ['spamhaus' as const] };

/** Eine Datei, in der die Regeln schon stehen. */
async function configured() {
  const { syncShield } = await import('@/lib/haproxy/config');
  return syncShield(BASE, { settings: listed, newKey: 'k'.repeat(48), freeHost: null });
}

beforeEach(() => {
  state.settings = { experimental: ALL, shieldParked: null };
  state.raw = BASE;
  state.run = 'success';
  state.readable = true;
  state.patch.mockClear();
  state.patch.mockImplementation(async () => ({ runId: 'lauf1' }));
});

describe('switchExperimental', () => {
  it('startet keinen Lauf, wenn nichts eingeschaltet ist', async () => {
    expect(await switchExperimental([], actor)).toBeNull();
    expect(state.settings).toEqual({ experimental: [], shieldParked: null });
    expect(state.patch).not.toHaveBeenCalled();
  });

  it('hebt die Einstellungen auf und bringt sie beim Einschalten zurück', async () => {
    state.raw = await configured();
    expect(await switchExperimental([], actor)).toBe('lauf1');
    expect(state.settings.experimental).toEqual([]);
    expect(JSON.parse(state.settings.shieldParked!)).toMatchObject({ lists: ['spamhaus'] });
    expect(state.patch.mock.calls[0][0]).toMatchObject({ shield: { ...DEFAULT_SHIELD, replace: true } });

    state.raw = BASE;
    expect(await switchExperimental(ALL, actor)).toBe('lauf1');
    await vi.waitFor(() => expect(state.settings).toEqual({ experimental: ALL, shieldParked: null }));
    expect(state.patch.mock.calls[1][0]).toMatchObject({ shield: { lists: ['spamhaus'] } });
  });

  it('verliert nichts, wenn vor dem Ende des Laufs wieder ausgeschaltet wird', async () => {
    state.settings = { experimental: [], shieldParked: JSON.stringify(listed) };
    state.run = 'running';
    await switchExperimental(ALL, actor);
    // Die Datei steht noch ohne Regeln da.
    await switchExperimental([], actor);
    expect(JSON.parse(state.settings.shieldParked!)).toMatchObject({ lists: ['spamhaus'] });
  });

  it('nimmt eine einzelne Funktion heraus und bringt nur sie zurück', async () => {
    state.raw = await configured();
    const { syncShield } = await import('@/lib/haproxy/config');
    state.raw = syncShield(state.raw, { settings: { ...listed, probes: 'block', freePaths: ['/api/hook'] }, freeHost: null });
    await switchExperimental(['patterns', 'behaviour', 'bot'], actor);
    expect(state.patch.mock.calls[0][0]).toMatchObject({ shield: { probes: 'block', lists: [], freePaths: ['/api/hook'] } });
    expect(JSON.parse(state.settings.shieldParked!)).toEqual({ lists: ['spamhaus'] });

    state.raw = syncShield(state.raw, { features: ['patterns', 'behaviour', 'bot'], freeHost: null });
    await switchExperimental(ALL, actor);
    expect(state.patch.mock.calls[1][0]).toMatchObject({ shield: { probes: 'block', lists: ['spamhaus'], freePaths: ['/api/hook'] } });
  });

  it('hebt mit der letzten Regel auch die Ausnahmen auf', async () => {
    const { syncShield } = await import('@/lib/haproxy/config');
    state.raw = syncShield(await configured(), { settings: { ...listed, freeIps: ['192.0.2.7'] }, freeHost: null });
    await switchExperimental(['patterns'], actor);
    expect(JSON.parse(state.settings.shieldParked!)).toEqual({ lists: ['spamhaus'], freeIps: ['192.0.2.7'] });
  });

  it('nimmt mit einer Zeile von Hand auch den ganzen Block heraus', async () => {
    const edited = (await configured()).replace('# Schutzregeln\n', '# Schutzregeln\n    acl strix_shield_free path /von-hand\n');
    const { syncShield } = await import('@/lib/haproxy/config');
    expect(syncShield(edited, { newKey: 'k'.repeat(48), freeHost: null, features: [] })).not.toContain('strix_listed');
  });

  it('schaltet nicht um, wenn die Datei nicht lesbar ist: die Einstellungen wären verloren', async () => {
    state.readable = false;
    await expect(switchExperimental([], actor)).rejects.toThrow('nicht lesbar');
    expect(state.settings).toEqual({ experimental: ALL, shieldParked: null });
  });

  it('zieht die Datei auch nach, wenn nur ein Ziel die Bot-Prüfung hat', async () => {
    state.raw = `${BASE}\nbackend laden\n    ${BOT_LINE}\n    server a 127.0.0.1:1\n`;
    expect(await switchExperimental([], actor)).toBe('lauf1');
  });

  it.each(['error', 'cancelled'])('gilt wieder wie vorher, wenn der Lauf mit %s endet', async (status) => {
    state.raw = await configured();
    state.run = status;
    await switchExperimental([], actor);
    await vi.waitFor(() => expect(state.settings).toEqual({ experimental: ALL, shieldParked: null }));
  });

  it('gilt wieder wie vorher, wenn der Lauf gar nicht erst startet', async () => {
    state.raw = await configured();
    state.patch.mockRejectedValueOnce(new Error('gesperrt'));
    await expect(switchExperimental([], actor)).rejects.toThrow('gesperrt');
    expect(state.settings).toEqual({ experimental: ALL, shieldParked: null });
  });
});
