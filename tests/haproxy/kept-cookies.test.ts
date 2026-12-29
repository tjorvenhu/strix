import { describe, expect, it } from 'vitest';
import {
  addService,
  KEEP_PASSWORD,
  lockCookieFor,
  parseHaproxyConfig,
  readServiceInput,
  replaceService,
  STICKY_COOKIE,
  toCreateInput,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { createPasswordLock } from '@/lib/haproxy/password-lock';

/**
 * Cookie-Namen aus einer übernommenen Konfiguration bleiben stehen: ein neuer Name löste jede
 * Sitzungsbindung und ließe jeden sein Passwort noch einmal eingeben.
 */

const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/

    # BEGIN AUTO KUNDEN SERVICES
    # END AUTO KUNDEN SERVICES

# BEGIN AUTO KUNDEN BACKENDS
# END AUTO KUNDEN BACKENDS
`;

const LOCK = { salt: '0123456789abcdef0123456789abcdef', hash: 'a'.repeat(64), token: 'b'.repeat(64) };

const SHOP: CreateServiceInput = {
  scope: 'KUNDEN',
  id: 'shop',
  domains: ['shop.example.org'],
  servers: [
    { name: 'web1', target: '10.0.0.10:80', weight: null },
    { name: 'web2', target: '10.0.0.11:80', weight: null },
  ],
  redirect: null,
  routes: [],
  balance: 'leastconn',
  sticky: true,
  lockedDomains: ['shop.example.org'],
  passwordLock: LOCK,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
};

/** Dieselbe Datei, wie ein anderes Werkzeug mit eigenen Cookie-Namen sie schriebe. */
const FOREIGN = addService(CONFIG, SHOP)
  .replaceAll(lockCookieFor('shop'), 'acme_lock_shop')
  .replaceAll(`cookie ${STICKY_COOKIE} `, 'cookie ACMESRV ');

const shop = (text: string) => parseHaproxyConfig(text).find((service) => service.id === 'shop')!;

describe('Fremde Cookie-Namen', () => {
  it('werden gelesen, und der Eintrag bleibt bearbeitbar', () => {
    expect(shop(FOREIGN)).toMatchObject({ editable: true, extras: [], sticky: true, stickyCookie: 'ACMESRV' });
    expect(shop(FOREIGN).passwordLock).toEqual({ ...LOCK, cookie: 'acme_lock_shop' });
  });

  it('bleiben beim Speichern stehen, Zeichen für Zeichen', () => {
    expect(replaceService(FOREIGN, 'shop', toCreateInput(shop(FOREIGN)))).toBe(FOREIGN);
  });

  it('bleiben auch, wenn der Aufrufer sie nicht kennt', () => {
    const body = { ...SHOP, passwordLock: KEEP_PASSWORD, servers: [...SHOP.servers, { name: 'web3', target: '10.0.0.12:80', weight: null }] };
    const next = replaceService(FOREIGN, 'shop', readServiceInput(body));
    expect(next).toContain('cookie ACMESRV insert');
    expect(next).toContain('req.cook(acme_lock_shop)');
    expect(shop(next)).toMatchObject({ editable: true, stickyCookie: 'ACMESRV' });
  });

  it('gehen mit einem neuen Passwort auf den Namen von Strix: dann gibt es ohnehin jeder neu ein', () => {
    const next = replaceService(FOREIGN, 'shop', { ...SHOP, passwordLock: createPasswordLock('ein neues Passwort') });
    expect(next).not.toContain('acme_lock_shop');
    expect(next).toContain(lockCookieFor('shop'));
  });

  it('kommen nicht aus einem Request-Rumpf', () => {
    expect(readServiceInput({ ...SHOP, stickyCookie: 'X insert' })).not.toHaveProperty('stickyCookie');
  });

  it('ändern nichts an Einträgen von Strix', () => {
    const own = addService(CONFIG, SHOP);
    expect(shop(own).stickyCookie).toBeNull();
    expect(shop(own).passwordLock).toEqual(LOCK);
  });

  it('zählen nur vollständig: eine Zeile mit anderen Wörtern bleibt nur lesbar', () => {
    const odd = FOREIGN.replace('cookie ACMESRV insert indirect nocache httponly secure', 'cookie ACMESRV insert indirect nocache');
    expect(shop(odd)).toMatchObject({ editable: false, sticky: false });
  });
});
