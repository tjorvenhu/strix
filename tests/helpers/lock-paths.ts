/**
 * Pfade und was mit ihnen geschieht, wenn niemand angemeldet ist. Zweimal benutzt: im Test gegen die
 * Muster in JavaScript und in `scripts/verify-access.ts` gegen ein echtes HAProxy.
 */

export const PATH_EXCEPTIONS = {
  openPaths: ['/health', '/api/*', '/admin/offen', '/v1.0/*'],
  deniedPaths: ['/admin/*', '/api/intern/*', '/server.status'],
};

const cases = (expected: 'open' | 'login' | 'denied', paths: string[]) => paths.map((path) => ({ path, expected }));

export const PATH_CASES = [
  ...cases('open', ['/health', '/api/', '/api/x', '/api/x/y.json', '/api/a%20b', '/api/%C3%BC', '/api/.well-known', '/api/a..b', '/api/...', '/v1.0/x']),
  ...cases('login', [
    '/', '/health/', '/healthz', '/Health', '/api', '/apifoo', '/API/x', '/x/api/y', '/v1x0/x', '/administrator', '/admins', '/serverxstatus',
    // Nichts davon ist sicher, und nichts davon ist offen.
    '//api/x', '/api//x', '/api/x//', '/api/a%2fb', '/api/a%2Fb', '/api/a%252fb', '/api/a;b', '/api/a%3bb',
  ]),
  ...cases('denied', [
    '/admin', '/admin/', '/admin/x', '/ADMIN/x', '/%61dmin/x', '/%2561dmin/x', '//admin/x', '/admin//x', '/admin;a=1/x', '/;a/admin', '/admin%2fx', '/admin/offen',
    '/server.status', '/server.status/', '/Server.Status', '/server%2estatus', '/server.status;x',
    '/api/intern/x', '/api//intern/x', '/api/%69ntern/x', '/api/intern',
    // Auflösen könnte die Anwendung sie zu etwas anderem.
    '/api/../admin', '/api/%2e%2e/admin', '/api/%2E%2E/admin', '/api/.%2e/admin', '/api/..%2fadmin', '/api/%2e%2e%2fadmin', '/api/%252e%252e/admin', '/api/..;/admin',
    '/api/..%5cadmin', '/api/a%5cb', '/api/%252e', '/api/..', '/./admin', '/x/..', '/api/a%00b', '/x%00/../admin', '/x%2500/%2e%2e/admin', '/api/%c0%ae%c0%ae/admin', '/api/%zz', '/api/%u002e', '/api/x%', '/admin/%zz', '/admin/100%25',
  ]),
];
