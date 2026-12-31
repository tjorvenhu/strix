import { describe, expect, it } from 'vitest';
import {
  addScope,
  addService,
  INHERIT_LOCK,
  parseHaproxyConfig,
  replaceService,
  toCreateInput,
  validateCreateInput,
  type CreateServiceInput,
  type HaproxyService,
} from '@/lib/haproxy/config';
import { readCustomInput } from '@/lib/haproxy/custom-lines';
import { NO_EXCEPTIONS } from '@/lib/haproxy/lock-exceptions';
import { readServiceRequest } from '@/lib/haproxy/password-lock';
import { mergeServicePatch, mergeStreamPatch } from '@/lib/haproxy/patch';
import { addStream, parseStreams, readStreamInput, replaceStream, type CreateStreamInput } from '@/lib/haproxy/streams';

/**
 * Ein `PATCH` über die API verliert nichts still. Jeder Fall geht durch die Datei: geschrieben,
 * gelesen, geändert, wieder gelesen.
 */

const FRAME = addScope('frontend https_in\n    bind :443\n\n    # Globale HTTPS-Settings\n\n    default_backend x\n\nbackend x\n    http-request deny\n', 'WEB');
const LOCK = { salt: '0123456789abcdef0123456789abcdef', hash: 'a'.repeat(64), token: 'b'.repeat(64) };

/** Ein Ziel, an dem jedes Feld gesetzt ist. */
const FULL: CreateServiceInput = {
  scope: 'WEB',
  id: 'app',
  domains: ['app.example.org', 'www.example.org'],
  servers: [
    { name: 'web1', target: '10.0.0.1:443', weight: 3 },
    { name: 'web2', target: '10.0.0.2:443', weight: 1 },
  ],
  redirect: null,
  routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: 'ws1', target: '10.0.0.1:6001' }], check: true, backendTls: 'insecure', rewrite: { from: '/ws', to: '/' } }],
  balance: 'leastconn',
  sticky: true,
  lockedDomains: ['app.example.org', 'www.example.org'],
  passwordLock: LOCK,
  openPaths: ['/health', '/api/*'],
  bypassIps: ['192.0.2.0/24'],
  deniedPaths: ['/admin/*'],
  responseHeaders: [{ name: 'X-Frame-Options', value: 'DENY' }],
  requestHeaders: [{ name: 'X-Tenant', value: 'eins' }],
  tunnel: true,
  botCheck: true,
  guardExempt: true,
  paused: true,
  healthcheck: true,
  healthcheckPath: '/health',
  healthcheckHost: 'innen.example.org',
  healthcheckStatus: '200-299',
  compression: true,
  rewrite: { from: '/', to: '/shop' },
  allowedCountries: ['AT', 'DE'],
  backendTls: 'verify',
  backendVerifyHost: 'app01.intern.example',
};
const CONFIG = addService(FRAME, FULL);
const read = (text: string, id = 'app') => parseHaproxyConfig(text).find((service) => service.id === id)!;

/** Wie `updateServiceRun` und der Lauf danach. */
function patch(body: Record<string, unknown>, text = CONFIG): HaproxyService {
  const input = readServiceRequest(mergeServicePatch(read(text), body));
  const invalid = validateCreateInput(input);
  if (invalid) throw new Error(invalid.text);
  const next = replaceService(text, 'app', input);
  const after = parseHaproxyConfig(next)[0];
  expect(after.editable, after.extras.join()).toBe(true);
  return after;
}
const without = (service: HaproxyService, ...keys: (keyof HaproxyService)[]) =>
  Object.fromEntries(Object.entries(service).filter(([key]) => !keys.includes(key as keyof HaproxyService)));

