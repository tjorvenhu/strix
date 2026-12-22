import { describe, expect, it } from 'vitest';
import {
  addService,
  parseGlobalSettings,
  parseHaproxyConfig,
  readServiceInput,
  removeService,
  replaceService,
  toCreateInput,
  validateCreateInput,
  withoutLockSecret,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { ACCESS_BACKEND, ACCESS_MARKER, INHERIT_USERS, syncAccess, usersInConfig, usesUserLock } from '@/lib/haproxy/user-lock';
import { readServiceRequest } from '@/lib/haproxy/password-lock';
import { maskSecrets } from '@/lib/haproxy/config-secrets';

/**
 * Ziele, die nur bestimmte Benutzer erreichen: was in der Datei steht und wieder gelesen wird.
 * Ob HAProxy den Cookie so prüft, wie Strix ihn ausstellt, zeigt `scripts/verify-access.ts`.
 */

const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

    # Globale HTTPS-Settings
    option forwardfor

# END AUTO INTERN SERVICES

# END AUTO KUNDEN SERVICES

# ============================================================

# END AUTO INTERN BACKENDS

# END AUTO KUNDEN BACKENDS
`;

const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
const OTHER_KEY = Buffer.from('fedcba9876543210fedcba9876543210').toString('base64');

const SERVICE: CreateServiceInput = {
  scope: 'KUNDEN',
  id: 'fotos',
  domains: ['fotos.example.org'],
  servers: [{ name: 'web', target: '10.10.0.4:3000', weight: null }],
  redirect: null,
  routes: [],
  balance: null,
  sticky: false,
  lockedDomains: ['fotos.example.org'],
  passwordLock: null,
  userLock: { users: ['ada', 'ben'], key: KEY },
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: true,
  backendTls: 'off',
};
const context = (entries: [string, string][]) => ({ port: 7080, generations: new Map(entries) });
const BOTH = context([['ada', 'aaaaaaaaaa'], ['ben', 'bbbbbbbbbb']]);
const find = (text: string, id = 'fotos') => parseHaproxyConfig(text).find((service) => service.id === id)!;

describe('Nur bestimmte Benutzer', () => {
  const locked = syncAccess(addService(CONFIG, SERVICE), BOTH);

  it('liest zurück, was geschrieben wurde, und braucht keine Admin-IPs', () => {
    const service = find(locked);
    expect(service.userLock).toEqual({ users: ['ada', 'ben'], key: KEY });
    expect(service.lockedDomains).toEqual(SERVICE.lockedDomains);
    expect(service.passwordLock).toBeNull();
    expect(service.extras).toEqual([]);
    expect(service.editable).toBe(true);
    expect(toCreateInput(service).userLock).toEqual(SERVICE.userLock);
    expect(parseGlobalSettings(locked).lockedServices).toEqual([]);
  });

  it('geht beim Entfernen spurlos weg', () => {
    expect(syncAccess(removeService(locked, 'fotos'), BOTH)).toBe(CONFIG);
  });

  it('sperrt einzelne Domains', () => {
    const text = addService(CONFIG, { ...SERVICE, domains: ['fotos.example.org', 'offen.example.org'] });
    const service = find(text);
    expect(service.lockedDomains).toEqual(['fotos.example.org']);
    expect(service.editable).toBe(true);
    expect(removeService(text, 'fotos')).toBe(CONFIG);
  });

  it('zählt nur vollständig: fehlt eine Zeile, ist es keine Sperre von Strix', () => {
    const line = locked.split('\n').find((text) => text.includes('status 401'))!;
    const broken = find(locked.replace(`${line}\n`, ''));
    expect(broken.userLock).toBeNull();
    expect(broken.editable).toBe(false);
  });

  it('nimmt je Datei einen Schlüssel und behält ihn', () => {
    const second = addService(locked, { ...SERVICE, id: 'wiki', domains: ['wiki.example.org'], lockedDomains: ['wiki.example.org'], userLock: { users: ['ada'], key: OTHER_KEY } });
    expect(find(second, 'wiki').userLock?.key).toBe(KEY);
    const changed = replaceService(second, 'wiki', { ...toCreateInput(find(second, 'wiki')), userLock: { users: ['ben'], key: '' } });
    expect(find(changed, 'wiki').userLock).toEqual({ users: ['ben'], key: KEY });
    expect(() => addService(CONFIG, { ...SERVICE, userLock: { users: ['ada'], key: '' } })).toThrow();
  });

  it('bleibt, wenn ein Aufrufer das Feld nicht kennt, und wechselt die Art', () => {
    expect(find(replaceService(locked, 'fotos', { ...SERVICE, userLock: INHERIT_USERS })).userLock?.users).toEqual(['ada', 'ben']);
    const open = syncAccess(replaceService(locked, 'fotos', { ...SERVICE, lockedDomains: [], userLock: null }), BOTH);
    expect(open).not.toContain('strix_user');
    expect(open).not.toContain(ACCESS_BACKEND);
  });

  it('gibt den Schlüssel nicht heraus', () => {
    expect(JSON.stringify(withoutLockSecret(find(locked)))).not.toContain(KEY);
    expect(locked.split('\n').map(maskSecrets).join('\n')).not.toContain(KEY);
  });
});

describe('Angleichen an die Konten', () => {
  const locked = syncAccess(addService(CONFIG, SERVICE), BOTH);

  it('schreibt das Backend der Anmeldung einmal und ändert beim zweiten Mal nichts', () => {
    expect(locked.split(ACCESS_MARKER)).toHaveLength(2);
    expect(locked).toContain('server strix 127.0.0.1:7080');
    expect(syncAccess(locked, BOTH)).toBe(locked);
    expect(usersInConfig(locked)).toEqual(['ada', 'ben']);
  });

  it('trägt einen neuen Stand ein und nimmt entfernte Konten heraus', () => {
    const next = syncAccess(locked, context([['ada', 'cccccccccc']]));
    expect(next).toContain('-m str -- ada.cccccccccc }');
    expect(next).not.toContain('bbbbbbbbbb');
    expect(find(next).userLock?.users).toEqual(['ada']);
  });

  it('lässt niemanden durch, wenn kein Konto übrig ist, und bleibt eine Sperre', () => {
    const next = syncAccess(locked, context([]));
    expect(next).toContain('-m str -- | }');
    expect(usesUserLock(next)).toBe(true);
    expect(find(next).userLock?.users).toEqual([]);
    expect(find(next).lockedDomains).toEqual(['fotos.example.org']);
  });
});

describe('Eingabe', () => {
  const body = { ...SERVICE, userLock: undefined, passwordLock: undefined };

  it('nimmt Benutzer als Liste, auch ohne das Feld der Passwortsperre', () => {
    const input = readServiceInput({ ...body, lockUsers: ['ada', 'ada'] });
    expect(input.userLock).toEqual({ users: ['ada'], key: '' });
    expect(validateCreateInput(input)).toBeNull();
    expect(readServiceInput(body).userLock).toBe(INHERIT_USERS);
    expect(readServiceInput({ ...body, lockUsers: [], passwordLock: null }).userLock).toBeNull();
  });

  it('setzt im Aufruf einen frischen Schlüssel', async () => {
    const input = await readServiceRequest({ ...body, lockUsers: ['ada'] });
    const lock = ('error' in input ? null : ('input' in input ? (input as { input: CreateServiceInput }).input : input)?.userLock) as { key: string };
    expect(lock.key).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  });

  it('lehnt beides zugleich und fremde Zeichen ab', () => {
    expect(validateCreateInput({ ...SERVICE, passwordLock: 'unchanged' })).not.toBeNull();
    expect(validateCreateInput({ ...SERVICE, userLock: { users: ['a } if TRUE'], key: KEY } })).not.toBeNull();
    expect(validateCreateInput({ ...SERVICE, userLock: { users: [], key: KEY } })).not.toBeNull();
  });
});
