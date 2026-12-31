import { describe, expect, it } from 'vitest';
import {
  addService,

  parseHaproxyConfig,
  readServiceInput,
  removeService,
  replaceService,
  toCreateInput,
  validateCreateInput,
  withoutLockSecret,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { ACCESS_BACKEND, ACCESS_MARKER, INHERIT_USERS, isListed, syncAccess, usersInConfig, usesUserLock } from '@/lib/haproxy/user-lock';
import { deniedPathTest, isOpenPath, NO_EXCEPTIONS } from '@/lib/haproxy/lock-exceptions';
import { mergeServicePatch } from '@/lib/haproxy/patch';
import { readServiceRequest } from '@/lib/haproxy/password-lock';
import { PATH_CASES, PATH_EXCEPTIONS } from '../helpers/lock-paths';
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
  userLock: { users: ['ada', 'ben'], groups: [], key: KEY },
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: true,
  backendTls: 'off',
};
const context = (entries: [string, string][]) => ({ port: 7080, generations: new Map(entries), groups: new Map<string, string[]>(), returnTo: null });
const BOTH = context([['ada', 'aaaaaaaaaa'], ['ben', 'bbbbbbbbbb']]);
const find = (text: string, id = 'fotos') => parseHaproxyConfig(text).find((service) => service.id === id)!;

