import { EXPERIMENTAL_FEATURES } from '@/lib/haproxy/experimental-features';
import { createHash, createHmac } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  addScope,
  addService,
  HaproxyConfigError,
  parseGlobalSettings,
  parseHaproxyConfig,
  readGlobalSettingsPatch,
  removeService,
  settleAdminIps,
  syncShield,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import {
  BOT_LINE,
  DEFAULT_SHIELD,
  guessShield,
  parseShield,
  PROBE_PATTERNS,
  readShieldInput,
  SHIELD_MARKER,
  shieldLines,
  shieldOutdated,
  validateShield,
  type ShieldSettings,
} from '@/lib/haproxy/shield';
import { botScript, renderBotPage } from '@/lib/haproxy/bot-page';
import { clearShieldHits, parseBanTable } from '@/lib/haproxy/bans';
import { PAGE_MAX_BYTES } from '@/lib/haproxy/page-design';

const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
const context = { newKey: KEY, freeHost: 'strix.example.org' };
const BASE = renderBaseConfig({ ipv6: false, errorStatuses: [] });

const settings = (patch: Partial<ShieldSettings>): ShieldSettings => ({ ...DEFAULT_SHIELD, ...patch });
const write = (text: string, shield: ShieldSettings) => syncShield(text, { settings: shield, ...context });
const read = (text: string) => parseGlobalSettings(text).shield;

