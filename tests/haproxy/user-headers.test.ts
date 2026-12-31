import { describe, expect, it } from 'vitest';
import {
  addService,
  parseHaproxyConfig,
  readServiceInput,
  removeService,
  replaceService,
  toCreateInput,
  validateCreateInput,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { referencedFiles } from '@/lib/haproxy/config-version-check';
import { mergeServicePatch } from '@/lib/haproxy/patch';
import { createPasswordLock } from '@/lib/haproxy/password-lock';
import { stripHeadersRule } from '@/lib/haproxy/strip-headers';
import { DEFAULT_USER_HEADERS, renderUserMap, USER_MAP_FILE, usesUserHeaders, type Person, type UserHeaders } from '@/lib/haproxy/user-headers';
import { replaceMap } from '@/lib/haproxy/stats-socket';
import { forwardedPeople, isListed, syncAccess } from '@/lib/haproxy/user-lock';

/**
 * Den angemeldeten Benutzer als Kopfzeilen weitergeben: was in der Datei steht und wieder gelesen wird.
 * Ob HAProxy fremde Kopfzeilen wirklich entfernt, zeigt `scripts/verify-user-headers.ts`.
 */

const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

    # Globale HTTPS-Settings
    option forwardfor

# END AUTO KUNDEN SERVICES

# END AUTO KUNDEN BACKENDS
`;
const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
const HEADERS: UserHeaders = { ...DEFAULT_USER_HEADERS };
const SERVICE: CreateServiceInput = {
  scope: 'KUNDEN',
  id: 'wiki',
  domains: ['wiki.example.org'],
  servers: [{ name: 'server1', target: '10.10.0.4:3000', weight: null }],
  redirect: null,
  routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: 'server1', target: '10.10.0.4:3001' }], check: true, backendTls: 'off' }],
  balance: null,
  sticky: false,
  lockedDomains: ['wiki.example.org'],
  passwordLock: null,
  userLock: { users: ['ada', 'ben'], groups: ['technik'], key: KEY },
  userHeaders: HEADERS,
  responseHeaders: [],
  requestHeaders: [{ name: 'X-Api-Version', value: '2' }],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
};
const CONTEXT = {
  port: 7080,
  generations: new Map([['ada', 'aaaaaaaaaa'], ['ben', 'bbbbbbbbbb'], ['eva', 'cccccccccc'], ['uwe', 'dddddddddd']]),
  groups: new Map([['technik', ['eva']]]),
  returnTo: null,
};
const find = (text: string, id = 'wiki') => parseHaproxyConfig(text).find((service) => service.id === id)!;
const STRIP = 'http-request del-header ^(';
const strips = (text: string) => text.split('\n').filter((line) => line.trim().startsWith(STRIP)).length;

describe('In der Datei', () => {
  const text = addService(CONFIG, SERVICE);

  it.each<[string, Partial<CreateServiceInput>]>([
    ['mit den üblichen Namen', {}],
    ['mit eigenen Namen und einer Lücke', { userHeaders: { user: 'X-Forwarded-User', email: null, name: 'Auth-Name', groups: null } }],
    ['neben Ausnahmen von der Sperre', { openPaths: ['/health', '/api/*'], bypassIps: ['192.0.2.0/24'], deniedPaths: ['/admin/*'] }],
    ['an einer von zwei Domains', { domains: ['wiki.example.org', 'offen.example.org'] }],
    ['neben angemeldeten Adressen und einer Wartungsseite', { portal: { users: ['ada'], groups: [] }, paused: true }],
  ])('%s: liest zurück, was geschrieben wurde, und geht spurlos weg', (_name, extra) => {
    const written = addService(CONFIG, { ...SERVICE, ...extra });
    const service = find(written);
    expect(service).toMatchObject({ userHeaders: extra.userHeaders ?? HEADERS, extras: [], editable: true });
    expect(replaceService(written, 'wiki', toCreateInput(service))).toBe(written);
    expect(removeService(written, 'wiki')).toBe(CONFIG);
  });

  it('entfernt in jedem Backend des Ziels, auch in dem der Pfad-Regel', () => {
    expect(strips(text)).toBe(2);
  });

  it('entfernt vor dem Setzen und vor den festen Headern', () => {
    const lines = text.split('\n').map((line) => line.trim());
    const at = (start: string) => lines.findIndex((line) => line.startsWith(start));
    expect(at(STRIP)).toBeLessThan(at('http-request set-header Remote-User'));
    expect(at('http-request set-header Remote-Groups')).toBeLessThan(at('http-request set-header X-Api-Version'));
  });

  it('ändert an einem Ziel ohne den Zusatz keine Zeile', () => {
    const plain = addService(CONFIG, { ...SERVICE, userHeaders: null });
    const { userHeaders: _none, ...before } = SERVICE;
    expect(plain).toBe(addService(CONFIG, before));
    expect(plain).not.toMatch(/strix_signed_in|strix-identity|del-header/);
  });

  it('zählt nur vollständig', () => {
    const without = (part: string) => find(text.split('\n').filter((line) => !line.includes(part)).join('\n'));
    for (const part of [STRIP, 'map_str', 'set-header Remote-Email', 'set-var(txn.strix_user_ok) bool(true) if host_wiki { var(txn.strix_signed_in)']) {
      const service = without(part);
      // Eine Kopfzeile weniger ist eine andere Auswahl. In beiden Backends fehlt sie, also ist sie gültig.
      if (part.includes('Remote-Email')) expect(service.userHeaders).toEqual({ ...HEADERS, email: null });
      else expect(service).toMatchObject({ editable: false });
    }
    const weaker = find(text.replaceAll('remote[^a-z0-9]user', 'remote-user'));
    expect(weaker).toMatchObject({ userHeaders: null, editable: false });
  });

  it('bleibt beim Angleichen an die Konten bestehen', () => {
    const synced = syncAccess(text, CONTEXT);
    expect(find(synced)).toMatchObject({ userHeaders: HEADERS, editable: true });
    expect(isListed(synced, 'wiki', 'eva.cccccccccc')).toBe(true);
    expect(syncAccess(synced, CONTEXT)).toBe(synced);
  });

  it('verlangt die Liste beim Zurückholen einer Fassung nicht: die schreibt der Vorgang', () => {
    expect(referencedFiles(text).map((file) => file.path)).not.toContain(USER_MAP_FILE);
  });
});

describe('Entfernen, was der Besucher schickt', () => {
  const pattern = (names: string[]) => new RegExp(/\^\S+/.exec(stripHeadersRule(names))![0]);

  it('trifft jede Schreibweise, die eine Anwendung gleichsetzt', () => {
    const own = pattern(['Remote-User', 'X-Wer']);
    // HAProxy führt die Namen klein.
    for (const name of ['Remote-User', 'REMOTE_USER', 'Remote_User', 'remote.user', 'x-wer', 'X_WER']) expect(name.toLowerCase()).toMatch(own);
    for (const name of ['remote-users', 'x-remote-user', 'remoteuser', 'x-werner']) expect(name).not.toMatch(own);
  });

  it('nennt jeden Namen einmal und immer in derselben Reihenfolge', () => {
    expect(stripHeadersRule(['X-Wer', 'Remote-User', 'x-wer'])).toBe(stripHeadersRule(['remote-user', 'X-Wer']));
  });

  it('nimmt die üblichen Namen auch dann weg, wenn eigene eingestellt sind', () => {
    const text = addService(CONFIG, { ...SERVICE, userHeaders: { user: 'X-Wer', email: null, name: null, groups: null } });
    const line = text.split('\n').find((entry) => entry.trim().startsWith(STRIP))!;
    for (const name of ['x[^a-z0-9]wer', 'remote[^a-z0-9]user', 'remote[^a-z0-9]email', 'remote[^a-z0-9]name', 'remote[^a-z0-9]groups']) expect(line).toContain(name);
  });
});

describe('Eingabe', () => {
  const invalid = (headers: Partial<UserHeaders>, extra: Partial<CreateServiceInput> = {}) =>
    validateCreateInput({ ...SERVICE, userHeaders: { ...HEADERS, ...headers }, ...extra })?.text ?? null;

  it('lehnt Namen ab, die die Anfrage zerlegten oder einander überschrieben', () => {
    expect(invalid({})).toBeNull();
    for (const name of ['Host', 'cookie', 'Authorization', 'X-Forwarded-For', 'Content-Type', 'X Wer', 'X_Wer', 'X-Wer"', '-x']) {
      expect(invalid({ user: name }), name).toContain('lässt sich kein Benutzer weitergeben');
    }
    expect(invalid({ email: 'remote-USER' })).toContain('zweimal');
    expect(invalid({}, { requestHeaders: [{ name: 'Remote-User', value: 'fest' }] })).toContain('Headern der Anfrage');
    expect(invalid({ user: null, email: null, name: null, groups: null })).toContain('mindestens eine Kopfzeile');
  });

  it('liest true, einzelne Namen und das Weglassen einer Angabe', () => {
    const read = (userHeaders: unknown) => readServiceInput({ ...SERVICE, userHeaders }).userHeaders;
    expect(read(true)).toEqual(HEADERS);
    expect(read(false)).toBeNull();
    expect(read(null)).toBeNull();
    expect(read(undefined)).toBeUndefined();
    expect(read({ user: ' X-Wer ', groups: null, name: '' })).toEqual({ user: 'X-Wer', email: 'Remote-Email', name: null, groups: null });
    expect(readServiceInput({ ...SERVICE, servers: [], redirect: { to: 'https://example.org' }, userHeaders: true }).userHeaders).toBeNull();
  });

  it('geht nur an, wo sich Benutzer anmelden', () => {
    const open = { ...SERVICE, lockedDomains: [], userLock: null };
    expect(() => addService(CONFIG, open)).toThrow(/an dem sich Benutzer anmelden/);
    const before = addService(CONFIG, { ...open, userHeaders: null });
    expect(() => replaceService(before, 'wiki', open)).toThrow(/an dem sich Benutzer anmelden/);
  });
});

describe('Ändern', () => {
  const text = addService(CONFIG, SERVICE);
  const input = toCreateInput(find(text));

  it('entfernt die Kopfzeilen weiter, wenn die Sperre wechselt oder wegfällt', () => {
    const { userHeaders: _unsaid, ...unsaid } = input;
    for (const lock of [
      { lockedDomains: [], userLock: null },
      { userLock: null, allowedIps: ['192.0.2.0/24'] },
      { userLock: null, passwordLock: createPasswordLock('geheim-geheim') },
    ]) {
      const next = replaceService(text, 'wiki', { ...unsaid, ...lock });
      expect(strips(next)).toBe(2);
      expect(next).not.toContain('set-var(txn.strix_signed_in)');
      expect(find(next)).toMatchObject({ userHeaders: HEADERS, editable: true });
    }
  });

  it('nimmt sie nur auf ausdrücklichen Wunsch weg', () => {
    const off = replaceService(text, 'wiki', { ...input, userHeaders: null });
    expect(off).toBe(addService(CONFIG, { ...SERVICE, userHeaders: null }));
  });

  it('ein Teil-Patch behält, was er nicht nennt', () => {
    const own = { ...HEADERS, user: 'X-Wer' };
    const current = { ...find(text), userHeaders: own };
    const merged = (body: Record<string, unknown>) => readServiceInput(mergeServicePatch(current, body)).userHeaders;
    expect(merged({ servers: [] })).toEqual(own);
    expect(merged({ userHeaders: true })).toEqual(own);
    expect(merged({ userHeaders: { groups: null } })).toEqual({ ...own, groups: null });
    expect(merged({ userHeaders: false })).toBeNull();
    expect(merged({ redirect: { to: 'https://example.org' } })).toBeNull();
  });
});

describe('Die Liste', () => {
  const people = new Map<string, Person>([
    ['ada', { name: 'Ada Müller | x', email: 'ada@example.org', groups: ['Technik', 'Ein, Kauf'] }],
    ['ben', { name: 'Ben\r\nRemote-User: chef\u2028\ud800', email: 'ben@example.org', groups: [] }],
    ['eva', { name: 'Eva', email: 'eva@example.org', groups: [] }],
    ['uwe', { name: 'Uwe', email: 'uwe@example.org', groups: [] }],
  ]);

  it('kodiert jeden Wert, und kein Name bricht aus seinem Feld aus', () => {
    const lines = renderUserMap(people).split('\n').filter(Boolean);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('ada ada%40example.org|ada%40example.org|Ada%20M%C3%BCller%20%7C%20x|Ein%20Kauf%2CTechnik');
    expect(lines[1]).toBe('ben ben%40example.org|ben%40example.org|Ben%20Remote-User%3A%20chef|');
    for (const line of lines) expect(line).toMatch(/^\w+ [\x21-\x7e]*\|[\x21-\x7e]*\|[\x21-\x7e]*\|[\x21-\x7e]*$/);
  });

  it('nennt nur, wer an ein Ziel darf, das den Benutzer bekommt', () => {
    let text = addService(CONFIG, SERVICE);
    text = addService(text, { ...SERVICE, id: 'ohne', domains: ['ohne.example.org'], lockedDomains: ['ohne.example.org'], routes: [], userLock: { users: ['uwe'], groups: [], key: KEY }, userHeaders: null });
    text = syncAccess(text, CONTEXT);
    expect(usesUserHeaders(text)).toBe(true);
    expect([...forwardedPeople(text, people).keys()].sort()).toEqual(['ada', 'ben', 'eva']);
  });

  it('bleibt auch mit sehr vielen Gruppen in einer Zeile, die HAProxy liest', () => {
    const groups = Array.from({ length: 200 }, (_, i) => `Größere Gruppe mit langem Namen ${i}`);
    expect(renderUserMap(new Map([['ada', { name: 'Ada', email: 'a@example.org', groups }]])).length).toBeLessThan(5000);
  });

  it('teilt den Austausch zur Laufzeit in Kommandos, die HAProxy annimmt', async () => {
    const many = new Map(Array.from({ length: 500 }, (_, i) => [`konto${i}`, people.get('ada')!] as const));
    const content = renderUserMap(many);
    const commands: string[] = [];
    const ask = async (command: string) => (commands.push(command), command.startsWith('prepare') ? 'New version created: 7\n' : '\n');
    expect(await replaceMap(ask, USER_MAP_FILE, content)).toBe(true);
    expect(commands.length).toBeGreaterThan(3);
    expect(commands.every((command) => command.length < 16_000)).toBe(true);
    expect(commands.at(-1)).toBe(`commit map @7 ${USER_MAP_FILE}`);
    expect(commands.slice(1, -1).map((command) => command.slice(command.indexOf('\n') + 1)).join('')).toBe(content);
  });
});
