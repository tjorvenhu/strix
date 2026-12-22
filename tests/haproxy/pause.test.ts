import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import {
  addScope,
  addService,
  LOCK_PAGE_DIR,
  parseHaproxyConfig,
  PAUSE_LINE,
  readServiceInput,
  replaceService,
  toCreateInput,
  usesLockPages,
  validateCreateInput,
  type CreateServiceInput,
} from '@/lib/haproxy/config';
import { renderLockPage } from '@/lib/haproxy/lock-page';
import { refuseSurfaceUpdate } from '@/lib/haproxy/protected';
import { checkTarget, suggestionsFrom } from '@/lib/haproxy/target-help';

const INPUT: CreateServiceInput = {
  scope: 'KUNDEN',
  id: 'app',
  domains: ['app.example.org'],
  servers: [{ name: 'server1', target: '10.0.0.5:80', weight: null }],
  redirect: null,
  routes: [{ name: 'ws', paths: ['/ws'], servers: [{ name: '', target: '10.0.0.5:81' }], check: true, backendTls: 'off' }],
  balance: null,
  sticky: false,
  lockedDomains: [],
  passwordLock: null,
  responseHeaders: [],
  requestHeaders: [],
  tunnel: false,
  healthcheck: false,
  backendTls: 'off',
};
const base = addScope(renderBaseConfig({ ipv6: false, errorStatuses: [503] }), 'KUNDEN');

describe('Ein pausiertes Ziel', () => {
  const paused = addService(base, { ...INPUT, paused: true });
  const [service] = parseHaproxyConfig(paused);

  it('steht in jedem Backend des Eintrags und bleibt bearbeitbar', () => {
    expect(paused.split(PAUSE_LINE)).toHaveLength(3);
    expect(service).toMatchObject({ paused: true, editable: true, extras: [] });
    // Die Seite dazu schreibt derselbe Weg wie die der Passwortabfrage.
    expect(usesLockPages(paused)).toBe(true);
    expect(PAUSE_LINE).toContain(LOCK_PAGE_DIR);
  });

  it('geht zurück, ohne eine Spur zu lassen', () => {
    const resumed = replaceService(paused, 'app', { ...toCreateInput(service), paused: false });
    expect(resumed).toBe(addService(base, INPUT));
  });

  it('gibt es weder für eine Weiterleitung noch für die Oberfläche', () => {
    const redirect = { ...INPUT, routes: [], servers: [], redirect: { to: 'https://example.org', keepPath: false, permanent: false } };
    expect(readServiceInput({ ...redirect, paused: true }).paused).toBe(false);
    expect(validateCreateInput({ ...redirect, paused: true })).not.toBeNull();
    const surface = { serviceId: 'app', scope: 'KUNDEN', host: 'app.example.org', url: 'https://app.example.org' };
    expect(refuseSurfaceUpdate(surface, 'app', ['app.example.org'], true)).not.toBeNull();
    expect(refuseSurfaceUpdate(surface, 'app', ['app.example.org'], false)).toBeNull();
  });

  it('zeigt eine Seite ohne Formular', () => {
    const page = renderLockPage('paused');
    expect(page).toContain('Gleich wieder da');
    expect(page).not.toMatch(/<form|type="password"/);
  });
});

describe('Vorschläge für ein Ziel', () => {
  it('nennt veröffentlichte Ports, einmal, ohne den eigenen Stack', () => {
    const port = (PublicPort: number, IP = '0.0.0.0', Type = 'tcp') => ({ IP, PublicPort, Type });
    const found = suggestionsFrom(
      [
        { Id: 'aaa', Names: ['/nextcloud'], Ports: [port(8080), port(8080, '::'), port(53, '0.0.0.0', 'udp'), { Type: 'tcp' }] },
        { Id: 'bbb', Names: ['/gitea'], Ports: [port(3000, '10.0.0.4'), port(7080)] },
        { Id: 'ccc111', Names: ['/strix'], Ports: [port(9000)] },
        { Id: 'ddd', Names: ['/strix-haproxy'], Ports: [port(80)] },
        { Id: 'eee', Names: ['/ohne-port'] },
      ],
      ['ccc111', 'strix-haproxy'],
      7080
    );
    expect(found).toEqual([
      { name: 'gitea', target: '10.0.0.4:3000' },
      { name: 'nextcloud', target: '127.0.0.1:8080' },
    ]);
  });
});

describe('Ob ein Ziel antwortet', () => {
  let server: net.Server | null = null;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it('erkennt einen offenen Port ohne HTTPS und einen geschlossenen', async () => {
    server = net.createServer((socket) => {
      socket.on('error', () => undefined);
      socket.once('data', () => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    expect(await checkTarget(`127.0.0.1:${port}`)).toMatchObject({ reachable: true, https: false });
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    expect(await checkTarget(`127.0.0.1:${port}`)).toEqual({ reachable: false, https: null, ms: null });
  });

  it('nimmt nur eine Adresse mit Port', async () => {
    for (const target of ['', 'nur-name', 'http://a:1', '10.0.0.5:99999', null]) {
      await expect(checkTarget(target)).rejects.toMatchObject({ status: 400 });
    }
  });
});