describe('Schutzregeln in haproxy.cfg', () => {
  const variants: [string, ShieldSettings][] = [
    ['nur melden', settings({ probes: 'log' })],
    ['ablehnen', settings({ probes: 'block' })],
    ['ablehnen und sperren', settings({ probes: 'block', ban: { hits: 7, duration: '24h' } })],
    ['Verhalten', settings({ guard: { logins: 10, scans: 100, duration: '1h' } })],
    ['Verhalten, nur Anmeldungen', settings({ guard: { logins: 5, scans: null, duration: '24h' } })],
    ['Sperrlisten', settings({ lists: ['spamhaus', 'tor'] })],
    ['VPN und Rechenzentren sperren', settings({ lists: ['spamhaus', 'vpn', 'hosting'] })],
    ['Tor prüfen, VPN sperren', settings({ lists: ['vpn'], checks: ['tor'], difficulty: 'easy' })],
    ['Herkunft prüfen, Bots bei Andrang', settings({ checks: ['tor', 'vpn', 'hosting'], bot: 'surge', surgeRate: 90 })],
    ['Bots bei Andrang', settings({ bot: 'surge', surgeRate: 350, difficulty: 'hard' })],
    ['Bots immer, mit Pfaden', settings({ bot: 'always', freePaths: ['/api/', '/hook'] })],
    ['Ausnahmen für Adressen', settings({ probes: 'block', freeIps: ['203.0.113.7', '10.0.0.0/8', '2001:db8::/32'] })],
    ['alles', settings({ probes: 'block', ban: { hits: 3, duration: '10m' }, bot: 'always', difficulty: 'easy', guard: { logins: null, scans: 60, duration: '10m' }, lists: ['attackers'] })],
  ];

  it.each(variants)('liest zurück, was es schreibt: %s', (_, shield) => {
    const text = write(BASE, shield);
    expect(read(text)).toEqual(shield);
    // Ein zweites Schreiben ändert nichts.
    expect(write(text, shield)).toBe(text);
  });

  it.each(variants)('hinterlässt nach dem Abschalten die Datei von vorher: %s', (_, shield) => {
    expect(write(write(BASE, shield), DEFAULT_SHIELD)).toBe(BASE);
  });

  it('behält den Schlüssel, solange geprüft wird: gelöste Aufgaben gelten weiter', () => {
    const text = write(BASE, settings({ bot: 'always' }));
    const next = syncShield(text, { settings: settings({ bot: 'surge' }), ...context, newKey: 'bmV1' });
    expect(parseShield(next, 'admin_ips')?.botKey).toBe(KEY);
  });

  it('macht aus den Admin-IPs von früher Adressen ohne Prüfung', () => {
    const shield = settings({ probes: 'block', guard: { logins: 10, scans: 100, duration: '1h' }, bot: 'always', freeIps: ['198.51.100.1'] });
    const today = write(BASE, shield);
    const state = parseShield(today, 'admin_ips')!;
    const block = (lines: string[]) => lines.map((line) => `    ${line}\n`).join('');
    const before = today
      .replace(block(shieldLines(state, false)), () => block(shieldLines(state, false, { admin: 'admin_ips' })))
      .replace(`    ${SHIELD_MARKER}`, `    # Admin-IPs\n    acl admin_ips src 192.0.2.7 10.0.0.0/8\n\n    ${SHIELD_MARKER}`);
    expect(before).toContain('if strix_caught !admin_ips');

    const merged = { ...shield, freeIps: ['198.51.100.1', '192.0.2.7', '10.0.0.0/8'] };
    expect(read(before)).toEqual(merged);
    // Jeder Vorgang stellt um, auch einer, der die Schutzregeln gar nicht meint.
    expect(settleAdminIps(syncShield(before, context))).toBe(write(BASE, merged));
  });

  it.each(variants)('erkennt die Fassung bis 0.13.1 und bringt sie mit jedem Vorgang auf die heutige: %s', (_, shield) => {
    const today = write(BASE, shield);
    const state = parseShield(today, 'admin_ips')!;
    const block = (lines: string[]) => lines.map((line) => `    ${line}\n`).join('');
    const before = today.replace(block(shieldLines(state, false)), () => block(shieldLines(state, false, { admin: null })));
    expect(before).not.toBe(today);
    expect(before).toContain('acl strix_shield_free path_beg /.well-known/');
    expect(read(before)).toEqual(shield);
    expect(shieldOutdated(before, 'admin_ips')).toBe(true);
    expect(syncShield(before, context)).toBe(today);
    expect(shieldOutdated(today, 'admin_ips')).toBe(false);
    expect(shieldOutdated(BASE, 'admin_ips')).toBe(false);
  });

  it('nimmt einen freien Pfad nur aus, wenn sich an ihm nichts auflösen lässt', () => {
    const lines = shieldLines({ ...DEFAULT_SHIELD, probes: 'block', bot: 'always', botKey: KEY, freeHost: null }, false);
    const patterns = lines
      .filter((line) => line.startsWith('acl strix_shield_unclear '))
      .map((line) => ({ twice: line.includes('url_dec,url_dec'), once: line.includes('url_dec'), pattern: line.split(' -- ')[1] }));
    const unclear = (path: string) =>
      patterns.some(({ twice, once, pattern }) => {
        const js = new RegExp(pattern.replaceAll('[[:cntrl:]]', '[\\x00-\\x1f]').replaceAll('\\\\\\\\', '\\\\'), 'i');
        const decode = (text: string) => text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
        return js.test(twice ? decode(decode(path)) : once ? decode(path) : path);
      });
    for (const path of ['/.well-known/../login', '/.well-known/%2e%2e/.env', '/.well-known/%252e%252e/x', '/.well-known/..;/x', '/.well-known/..\\x', '/.well-known/%zz/../x', '/api/sync/../../login']) {
      expect(unclear(path), path).toBe(true);
    }
    for (const path of ['/.well-known/acme-challenge/abc_-1', '/api/hook/gruppe%2Fprojekt', '/.well-known/openid-configuration', '/hook;id=1', '/a/b..c']) {
      expect(unclear(path), path).toBe(false);
    }
    expect(lines).toContain('http-request set-var(txn.strix_free) bool(true) if strix_shield_path !strix_shield_unclear');
    expect(lines).toContain('http-request set-var(txn.strix_bot_ok) bool(true) if { path_beg /api/sync/ } !strix_shield_unclear');
  });

  it('lässt bei VPN und Rechenzentren Bekannte, die Oberfläche und den Abgleich durch', () => {
    const text = write(BASE, settings({ lists: ['tor', 'hosting'], checks: ['vpn'] }));
    const at = (needle: string) => text.indexOf(needle);
    expect(at('acl strix_known src -f /etc/haproxy/strix-shield/list-known.lst')).toBeGreaterThan(-1);
    expect(at('set-var(txn.strix_home) bool(true) if { req.hdr(host),host_only -i strix.example.org }')).toBeGreaterThan(-1);
    expect(text).toContain('http-request deny deny_status 403 if strix_origin !strix_shield_free !{ var(txn.strix_home) -m bool }');
    expect(text).toContain('if strix_doubt !{ var(txn.strix_home) -m bool } !{ var(txn.strix_bot_ok) -m bool }');
    // Tor sperrt ohne diese Ausnahmen, wie bisher.
    expect(text).toContain('acl strix_listed src -f /etc/haproxy/strix-shield/list-tor.lst');
    expect(write(BASE, settings({ lists: ['tor'] }))).not.toContain('strix_home');
  });

  it('lehnt einen freien Pfad mit Anführungszeichen ab', () => {
    expect(validateShield(settings({ freePaths: ["/it's"] }))).not.toBeNull();
    expect(validateShield(settings({ freePaths: ['/a;b', '/api/hook'] }))).toBeNull();
  });

  it('rührt einen von Hand geänderten Block nicht an', () => {
    const text = write(BASE, settings({ probes: 'block' })).replace('deny_status 403 if strix_probe', 'deny_status 418 if strix_probe');
    expect(read(text)).toBeNull();
    expect(syncShield(text, context)).toBe(text);
    expect(() => write(text, settings({ probes: 'log' }))).toThrow(HaproxyConfigError);
  });

  it('lässt keine Bot-Prüfung an ein Ziel, wenn der geänderte Block sie nicht rechnet', () => {
    const target = `\nbackend app\n    ${BOT_LINE}\n    server a 10.0.0.5:80\n`;
    const change = (text: string) => `${text.replace('deny_status 403 if strix_probe', 'deny_status 418 if strix_probe')}${target}`;
    const without = change(write(BASE, settings({ probes: 'block' })));
    expect(() => syncShield(without, context)).toThrow(/Bot-Prüfung/);
    // Der Schalter für Experimentelles räumt auch dann auf und lässt jeden durch.
    expect(syncShield(without, { ...context, features: [] })).toContain('http-request set-var(txn.strix_bot_ok) bool(true)');
    // Rechnet der Block sie schon, bleibt er wie immer stehen.
    const computed = change(write(BASE, settings({ probes: 'block', bot: 'always' })));
    expect(syncShield(computed, context)).toBe(computed);
  });

  it('ersetzt ihn nur auf ausdrücklichen Wunsch, und der Schlüssel bleibt', () => {
    const shield = settings({ probes: 'block', ban: { hits: 4, duration: '10m' }, bot: 'always' });
    const text = write(BASE, shield).replace('deny_status 403 if strix_probe', 'deny_status 418 if strix_probe');
    expect(guessShield(text)).toMatchObject({ ban: { hits: 4, duration: '10m' }, bot: 'always', botKey: KEY });
    const next = syncShield(text, { settings: shield, replace: true, newKey: 'bmV1' });
    expect(read(next)).toEqual(shield);
    expect(next).not.toContain('418');
    expect(parseShield(next, 'admin_ips')?.botKey).toBe(KEY);
  });

  it('nimmt einer eigenen Regel den Zähler sc0 nicht weg', () => {
    const own = BASE.replace(/( {4}http-request set-header X-Real-IP)/, '    http-request track-sc0 src table mine\n$1');
    expect(() => write(own, settings({ probes: 'block', ban: { hits: 3, duration: '1h' } }))).toThrow(/track-sc0/);
    expect(() => write(own, settings({ probes: 'block' }))).not.toThrow();
  });
});