describe('PATCH eines Ziels', () => {
  it('ein leerer Rumpf ändert nichts', () => {
    expect(patch({})).toEqual(read(CONFIG));
    expect(replaceService(CONFIG, 'app', readServiceRequest(mergeServicePatch(read(CONFIG), {})))).toBe(CONFIG);
  });

  // Jedes Feld der Eingabe einzeln: kommt eines dazu, das hier fehlt, fällt es im nächsten Test auf.
  const CHANGES: Record<string, [body: Record<string, unknown>, touched: (keyof HaproxyService)[]]> = {
    domains: [{ domains: ['app.example.org'] }, ['domains', 'lockedDomains']],
    servers: [{ servers: [{ name: 'web1', target: '10.0.0.9:443' }] }, ['servers']],
    routes: [{ routes: [] }, ['routes']],
    balance: [{ balance: null }, ['balance']],
    sticky: [{ sticky: false }, ['sticky']],
    lockedDomains: [{ lockedDomains: [] }, ['lockedDomains', 'passwordLock', 'openPaths', 'bypassIps', 'deniedPaths']],
    openPaths: [{ openPaths: null }, ['openPaths']],
    bypassIps: [{ bypassIps: ['198.51.100.7'] }, ['bypassIps']],
    deniedPaths: [{ deniedPaths: [] }, ['deniedPaths']],
    responseHeaders: [{ responseHeaders: [] }, ['responseHeaders']],
    requestHeaders: [{ requestHeaders: [{ name: 'X-Tenant', value: 'zwei' }] }, ['requestHeaders']],
    tunnel: [{ tunnel: false }, ['tunnel']],
    botCheck: [{ botCheck: false }, ['botCheck']],
    guardExempt: [{ guardExempt: false }, ['guardExempt']],
    paused: [{ paused: false }, ['paused']],
    healthcheck: [{ healthcheck: false }, ['healthcheck', 'servers', 'healthcheckPath', 'healthcheckHost', 'healthcheckStatus']],
    healthcheckPath: [{ healthcheckPath: null }, ['healthcheckPath']],
    healthcheckHost: [{ healthcheckHost: null }, ['healthcheckHost']],
    healthcheckStatus: [{ healthcheckStatus: '200,204' }, ['healthcheckStatus']],
    compression: [{ compression: false }, ['compression']],
    rewrite: [{ rewrite: null }, ['rewrite']],
    allowedCountries: [{ allowedCountries: [] }, ['allowedCountries']],
    blockedCountries: [{ blockedCountries: ['CN'] }, ['blockedCountries', 'allowedCountries']],
    backendTls: [{ backendTls: 'insecure' }, ['backendTls', 'backendVerifyHost', 'servers']],
    backendVerifyHost: [{ backendVerifyHost: null }, ['backendVerifyHost']],
  };
  it.each(Object.entries(CHANGES))('%s allein ändert nur sich', (_field, [body, touched]) => {
    const before = read(CONFIG);
    const after = patch(body);
    expect(without(after, ...touched)).toEqual(without(before, ...touched));
    expect(after[touched[0]]).not.toEqual(before[touched[0]]);
  });

  it('kennt jedes Feld, das ein Ziel haben kann', () => {
    const special = ['scope', 'id', 'redirect', 'passwordLock', 'stickyCookie', 'userLock', 'allowedIps'];
    expect(Object.keys(toCreateInput(read(CONFIG))).filter((key) => !(key in CHANGES) && !special.includes(key))).toEqual([]);
  });

  it('gibt einen gelesenen Eintrag unverändert zurück, wenn der Aufrufer ihn ganz schickt', () => {
    const { passwordLock: _lock, ...view } = read(CONFIG);
    expect(patch({ ...view, lockMode: 'password', lockUsers: [] })).toEqual(read(CONFIG));
  });

  it('behält in einer Liste, was an einem genannten Eintrag fehlt', () => {
    expect(patch({ servers: [{ name: 'web1', target: '10.0.0.9:443' }, { target: '10.0.0.2:443' }] }).servers).toMatchObject([
      { name: 'web1', target: '10.0.0.9:443', weight: 3 },
      { name: 'web2', target: '10.0.0.2:443', weight: 1 },
    ]);
    expect(patch({ servers: [{ name: 'web1', target: '10.0.0.9:443', weight: null }] }).servers[0].weight).toBeNull();
    expect(patch({ routes: [{ name: 'ws', paths: ['/socket'] }] }).routes).toMatchObject([
      { name: 'ws', paths: ['/socket'], check: true, backendTls: 'insecure', servers: [{ name: 'ws1', target: '10.0.0.1:6001' }] },
    ]);
  });

  it('erkennt das einzige Ziel wieder, auch ohne Namen und mit neuer Adresse', () => {
    const single = addService(FRAME, { ...FULL, servers: [{ name: 'blau', target: '10.0.0.1:443', weight: null }] });
    expect(patch({ servers: [{ target: '10.0.0.7:443' }] }, single).servers).toMatchObject([{ name: 'blau', target: '10.0.0.7:443' }]);
  });

  describe('die Sperre', () => {
    it('gilt weiter für das ganze Ziel, wenn eine Domain dazukommt', () => {
      const after = patch({ domains: ['app.example.org', 'www.example.org', 'neu.example.org'] });
      expect(after.lockedDomains).toEqual(['app.example.org', 'www.example.org', 'neu.example.org']);
      expect(after.passwordLock).toEqual(LOCK);
    });

    it('bleibt bei einzelnen Domains, wo sie war', () => {
      const partial = addService(FRAME, { ...FULL, lockedDomains: ['www.example.org'] });
      expect(patch({ domains: ['app.example.org', 'www.example.org', 'neu.example.org'] }, partial).lockedDomains).toEqual(['www.example.org']);
      expect(patch({ domains: ['app.example.org', 'neu.example.org'] }, partial)).toMatchObject({ lockedDomains: [], passwordLock: null });
    });

    it('bleibt mit Adressen, was sie ist, und wechselt nur auf Ansage', () => {
      const ips = addService(FRAME, { ...FULL, ...NO_EXCEPTIONS, passwordLock: null, allowedIps: ['192.0.2.0/24'] });
      expect(patch({ tunnel: false }, ips)).toMatchObject({ allowedIps: ['192.0.2.0/24'], passwordLock: null });
      expect(patch({ allowedIps: ['198.51.100.7'] })).toMatchObject({ allowedIps: ['198.51.100.7'], passwordLock: null });
      expect(mergeServicePatch(read(CONFIG), {})).not.toHaveProperty('passwordLock');
      expect(readServiceRequest(mergeServicePatch(read(CONFIG), {})).passwordLock).toBe(INHERIT_LOCK);
    });
  });

  it('nimmt Ausnahmen beim Wechsel der Sperre mit und lehnt sie ohne Sperre ab', () => {
    const { openPaths, bypassIps, deniedPaths } = FULL;
    expect(patch({ lockUsers: ['ada'] })).toMatchObject({ passwordLock: null, userLock: { users: ['ada'] }, openPaths, bypassIps, deniedPaths });
    expect(() => patch({ lockedDomains: [], deniedPaths: ['/admin/*'] })).toThrow(/gesperrte Pfade/);
    expect(patch({ allowedIps: ['198.51.100.7'] })).toMatchObject({ allowedIps: ['198.51.100.7'], openPaths, bypassIps, deniedPaths });
    const ips = addService(FRAME, { ...FULL, ...NO_EXCEPTIONS, passwordLock: null, allowedIps: ['192.0.2.0/24'] });
    expect(patch({ openPaths: ['/health'] }, ips)).toMatchObject({ openPaths: ['/health'], allowedIps: ['192.0.2.0/24'] });
  });

  it('ein Wert der falschen Art schaltet nichts still ab', () => {
    for (const sendProxy of [false, '', 'ja']) expect(() => patch({ sendProxy }), String(sendProxy)).toThrow('PROXY-Protokoll');
    for (const userHeaders of ['Remote-User', []]) expect(() => patch({ userHeaders }), String(userHeaders)).toThrow('Kopfzeile');
    // Ein einzelner Text ist ein Eintrag.
    expect(patch({ blockedCountries: 'cn' })).toMatchObject({ blockedCountries: ['CN'], allowedCountries: [] });
    expect(patch({ allowedCountries: 'de' }).allowedCountries).toEqual(['DE']);
    expect(readCustomInput({ custom: 'timeout server 5m' })).toEqual({ backend: ['timeout server 5m'], frontend: [] });
  });

  describe('Wechsel der Art', () => {
    const TO = { to: 'https://example.org', keepPath: true, permanent: false };

    it('zur Weiterleitung: was sie nicht haben kann, fällt weg, die Sperre bleibt', () => {
      const after = patch({ redirect: TO });
      expect(after).toMatchObject({ redirect: TO, servers: [], routes: [], tunnel: false, paused: false, responseHeaders: [], lockedDomains: FULL.domains });
    });

    it('lehnt ab, was sich widerspricht', () => {
      expect(() => patch({ redirect: TO, servers: [{ target: '10.0.0.1:80' }] })).toThrow();
      expect(() => patch({ redirect: TO, tunnel: true })).toThrow();
    });

    it('und zurück, sobald Ziele kommen', () => {
      const redirect = addService(FRAME, { ...FULL, redirect: TO, servers: [], routes: [], balance: null, sticky: false, responseHeaders: [], requestHeaders: [], tunnel: false, botCheck: false, guardExempt: false, paused: false, healthcheck: false, backendTls: 'off', backendVerifyHost: null, compression: false, rewrite: null });
      expect(patch({ servers: [{ target: '10.0.0.1:80' }] }, redirect)).toMatchObject({ redirect: null, servers: [{ target: '10.0.0.1:80' }] });
      expect(patch({ redirect: { permanent: true } }, redirect).redirect).toEqual({ ...TO, permanent: true });
      expect(() => patch({ redirect: null }, redirect)).toThrow();
    });
  });

  it('benennt um, wenn eine andere Kennung kommt, und nur dann', () => {
    expect(patch({ id: '' }).id).toBe('app');
    expect(patch({ id: 'neu' })).toMatchObject({ id: 'neu', passwordLock: LOCK });
  });
});

