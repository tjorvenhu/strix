import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HaproxyService } from '@/lib/haproxy/config';

/** Der Rumpf der Anmeldung vor einer Website: jeder erreicht sie, also wird er nur begrenzt gelesen. */

const checkCredentials = vi.hoisted(() => vi.fn(async (_email: string, _password: string) => null));
vi.mock('@/lib/audit', () => ({ getClientIP: () => '203.0.113.7', logAudit: async () => undefined }));
vi.mock('@/lib/haproxy/page-design-store', async () => {
  const { defaultPageDesign } = await import('@/lib/haproxy/page-design');
  return { loadPageDesign: async () => defaultPageDesign() };
});
vi.mock('@/lib/auth/users', () => ({ checkCredentials, getUser: vi.fn(), recordLogin: vi.fn() }));
vi.mock('@/lib/auth/login-guard', () => ({ FAILURE_WINDOW_MS: 1, failureKeyFor: (account: string) => account, loginLocked: async () => false }));
vi.mock('@/lib/auth/site-access', () => ({ issueAccess: vi.fn(), issueTicket: vi.fn(), readTicket: vi.fn(), safeReturn: () => '/' }));
vi.mock('@/lib/auth/roles', () => ({ roleOf: async () => 'website' }));
vi.mock('@/lib/auth/oidc/surface', () => ({ auditNewIdentity: vi.fn() }));
vi.mock('@/lib/auth/oidc/flow', () => ({}));
vi.mock('@/lib/auth/groups', () => ({ loginProviders: async () => [] }));
vi.mock('@/lib/haproxy/site-access-refresh', () => ({ refreshSiteAccess: vi.fn() }));
vi.mock('@/lib/two-factor', () => ({ has2FAEnabled: vi.fn(), consumeTOTPCode: vi.fn(), consumeRecoveryCode: vi.fn() }));

const { submitSiteLogin } = await import('@/lib/auth/site-login');

const TYPE = 'application/x-www-form-urlencoded';
const submit = (body: BodyInit, headers: Record<string, string> = {}) =>
  submitSiteLogin(
    new Request('http://strix/api/access/login', { method: 'POST', body, headers: { 'Content-Type': TYPE, ...headers }, duplex: 'half' } as RequestInit),
    {} as HaproxyService,
    'wiki.example.org'
  );

beforeEach(() => checkCredentials.mockClear());

describe('submitSiteLogin', () => {
  it('liest das Formular, wie der Browser es schickt', async () => {
    expect((await submit('email=a%40example.org&password=geh%C3%A4im')).status).toBe(401);
    expect(checkCredentials).toHaveBeenCalledWith('a@example.org', 'gehäim');
  });

  it('hört bei einem zu großen Rumpf auf zu lesen, auch ohne Angabe der Länge', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 4096;
        controller.enqueue(new Uint8Array(4096).fill(97));
        if (sent > 4 * 1024 * 1024) controller.close();
      },
    });
    expect((await submit(endless)).status).toBe(400);
    expect(sent).toBeLessThan(64 * 1024);
    expect(checkCredentials).not.toHaveBeenCalled();
  });

  it('lehnt eine angekündigte Größe ab, ohne zu lesen', async () => {
    expect((await submit('email=a', { 'Content-Length': String(1024 * 1024) })).status).toBe(400);
    expect(checkCredentials).not.toHaveBeenCalled();
  });
});