describe('Experimentelles ist ausgeschaltet', () => {
  const everything = settings({
    probes: 'block',
    ban: { hits: 3, duration: '10m' },
    guard: { logins: 10, scans: 100, duration: '1h' },
    lists: ['spamhaus'],
    bot: 'always',
  });

  it('lässt nichts davon in der Datei', () => {
    expect(syncShield(write(BASE, everything), { ...context, features: [] })).toBe(BASE);
  });

  it('nimmt auch einen Wunsch nicht an, der danach kommt', () => {
    expect(syncShield(BASE, { settings: everything, ...context, features: [] })).toBe(BASE);
  });

  it('lässt an Zielen mit Bot-Prüfung jeden durch, ohne ihre Zeile anzufassen', () => {
    const text = BASE.replace(/\n*$/, `\n\nbackend laden\n    ${BOT_LINE}\n    server a 127.0.0.1:1\n`);
    const paused = syncShield(write(text, everything), { ...context, features: [] });
    expect(paused).toContain(BOT_LINE);
    expect(paused).toContain('http-request set-var(txn.strix_bot_ok) bool(true)');
    expect(paused).not.toMatch(/strix_(probe|listed|caught|watch|bans|bot_proof)/);
    expect(read(paused)).toEqual(DEFAULT_SHIELD);
    expect(syncShield(paused, { ...context, features: [] })).toBe(paused);
    // Wieder ein: die Rechnung im Frontend kommt zurück.
    expect(syncShield(paused, { ...context, features: EXPERIMENTAL_FEATURES })).toContain('strix_bot_proof');
  });
});

