import { describe, expect, it } from 'vitest';
import {
  addService,
  parseHaproxyConfig,
  readServiceInput,
  removeService,
  replaceService,
  toCreateInput,
  usedBackendCas,
  validateCreateInput,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { caReferenced, caUsers } from '@/lib/haproxy/backend-ca';
import { certCovers } from '@/lib/haproxy/certs';
import { CLIENT_CERT_LIST, isolatesSessions, renderClientCertList, type ClientCert } from '@/lib/haproxy/client-cert';
import { referencedFiles } from '@/lib/haproxy/config-version-check';
import { syncEdge } from '@/lib/haproxy/edge';
import { mergeServicePatch } from '@/lib/haproxy/patch';
import { refuseSurfaceLockout } from '@/lib/haproxy/protected';
import { DEFAULT_USER_HEADERS } from '@/lib/haproxy/user-headers';
import { germanText } from '@/lib/i18n/translate';

/** Was in der Datei steht und wieder gelesen wird. Ob HAProxy danach wirklich fragt, zeigt `scripts/verify-tls-edge.ts`. */

const CONFIG = `frontend https_in
    bind :443 ssl crt /etc/haproxy/certs/ alpn h2,http/1.1

    # Globale HTTPS-Settings
    option forwardfor

# END AUTO KUNDEN SERVICES

# END AUTO KUNDEN BACKENDS
`;
const CERT: ClientCert = { ca: 'firma', required: true, header: 'X-SSL-Client-CN' };
const SERVICE: CreateServiceInput = {
  scope: 'KUNDEN',
  id: 'app',
  domains: ['app.example.org'],
  servers: [{ name: 'server1', target: '192.0.2.4:3000', weight: null }],
  redirect: null,
  routes: [{ name: 'api', paths: ['/api'], servers: [{ name: 'server1', target: '192.0.2.4:3001' }], check: true, backendTls: 'off' }],
  balance: null,
  sticky: false,
  lockedDomains: [],
  passwordLock: null,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
  clientCert: CERT,
};
const find = (text: string, id = 'app') => parseHaproxyConfig(text).find((service) => service.id === id)!;
const problem = (input: Partial<CreateServiceInput>) => {
  const message = validateCreateInput({ ...SERVICE, ...input });
  return message ? germanText(message) : null;
};

describe('Am Ziel', () => {
  it.each<[string, ClientCert]>([
    ['Pflicht mit Namen', CERT],
    ['Pflicht ohne Namen', { ...CERT, header: null }],
    ['freiwillig', { ...CERT, required: false }],
  ])('%s: geschrieben, gelesen, wieder geschrieben ist dieselbe Datei', (_name, clientCert) => {
    const text = addService(CONFIG, { ...SERVICE, clientCert });
    const service = find(text);
    expect(service).toMatchObject({ clientCert, extras: [], editable: true });
    expect(replaceService(text, 'app', toCreateInput(service))).toBe(text);
    // Eine Pfad-Regel ist ein eigenes Backend und bekäme sonst jeden durch.
    expect(text.match(/acl strix_mtls /g)).toHaveLength(2);
  });

  it('von Hand geändert ist nur noch lesbar', () => {
    const text = addService(CONFIG, SERVICE);
    const open = text.replace(/ *http-request deny deny_status 403 if !\{ ssl_c_used \}\n/, '');
    expect(find(open)).toMatchObject({ clientCert: null, editable: false });
    expect(find(open).extras.length).toBeGreaterThan(0);
  });

  it('prüft die Eingabe', () => {
    expect(problem({})).toBeNull();
    expect(problem({ clientCert: { ...CERT, ca: '../x' } })).toContain('Zertifizierungsstelle');
    expect(problem({ clientCert: { ...CERT, header: 'Host' } })).toContain('Kopfzeile');
    expect(problem({ requestHeaders: [{ name: 'x-ssl-client-CN', value: 'a' }] })).toContain('schon vergeben');
    expect(problem({ clientCert: { ...CERT, header: 'Remote-User' }, userHeaders: DEFAULT_USER_HEADERS, userLock: { users: ['a'], groups: [], key: Buffer.alloc(32).toString('base64') }, lockedDomains: ['app.example.org'] })).toContain('schon vergeben');
  });

  it('wer das Feld nicht nennt, öffnet das Ziel nicht', () => {
    const text = addService(CONFIG, SERVICE);
    const without: CreateServiceInput = { ...SERVICE, tunnel: true };
    delete without.clientCert;
    expect(find(replaceService(text, 'app', without)).clientCert).toEqual(CERT);
    expect(find(replaceService(text, 'app', { ...without, clientCert: null })).clientCert).toBeNull();
    const current = find(text);
    expect(mergeServicePatch(current, { tunnel: true }).clientCert).toEqual(CERT);
    expect(mergeServicePatch(current, { clientCert: null }).clientCert).toBeNull();
  });

  it('ohne Angabe ist ein Zertifikat Pflicht', () => {
    const { domains, servers } = SERVICE;
    expect(readServiceInput({ scope: 'KUNDEN', domains, servers, clientCert: { ca: ' Firma ' } }).clientCert).toEqual({ ca: 'firma', required: true, header: null });
  });

  it('nur null schaltet ab, alles andere ohne Stelle ist eine Absage', () => {
    const current = find(addService(CONFIG, SERVICE));
    const patched = (clientCert: unknown) => readServiceInput(mergeServicePatch(current, { clientCert }));
    expect(patched(null).clientCert).toBeNull();
    for (const wrong of ['firma', true, false, 1, [], '']) {
      const message = validateCreateInput(patched(wrong));
      expect(message && germanText(message), JSON.stringify(wrong)).toContain('Zertifizierungsstelle');
    }
  });

  it('die Oberfläche von Strix nur freiwillig', () => {
    const surface = { serviceId: 'app', url: 'https://app.example.org' } as Parameters<typeof refuseSurfaceLockout>[0];
    const open = { lockedDomains: [], passwordLock: null };
    expect(refuseSurfaceLockout(surface, 'app', { ...open, clientCert: CERT }, null)).not.toBeNull();
    expect(refuseSurfaceLockout(surface, 'app', { ...open, clientCert: { ...CERT, required: false } }, null)).toBeNull();
    expect(refuseSurfaceLockout(surface, 'anderes', { ...open, clientCert: CERT }, null)).toBeNull();
  });
});

describe('Die Stelle, gegen die geprüft wird', () => {
  const text = syncEdge(addService(CONFIG, SERVICE));

  it('gilt als benutzt und fehlt nach dem Zurückspielen nicht unbemerkt', () => {
    expect(usedBackendCas(SERVICE)).toEqual(['firma']);
    expect(caUsers('firma', parseHaproxyConfig(text)).map((service) => service.id)).toEqual(['app']);
    expect(caReferenced('firma', text)).toBe(true);
    expect(referencedFiles(text)).toContainEqual({ kind: 'ca', path: '/etc/haproxy/strix-ca/firma.pem' });
    expect(referencedFiles(text).map((file) => file.path)).not.toContain(CLIENT_CERT_LIST);
  });

  it('die Liste hängt an Port 443, solange ein Ziel sie braucht', () => {
    expect(text).toContain(`    bind :443 ssl crt-list ${CLIENT_CERT_LIST} crt /etc/haproxy/certs/ alpn h2,http/1.1\n`);
    expect(syncEdge(text)).toBe(text);
    expect(syncEdge(removeService(text, 'app'))).toBe(removeService(addService(CONFIG, SERVICE), 'app'));
  });
});

describe('Sitzungen zwischen zwei Stellen', () => {
  it.each<[string | null, boolean | null]>([
    ['3.4.3', false], ['3.4.4', true], ['3.2.22', false], ['3.2.23-1+deb13u1', true], ['3.0.27', true], ['3.0.26', false], ['2.8.28', true], ['2.8.27', false],
    ['3.1.17', false], ['2.4.36', false], ['3.5-dev2', true], ['3.10.0', true], ['4.0.0', true], [null, null],
  ])('%s: %s', (version, isolated) => expect(isolatesSessions(version)).toBe(isolated));
});

describe('Die Liste der Namen', () => {
  const files = [
    { path: '/c/app.example.org.pem', domains: ['app.example.org'] },
    { path: '/c/wild.pem', domains: ['*.example.org', 'example.org'] },
  ];
  const authority = (name: string) => ({ file: `/ca/${name}.pem`, crl: name === 'firma' ? '/ca/firma.crl' : null });
  const render = (services: { domains: string[]; clientCert: ClientCert | null }[]) => renderClientCertList(services, files, authority, certCovers);

  it('nennt jede Datei, die den Namen abdeckt, und zuerst das bisherige Standardzertifikat', () => {
    expect(render([{ domains: ['app.example.org'], clientCert: CERT }, { domains: ['www.example.org'], clientCert: null }]).trimEnd().split('\n')).toEqual([
      '/c/app.example.org.pem strix.invalid',
      '/c/app.example.org.pem [ca-file /ca/firma.pem verify required crl-file /ca/firma.crl] app.example.org',
      '/c/wild.pem [ca-file /ca/firma.pem verify required crl-file /ca/firma.crl] app.example.org',
    ]);
  });

  it('eine Wildcard mit Pflicht fragt nicht an den genauen Domains anderer Ziele', () => {
    const lines = render([
      { domains: ['*.example.org'], clientCert: { ca: 'partner', required: false, header: null } },
      { domains: ['app.example.org'], clientCert: null },
    ]).split('\n');
    expect(lines).toContain('/c/wild.pem [ca-file /ca/partner.pem verify optional] *.example.org');
    expect(lines).toContain('/c/app.example.org.pem app.example.org');
    expect(lines).toContain('/c/wild.pem app.example.org');
  });

  it('ein Zertifikat mit genauem Namen unter der Wildcard fragt auch dann, wenn ihn kein Ziel nennt', () => {
    const lines = render([{ domains: ['*.example.org'], clientCert: CERT }]).split('\n');
    const verify = '[ca-file /ca/firma.pem verify required crl-file /ca/firma.crl]';
    expect(lines).toContain(`/c/app.example.org.pem ${verify} app.example.org`);
    expect(lines).toContain(`/c/wild.pem ${verify} app.example.org`);
    // Steht eine engere Wildcard eines offenen Ziels darüber, gehört der Name dem.
    const deep = [{ path: '/c/a.lab.example.org.pem', domains: ['a.lab.example.org'] }];
    const open = [{ domains: ['*.example.org'], clientCert: CERT }, { domains: ['*.lab.example.org'], clientCert: null }];
    expect(renderClientCertList(open, deep, authority, certCovers)).not.toContain('a.lab.example.org.pem [');
    expect(renderClientCertList(open.slice(0, 1), deep, authority, certCovers)).toContain(`/c/a.lab.example.org.pem ${verify} a.lab.example.org\n`);
    // Ist der Name aus der Datei selbst eine Wildcard, bleibt ein offenes Ziel darunter offen.
    const lab = [{ path: '/c/lab.pem', domains: ['*.lab.example.org'] }];
    const below = renderClientCertList([{ domains: ['*.example.org'], clientCert: CERT }, { domains: ['b.lab.example.org'], clientCert: null }], lab, authority, certCovers);
    expect(below).toContain(`/c/lab.pem ${verify} *.lab.example.org\n/c/lab.pem b.lab.example.org\n`);
  });

  it('ist ohne Ziel mit Client-Zertifikat leer', () => {
    expect(render([{ domains: ['app.example.org'], clientCert: null }])).toBe('');
  });
});

describe('Die Kopfzeile für den Namen im Zertifikat', () => {
  it('darf auch wie eine der Benutzer heißen', () => {
    for (const header of ['Remote-Groups', 'X-Remote-Groups']) {
      const text = addService(CONFIG, { ...SERVICE, clientCert: { ...CERT, header } });
      expect(parseHaproxyConfig(text)[0], header).toMatchObject({ editable: true, userHeaders: null, clientCert: { header } });
    }
  });
});