describe('Nur bestimmte Benutzer', () => {
  const locked = syncAccess(addService(CONFIG, SERVICE), BOTH);

  it('liest zurück, was geschrieben wurde, und braucht keine Adressen', () => {
    const service = find(locked);
    expect(service.userLock).toEqual({ users: ['ada', 'ben'], groups: [], key: KEY });
    expect(service.lockedDomains).toEqual(SERVICE.lockedDomains);
    expect(service.passwordLock).toBeNull();
    expect(service.extras).toEqual([]);
    expect(service.editable).toBe(true);
    expect(toCreateInput(service).userLock).toEqual(SERVICE.userLock);
    expect(service.allowedIps).toEqual([]);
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
    const second = addService(locked, { ...SERVICE, id: 'wiki', domains: ['wiki.example.org'], lockedDomains: ['wiki.example.org'], userLock: { users: ['ada'], groups: [], key: OTHER_KEY } });
    expect(find(second, 'wiki').userLock?.key).toBe(KEY);
    const changed = replaceService(second, 'wiki', { ...toCreateInput(find(second, 'wiki')), userLock: { users: ['ben'], groups: [], key: '' } });
    expect(find(changed, 'wiki').userLock).toEqual({ users: ['ben'], groups: [], key: KEY });
    expect(() => addService(CONFIG, { ...SERVICE, userLock: { users: ['ada'], groups: [], key: '' } })).toThrow();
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

describe('Ausnahmen', () => {
  const EXCEPTIONS = { openPaths: ['/health', '/api/*'], bypassIps: ['192.0.2.0/24', '2001:db8::/32'], deniedPaths: ['/admin/*', '/server.status'] };
  const text = syncAccess(addService(CONFIG, { ...SERVICE, ...EXCEPTIONS }), BOTH);

  it('liest zurück, was geschrieben wurde, und geht spurlos weg', () => {
    expect(find(text)).toMatchObject({ ...EXCEPTIONS, userLock: SERVICE.userLock, extras: [], editable: true });
    expect(toCreateInput(find(text))).toMatchObject(EXCEPTIONS);
    expect(syncAccess(replaceService(text, 'fotos', toCreateInput(find(text))), BOTH)).toBe(text);
    expect(syncAccess(removeService(text, 'fotos'), BOTH)).toBe(CONFIG);
  });

  it('liest jede Art einzeln und auch an einzelnen Domains', () => {
    for (const [field, list] of Object.entries(EXCEPTIONS)) {
      const one = { ...NO_EXCEPTIONS, [field]: list };
      expect(find(addService(CONFIG, { ...SERVICE, domains: ['fotos.example.org', 'offen.example.org'], ...one }))).toMatchObject({ ...one, editable: true });
    }
  });

  it('prüft in der Reihenfolge Adresse, gesperrt, offen, Anmeldung', () => {
    const at = (part: string) => text.split('\n').findIndex((line) => line.includes(part));
    const order = [at('{ src 192.0.2.0/24'), at('deny_status 403'), at('-m str -- /health'), at('-m beg -- /api/'), at('req.cook(strix_user)'), at('status 302')];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
  });

  it('schreibt ohne Ausnahmen, was früher dastand', () => {
    expect(addService(CONFIG, { ...SERVICE, ...NO_EXCEPTIONS })).toBe(addService(CONFIG, SERVICE));
    expect(find(addService(CONFIG, SERVICE))).toMatchObject(NO_EXCEPTIONS);
  });

  it('ist nur noch lesbar, wenn eine Zeile fehlt oder anders ist', () => {
    const denies = text.split('\n').filter((line) => line.includes('deny_status 403'));
    expect(denies).toHaveLength(3);
    for (const line of denies) {
      expect(find(text.replace(line, line.replace(/ -- (\S+)/, ' -- $1x'))).editable, line).toBe(false);
      expect(find(text.replace(`${line}\n`, '')).editable, line).toBe(false);
    }
    expect(find(text.replace('!{ path -m reg -i -- [', '!{ path -m reg -- [')).editable).toBe(false);
    expect(find(text.replace('{ src 192.0.2.0/24', '{ src -f /etc/liste')).editable).toBe(false);
  });

  it('behält, was ein Aufrufer nicht nennt', () => {
    expect(find(replaceService(text, 'fotos', { ...SERVICE, openPaths: [] }))).toMatchObject({ ...EXCEPTIONS, openPaths: [] });
    expect(readServiceInput({ ...SERVICE, openPaths: undefined })).not.toHaveProperty('openPaths');
    expect(readServiceInput({ ...SERVICE, openPaths: null, bypassIps: [' 10.0.0.1 ', ''], deniedPaths: ['/admin/', '/admin'] })).toMatchObject({
      openPaths: [], bypassIps: ['10.0.0.1'], deniedPaths: ['/admin'],
    });
  });

  it('bringt lange Listen auf mehrere Zeilen', () => {
    const many = {
      openPaths: Array.from({ length: 50 }, (_, i) => `/offen/${i}/*`),
      bypassIps: Array.from({ length: 90 }, (_, i) => `10.0.${i}.0/24`),
      deniedPaths: Array.from({ length: 50 }, (_, i) => `/zu/${i}`),
    };
    const long = addService(CONFIG, { ...SERVICE, ...many });
    expect(Math.max(...long.split('\n').map((line) => line.trim().split(/\s+/).length))).toBeLessThanOrEqual(64);
    expect(find(long)).toMatchObject({ ...many, editable: true });
  });

  it('lehnt ab, was kein Pfad ist oder zu viel öffnet', () => {
    const invalid = (patch: Partial<CreateServiceInput>) => validateCreateInput({ ...SERVICE, ...patch });
    for (const path of ['/*', 'api', '/api*', '/a/*/b', '/a b', '/a//b', '/a/../b', '/./a', '/a#b', '/a?b', '/a%2fb', '/a{', '/a)', '/a|b', '/.strix/anmelden', '/.STRIX/*']) {
      expect(invalid({ openPaths: [path] }), path).not.toBeNull();
      expect(invalid({ deniedPaths: [path] }), path).not.toBeNull();
    }
    expect(invalid({ openPaths: ['/a'], deniedPaths: ['/a'] })).not.toBeNull();
    expect(invalid({ bypassIps: ['10.0.0.256'] })).not.toBeNull();
    expect(invalid({ openPaths: ['/', '/.well-known/x', '/a.b/c+d/*'], deniedPaths: ['/b'] })).toBeNull();
  });
});

/** Dieselben Fälle schickt `scripts/verify-access.ts` an ein echtes HAProxy. */
describe('Welche Pfade offen und gesperrt sind', () => {
  it.each(PATH_CASES)('$path: $expected', ({ path, expected }) => {
    const denied = deniedPathTest(PATH_EXCEPTIONS.deniedPaths)(path);
    expect(denied ? 'denied' : isOpenPath(path, PATH_EXCEPTIONS.openPaths) ? 'open' : 'login').toBe(expected);
  });

  it('ohne gesperrte Pfade führt kein Umweg an der Anmeldung vorbei', () => {
    const open = PATH_CASES.filter(({ path }) => isOpenPath(path, ['/health', '/api/*', '/v1.0/*'])).map(({ path }) => path);
    // `/api/intern` liegt unter `/api/` und ist ohne eigene Sperre offen.
    expect(open).toEqual([...PATH_CASES.filter(({ expected }) => expected === 'open').map(({ path }) => path), '/api/intern/x', '/api/%69ntern/x', '/api/intern']);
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
    expect(input.userLock).toEqual({ users: ['ada'], groups: [], key: '' });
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
    expect(validateCreateInput({ ...SERVICE, userLock: { users: ['a } if TRUE'], groups: [], key: KEY } })).not.toBeNull();
    expect(validateCreateInput({ ...SERVICE, userLock: { users: [], groups: [], key: KEY } })).not.toBeNull();
  });
});

describe('Benutzergruppen', () => {
  const GROUPED: CreateServiceInput = { ...SERVICE, userLock: { users: ['ada'], groups: ['technik', 'leer'], key: KEY } };
  const crowd = Array.from({ length: 100 }, (_, i) => `m${i}`);
  const everyone = {
    port: 7080,
    generations: new Map([['ada', 'aaaaaaaaaa'], ...crowd.map((id) => [id, 'bbbbbbbbbb'] as const)]),
    groups: new Map<string, string[]>([['technik', crowd], ['leer', []]]),
    returnTo: null,
  };
  const text = syncAccess(addService(CONFIG, GROUPED), everyone);

  it('stehen mit ihren Mitgliedern da und werden als Gruppe gelesen', () => {
    expect(find(text).userLock).toEqual(GROUPED.userLock);
    expect(find(text).editable).toBe(true);
    expect(syncAccess(text, everyone)).toBe(text);
    expect(syncAccess(replaceService(text, 'fotos', toCreateInput(find(text))), everyone)).toBe(text);
    expect(syncAccess(removeService(text, 'fotos'), everyone)).toBe(CONFIG);
    expect(Math.max(...text.split('\n').map((line) => line.trim().split(/\s+/).length))).toBeLessThanOrEqual(64);
    expect(isListed(text, 'fotos', 'm99.bbbbbbbbbb')).toBe(true);
    expect(isListed(text, 'fotos', 'm99.cccccccccc')).toBe(false);
    expect(isListed(text, 'wiki', 'm99.bbbbbbbbbb')).toBe(false);
  });

  it('verlieren, wer sie verlässt, und gehen mit der letzten Gruppe zu', () => {
    const smaller = syncAccess(text, { ...everyone, groups: new Map([['technik', ['m1']], ['leer', []]]) });
    expect(smaller).toContain('|technik m1.bbbbbbbbbb }');
    expect(smaller).not.toContain('m2.');
    const none = syncAccess(syncAccess(addService(CONFIG, { ...GROUPED, userLock: { users: [], groups: ['technik'], key: KEY } }), everyone), { ...everyone, groups: new Map() });
    expect(find(none).userLock).toEqual({ users: [], groups: [], key: KEY });
    expect(none).toContain('-m str -- | }');
  });

  it('bleiben, wenn ein Aufrufer nur die Benutzer nennt', () => {
    const merged = readServiceInput(mergeServicePatch(find(text), { lockUsers: ['m1'] }));
    expect(merged.userLock).toMatchObject({ users: ['m1'], groups: ['technik', 'leer'] });
    expect(readServiceInput(mergeServicePatch(find(text), { lockUsers: null, lockGroups: [] })).userLock).toBeNull();
  });
});

describe('Rückkehr vom Anbieter', () => {
  const to = (needed: boolean) => ({ ...BOTH, returnTo: { host: 'strix.example.org', needed } });

  it('steht vor allen Regeln, und nur, solange sie jemand braucht', () => {
    const text = syncAccess(addService(CONFIG, SERVICE), to(false));
    const lines = text.split('\n').map((line) => line.trim());
    const at = 'if { req.hdr(host),host_only -i strix.example.org } { path /.strix/rueckkehr }';
    expect(lines.indexOf(`http-request allow ${at}`)).toBeLessThan(lines.findIndex((line) => /^(http-request|acl)/.test(line) && !line.includes('allow')));
    expect(text).toContain(`use_backend ${ACCESS_BACKEND} ${at}`);
    expect(find(text).editable).toBe(true);
    expect(syncAccess(text, to(false))).toBe(text);
    expect(syncAccess(text, BOTH)).toBe(syncAccess(addService(CONFIG, SERVICE), BOTH));
    expect(syncAccess(removeService(text, 'fotos'), to(false))).toBe(CONFIG);
    // Ohne Ziel mit Benutzersperre reicht die Oberfläche selbst, außer die Rückkehr liegt woanders.
    expect(syncAccess(CONFIG, to(false))).toBe(CONFIG);
    const elsewhere = syncAccess(CONFIG, to(true));
    expect(elsewhere).toContain('set-path /api/access/return');
    expect(syncAccess(elsewhere, to(false))).toBe(CONFIG);
  });

  it('ändert ohne Anbieter nichts an einer bestehenden Datei', () => {
    expect(syncAccess(addService(CONFIG, SERVICE), BOTH)).not.toMatch(/rueckkehr|access\/return/);
  });
});