describe('Nur eine Funktion ist ausgeschaltet', () => {
  const everything = settings({ probes: 'block', ban: { hits: 3, duration: '10m' }, guard: { logins: 10, scans: 100, duration: '1h' }, lists: ['spamhaus'], checks: ['vpn'], bot: 'always' });
  const without = (off: string) => EXPERIMENTAL_FEATURES.filter((feature) => feature !== off);
  const target = BASE.replace(/\n*$/, `\n\nbackend laden\n    ${BOT_LINE}\n    server a 127.0.0.1:1\n`);

  it.each([
    ['patterns', { probes: 'off', ban: null }],
    ['behaviour', { guard: null }],
    ['lists', { lists: [], checks: [] }],
    ['bot', { bot: 'targets', checks: [] }],
  ])('%s fehlt, der Rest bleibt', (off, gone) => {
    const text = syncShield(write(target, everything), { ...context, features: without(off) });
    expect(read(text)).toEqual({ ...everything, ...gone });
    expect(syncShield(text, { ...context, features: without(off) })).toBe(text);
    expect(shieldOutdated(text, 'admin_ips')).toBe(false);
  });

  it('lässt ohne Bot-Prüfung am Ziel jeden durch, mit ihr nicht', () => {
    const open = 'http-request set-var(txn.strix_bot_ok) bool(true)';
    const bare = (text: string) => text.split('\n').some((line) => line.trim() === open);
    const off = syncShield(write(target, everything), { ...context, features: without('bot') });
    expect(bare(off)).toBe(true);
    expect(off).not.toContain('strix_bot_proof');
    expect(bare(syncShield(off, { ...context, features: EXPERIMENTAL_FEATURES }))).toBe(false);
  });
});

describe('Bot-Prüfung an einem Ziel', () => {
  const input: CreateServiceInput = {
    scope: 'KUNDEN',
    id: 'shop',
    domains: ['shop.example.org'],
    servers: [{ name: 'server1', target: '10.0.0.5:80', weight: null }],
    redirect: null,
    routes: [],
    balance: null,
    sticky: false,
    lockedDomains: [],
    passwordLock: null,
    responseHeaders: [],
    requestHeaders: [],
    tunnel: false,
    botCheck: true,
    healthcheck: false,
    backendTls: 'off',
  };
  const added = addService(addScope(BASE, 'KUNDEN'), input);

  it('steht am Ziel und lässt sich weiter bearbeiten', () => {
    const service = parseHaproxyConfig(added)[0];
    expect(service).toMatchObject({ botCheck: true, editable: true, extras: [] });
  });

  it('bringt die Rechnung im Frontend mit und nimmt sie mit dem letzten Ziel wieder weg', () => {
    const text = syncShield(added, context);
    expect(text).toContain(BOT_LINE);
    expect(text).toContain('set-var(txn.strix_bot_proof)');
    // Die Einstellung bleibt „einzelne Ziele": niemand sonst wird geprüft.
    expect(read(text)).toEqual(DEFAULT_SHIELD);
    expect(syncShield(removeService(text, 'shop'), context)).not.toContain('strix_bot');
  });
});