describe('PATCH einer TCP-Weiterleitung', () => {
  const STREAM: CreateStreamInput = {
    scope: 'WEB', id: 'db', name: '', port: 5432, servers: [{ name: 'a', target: '10.0.0.5:5432', weight: 2 }], balance: 'leastconn', check: true, allowedSources: ['192.0.2.0/24'],
  };
  const text = addStream(FRAME, STREAM);
  const change = (body: Record<string, unknown>) =>
    parseStreams(replaceStream(text, 'db', readStreamInput(mergeStreamPatch(parseStreams(text)[0], body))))[0];

  it('öffnet den Port nicht nebenbei für alle', () => {
    expect(change({})).toEqual(parseStreams(text)[0]);
    expect(change({ servers: [{ target: '10.0.0.6:5432' }] })).toMatchObject({ allowedSources: ['192.0.2.0/24'], check: true, balance: 'leastconn', servers: [{ name: 'a', target: '10.0.0.6:5432', weight: 2 }] });
    expect(change({ allowedSources: [] }).allowedSources).toEqual([]);
    expect(change({ port: 5433 })).toMatchObject({ port: 5433, allowedSources: ['192.0.2.0/24'] });
  });
});

describe('Eine Liste, die als einzelner Text kommt', () => {
  const text = addService(FRAME, readServiceRequest({
    scope: 'WEB', id: 'intern', domains: ['intern.example.org'], servers: [{ target: '10.0.0.5:80' }],
    lockedDomains: ['intern.example.org'], allowedIps: ['10.0.0.0/8'], deniedPaths: ['/admin/*'],
  }));
  const change = (body: Record<string, unknown>) =>
    parseHaproxyConfig(replaceService(text, 'intern', readServiceRequest(mergeServicePatch(parseHaproxyConfig(text)[0], body))))[0];

  it('ist ein Eintrag und öffnet keinen gesperrten Pfad', () => {
    expect(change({ deniedPaths: '/admin/*' }).deniedPaths).toEqual(['/admin/*']);
    expect(change({ bypassIps: '192.0.2.1' }).bypassIps).toEqual(['192.0.2.1']);
    expect(change({ allowedIps: '192.0.2.9' }).allowedIps).toEqual(['192.0.2.9']);
    expect(change({ deniedPaths: null, allowedIps: null })).toMatchObject({ deniedPaths: [], allowedIps: ['10.0.0.0/8'] });
  });
});
