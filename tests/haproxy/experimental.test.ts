import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Der Schalter für Experimentelles: Ausschalten darf keine Einstellung verlieren, und
 * scheitert der Lauf, darf die Oberfläche nicht „aus“ sagen, während HAProxy weiter sperrt.
 */

const state = vi.hoisted(() => ({
  settings: { experimental: true, shieldParked: null as string | null },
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
  state.settings = { experimental: true, shieldParked: null };
  state.raw = BASE;
  state.run = 'success';
  state.readable = true;
  state.patch.mockClear();
  state.patch.mockImplementation(async () => ({ runId: 'lauf1' }));
});

describe('switchExperimental', () => {
  it('startet keinen Lauf, wenn nichts eingeschaltet ist', async () => {
    expect(await switchExperimental(false, actor)).toBeNull();
    expect(state.settings).toEqual({ experimental: false, shieldParked: null });
    expect(state.patch).not.toHaveBeenCalled();
  });

  it('hebt die Einstellungen auf und bringt sie beim Einschalten zurück', async () => {
    state.raw = await configured();
    expect(await switchExperimental(false, actor)).toBe('lauf1');
    expect(state.settings.experimental).toBe(false);
    expect(JSON.parse(state.settings.shieldParked!)).toMatchObject({ lists: ['spamhaus'] });
    expect(state.patch.mock.calls[0][0]).toMatchObject({ shield: { ...DEFAULT_SHIELD, replace: true } });

    state.raw = BASE;
    expect(await switchExperimental(true, actor)).toBe('lauf1');
    expect(state.settings).toEqual({ experimental: true, shieldParked: null });
    expect(state.patch.mock.calls[1][0]).toMatchObject({ shield: { lists: ['spamhaus'] } });
  });

  it('nimmt mit einer Zeile von Hand auch den ganzen Block heraus', async () => {
    const edited = (await configured()).replace('# Schutzregeln\n', '# Schutzregeln\n    acl strix_shield_free path /von-hand\n');
    const { syncShield } = await import('@/lib/haproxy/config');
    expect(syncShield(edited, { newKey: 'k'.repeat(48), freeHost: null, paused: true })).not.toContain('strix_listed');
  });

  it('schaltet nicht um, wenn die Datei nicht lesbar ist: die Einstellungen wären verloren', async () => {
    state.readable = false;
    await expect(switchExperimental(false, actor)).rejects.toThrow('nicht lesbar');
    expect(state.settings).toEqual({ experimental: true, shieldParked: null });
  });

  it('zieht die Datei auch nach, wenn nur ein Ziel die Bot-Prüfung hat', async () => {
    state.raw = `${BASE}\nbackend laden\n    ${BOT_LINE}\n    server a 127.0.0.1:1\n`;
    expect(await switchExperimental(false, actor)).toBe('lauf1');
  });

  it.each(['error', 'cancelled'])('gilt wieder wie vorher, wenn der Lauf mit %s endet', async (status) => {
    state.raw = await configured();
    state.run = status;
    await switchExperimental(false, actor);
    await vi.waitFor(() => expect(state.settings).toEqual({ experimental: true, shieldParked: null }));
  });

  it('gilt wieder wie vorher, wenn der Lauf gar nicht erst startet', async () => {
    state.raw = await configured();
    state.patch.mockRejectedValueOnce(new Error('gesperrt'));
    await expect(switchExperimental(false, actor)).rejects.toThrow('gesperrt');
    expect(state.settings).toEqual({ experimental: true, shieldParked: null });
  });
});