describe('Verhalten und Sperrlisten', () => {
  it('sperrt vor dem Zählen und zählt nur, wer durchkam', () => {
    const lines = write(BASE, settings({ probes: 'block', guard: { logins: 10, scans: 100, duration: '1h' }, lists: ['spamhaus'] })).split('\n');
    const at = (needle: string) => lines.findIndex((line) => line.includes(needle));
    expect(at('deny deny_status 403 if strix_listed')).toBeGreaterThan(at('http-request capture'));
    expect(at('track-sc0 src table strix_watch')).toBeGreaterThan(at('deny deny_status 403 if strix_probe'));
    expect(lines.filter((line) => line.includes('http-request capture'))).toHaveLength(1);
  });

  it('nimmt Adressen ohne Prüfung und die Oberfläche von Strix aus', () => {
    const text = write(BASE, settings({ guard: { logins: 10, scans: null, duration: '1h' } }));
    expect(text).toContain('set-var(txn.strix_calm) bool(true) if { req.hdr(host),host_only -i strix.example.org }');
    expect(text).toContain('track-sc0 src table strix_watch if !strix_shield_free');
  });

  it.each([
    [{ guard: { logins: null, scans: null, duration: '1h' } }, 'Mindestens eins'],
    [{ guard: { logins: 1, scans: null, duration: '1h' } }, 'Gescheiterte Anmeldungen'],
    [{ guard: { logins: 5, scans: 5, duration: '1h' } }, 'Fehlende Seiten'],
    [{ lists: ['fremd'] }, 'fremd'],
  ])('lehnt ab: %j', (patch, text) => {
    const input = readShieldInput(patch)!;
    const problem = validateShield(input)!;
    expect(`${problem.text} ${JSON.stringify(problem.params ?? {})}`).toContain(text);
  });

  it('bringt die Auswahl der Listen in eine feste Reihenfolge', () => {
    expect(readShieldInput({ lists: ['tor', 'spamhaus', 'tor'] })?.lists).toEqual(['spamhaus', 'tor']);
    // Eine Liste sperrt oder prüft: wer nur eines nennt, stellt um.
    const checked = settings({ checks: ['tor', 'vpn'], lists: ['spamhaus'] });
    expect(readShieldInput({ lists: ['spamhaus', 'vpn'] }, checked)).toMatchObject({ lists: ['spamhaus', 'vpn'], checks: ['tor'] });
    expect(readShieldInput({ checks: ['tor'] }, settings({ lists: ['spamhaus', 'tor'] }))).toMatchObject({ lists: ['spamhaus'], checks: ['tor'] });
    expect(validateShield(readShieldInput({ lists: ['vpn'], checks: ['vpn'] })!)).not.toBeNull();
    expect(validateShield(readShieldInput({ checks: ['spamhaus'] })!)).not.toBeNull();
  });
});

