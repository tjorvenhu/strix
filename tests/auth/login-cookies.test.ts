import { describe, expect, it, vi } from 'vitest';
import { ok } from '@/lib/api';
import { forwardAuthCookies } from '@/lib/auth/passkeys';
import { setLocaleCookie } from '@/lib/i18n/server';

vi.mock('@/lib/auth/config', () => ({ auth: vi.fn(), sessionHeaders: vi.fn() }));

/** Wer am Konto eine Sprache gewählt hat, bekam nach dem Passwort keine Sitzung: ihr Cookie fiel aus der Antwort. */
describe('Cookies der Anmeldung', () => {
  const session = new Headers();
  session.append('set-cookie', 'strix.session_token=abc; Path=/; HttpOnly');
  session.append('set-cookie', 'strix.session_data=def; Path=/; HttpOnly');

  const names = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split('=')[0]).sort();

  it('Sitzung und Sprache kommen beide an, in jeder Reihenfolge', () => {
    const first = ok({});
    forwardAuthCookies(session, first);
    setLocaleCookie(first, 'en');
    expect(names(first)).toEqual(['strix-lang', 'strix.session_data', 'strix.session_token']);

    const second = ok({});
    setLocaleCookie(second, 'en');
    forwardAuthCookies(session, second);
    expect(names(second)).toEqual(names(first));
  });

  it('ohne gewählte Sprache bleibt es bei der Sitzung', () => {
    const response = ok({});
    forwardAuthCookies(session, response);
    setLocaleCookie(response, null);
    expect(names(response)).toEqual(['strix.session_data', 'strix.session_token']);
  });
});
