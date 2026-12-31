import { describe, expect, it } from 'vitest';
import { loginUrl, returnPathFrom, safeReturnPath } from '@/ui/tool/returnPath';

/** Nach der Anmeldung geht es dorthin zurück, wo die Sitzung endete, und nie auf eine fremde Seite. */

const HOME = '/dashboard';

describe('safeReturnPath', () => {
  it.each(['/dns', '/reverse-proxy?gruppe=intern', '/zugriff?bereich=laender#oben', '/reverse-proxy?q=a%20b'])('folgt %s', (path) => {
    expect(safeReturnPath(path, HOME)).toBe(path);
  });

  it.each([
    null,
    '',
    'dns',
    'https://example.org',
    'javascript:alert(1)',
    '//example.org',
    '///example.org',
    '/\\example.org',
    '\\\\example.org',
    '/dns\\..',
    '/\t/example.org',
    '/\n/example.org',
    '/..//example.org',
    '/a/..//example.org',
    '/dns//example.org',
    ' /dns',
    `/${'a'.repeat(2_000)}`,
  ])('folgt %j nicht', (path) => {
    expect(safeReturnPath(path, HOME)).toBe(HOME);
  });

  it.each(['/login', '/login?weiter=/login', '/setup', '/reset-password?token=x', '/api/backup'])('führt nicht auf %s', (path) => {
    expect(safeReturnPath(path, HOME)).toBe(HOME);
  });

  it('verwechselt keine Seite, die nur so anfängt', () => {
    expect(safeReturnPath('/login-hilfe', HOME)).toBe('/login-hilfe');
  });
});

describe('Hin und zurück', () => {
  it('trägt die Stelle durch die Anmeldung', () => {
    const url = loginUrl('/login', '/reverse-proxy?gruppe=a&dienst=b', HOME);
    expect(returnPathFrom(url.slice(url.indexOf('?')), HOME)).toBe('/reverse-proxy?gruppe=a&dienst=b');
  });

  it('nennt die Übersicht nicht, dorthin geht es ohnehin', () => {
    expect(loginUrl('/login', HOME, HOME)).toBe('/login');
    expect(returnPathFrom('', HOME)).toBe(HOME);
    expect(returnPathFrom('?weiter=%2F%2Fexample.org', HOME)).toBe(HOME);
  });
});