describe('Eingabe', () => {
  it('ändert über den Teil-Patch nur, was dasteht', () => {
    const current = parseGlobalSettings(write(BASE, settings({ probes: 'block', freePaths: ['/hook'] })));
    const patch = readGlobalSettingsPatch({ shield: { bot: 'surge' } }, current);
    expect(patch).toMatchObject({ shield: settings({ probes: 'block', freePaths: ['/hook'], bot: 'surge' }) });
  });

  it.each([
    [settings({ freePaths: ['/a b'] }), /Pfad/],
    [settings({ freePaths: ['/x if TRUE'] }), /Pfad/],
    [settings({ freePaths: ['/a\nhttp-request deny'] }), /Pfad/],
    [settings({ freePaths: ['/%[src]'] }), /Pfad/],
    [settings({ freePaths: ['/'] }), /jede Anfrage/],
    [settings({ freePaths: ['/a', '/a'] }), /doppelt/],
    [settings({ freeIps: ['203.0.113.300'] }), /Adresse/],
    [settings({ freeIps: ['10.0.0.1 } deny'] }), /Adresse/],
    [settings({ freeIps: ['10.0.0.1', '10.0.0.1'] }), /doppelt/],
    [settings({ ban: { hits: 5, duration: '1h' } }), /nur, wenn/],
    [settings({ probes: 'block', ban: { hits: 1, duration: '1h' } }), /Treffern/],
    [settings({ surgeRate: 1.5 }), /Schwellwert/],
    [settings({ bot: 'x' as never }), /Unbekannt/],
  ])('lehnt ab: %j', (shield, reason) => {
    expect(validateShield(shield)?.text).toMatch(reason);
  });
});

describe('Angriffsmuster', () => {
  // HAProxy rechnet mit PCRE. Die eine Schreibweise, die JavaScript nicht kennt, ist die Klasse für Leerraum.
  const matches = (kind: keyof typeof PROBE_PATTERNS, value: string) =>
    PROBE_PATTERNS[kind].some((pattern) => new RegExp(pattern.replaceAll('[[:space:]]', '\\s'), 'i').test(value));

  it.each([
    '/.env', '/app/.env.local', '/.git/config', '/.aws/credentials', '/id_rsa', '/wp-config.php.bak', '/backup.sql',
    '/static/../../etc/passwd', '/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php', '/shell.php', '/actuator/env',
  ])('trifft den Pfad %s', (path) => expect(matches('paths', path)).toBe(true));

  it.each([
    '/', '/index.php', '/team/repo.git/info/refs', '/.well-known/openid-configuration', '/settings', '/api/config.json',
    '/remote.php/dav/files/anna/umgebung.env.txt', '/wp-login.php', '/env', '/docs/v1..v2', '/assets/environment.js',
    '/console/login', '/backup', '/database', '/blog/shell-tipps',
  ])('lässt den Pfad %s durch', (path) => expect(matches('paths', path)).toBe(false));

  it.each([
    'x=${jndi:ldap://a}', "id=1' UNION SELECT a", 'id=1 union all select 2', 'f=../../../etc/passwd',
    'q=<script>alert(1)', 'c=;wget http://a', 'id=1 AND sleep(5)', 'f=php://filter/x',
  ])('trifft die Parameter %s', (query) => expect(matches('queries', query)).toBe(true));

  it.each([
    'q=union und select', 'q=credit union', 'utm_source=newsletter', 'q=how to use curl', 'next=/a/../b', 'q=script',
    'text=asleep (5 hours)', 'q=a;b',
  ])('lässt die Parameter %s durch', (query) => expect(matches('queries', query)).toBe(false));
});

describe('Seite der Bot-Prüfung', () => {
  const page = renderBotPage('normal');

  it('passt in den Puffer von HAProxy und setzt nur die beiden Werte ein', () => {
    expect(Buffer.byteLength(page)).toBeLessThan(PAGE_MAX_BYTES);
    expect(page.replaceAll('%%', '').match(/%[^;]{0,28}/g)).toEqual(['%[var(txn.strix_bot_key)]";s', '%[var(txn.strix_bot_slot)]",'].map((v) => expect.stringContaining(v.slice(0, 20))));
  });

  it('findet eine Zahl, die HAProxy annimmt', () => {
    const task = createHmac('sha256', Buffer.from(KEY, 'base64')).update('192.0.2.1|124856').digest('hex');
    const script = botScript('000', { cookies: 'x' }).replace('@@TASK@@', task).replace('@@SLOT@@', '124856');
    const document = { cookie: '', getElementById: () => ({}) };
    let reloaded = false;
    runInNewContext(script, {
      document,
      navigator: { cookieEnabled: true },
      location: { protocol: 'https:', href: 'https://a/', replace: () => void (reloaded = true) },
      sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      setTimeout: (fn: () => void) => fn(),
      Date: { now: () => 0 },
      Math, Int32Array, JSON,
    });
    const nonce = /^strix_bot=124856\.(\d+);path=\/;max-age=28800;samesite=lax;secure$/.exec(document.cookie)?.[1];
    expect(nonce).toBeDefined();
    expect(createHash('sha256').update(`${task}.${nonce}`).digest('hex').startsWith('000')).toBe(true);
    expect(reloaded).toBe(true);
  });
});

describe('parseBanTable', () => {
  it('liest Adressen, Treffer und Restzeit, die meisten Treffer zuerst', () => {
    const text = [
      '# table: strix_bans, type: ipv6, size:102400, used:2',
      '0x55: key=::ffff:192.0.2.1 use=0 exp=3599123 shard=0 gpc0=2',
      '0x56: key=2001:db8::5 use=0 exp=60000 shard=0 gpc0=9',
      '',
    ].join('\n');
    expect(parseBanTable(text)).toEqual([
      { address: '2001:db8::5', hits: 9, expiresIn: 60, reason: 'pattern' },
      { address: '192.0.2.1', hits: 2, expiresIn: 3599, reason: 'pattern' },
    ]);
    expect(parseBanTable('No such table\n')).toEqual([]);
  });
});

describe('clearShieldHits', () => {
  /** Antworten wie von HAProxy 3.4: `used` steht in `strix_watch` und hängt an einer offenen Anfrage. */
  function haproxy(used: string[], refuse = '') {
    const sent: string[] = [];
    const send = async (command: string) => {
      sent.push(command);
      const [verb, , table, , key] = command.split(' ');
      if (table === 'strix_bans') return 'No such table\n\n';
      const held = table === 'strix_watch' ? used.filter((entry) => !key || entry === key) : [];
      if (verb === 'clear') return key && held.length > 0 ? 'Entry currently in use, cannot remove\n\n' : '\n';
      if (verb === 'show') return `# table: ${table}\n${held.map((entry) => `0x7: key=${entry} use=1 exp=9 shard=0 gpc0=12\n`).join('')}\n`;
      return `${refuse}\n`;
    };
    return { sent, send, zeroed: () => sent.filter((command) => command.startsWith('set ')) };
  }
  const zero = (key: string) => `set table strix_watch key ${key} data.gpc0 0 data.gpc0_rate 0 data.gpc1 0 data.gpc1_rate 0`;

  it('setzt auf 0, was HAProxy nicht entfernt, weil noch eine Anfrage läuft', async () => {
    const one = haproxy(['::ffff:192.0.2.1', '2001:db8::5']);
    await clearShieldHits('192.0.2.1', one.send);
    expect(one.zeroed()).toEqual([zero('::ffff:192.0.2.1')]);

    // Ohne Adresse überspringt HAProxy solche Einträge, ohne etwas zu sagen.
    const all = haproxy(['::ffff:192.0.2.1', '2001:db8::5']);
    await clearShieldHits(null, all.send);
    expect(all.zeroed()).toEqual([`${zero('::ffff:192.0.2.1')};${zero('2001:db8::5')}`]);

    const none = haproxy([]);
    await clearShieldHits('192.0.2.1', none.send);
    expect(none.zeroed()).toEqual([]);
  });

  it('meldet, wenn auch das nicht geht', async () => {
    await expect(clearShieldHits('192.0.2.1', haproxy(['::ffff:192.0.2.1'], 'Permission denied').send)).rejects.toThrow(/Permission denied/);
    await expect(clearShieldHits(null, async () => null)).rejects.toThrow(/antwortet gerade nicht/);
  });
});
