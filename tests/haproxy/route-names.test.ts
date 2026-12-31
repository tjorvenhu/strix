import { describe, expect, it } from 'vitest';
import { routeNames, type RouteRow } from '@/components/reverse-proxy/AdvancedTab';
import { isValidRouteName, suggestRouteName } from '@/lib/haproxy/config';

const row = (path: string, name = ''): RouteRow => ({
  name,
  paths: [path],
  servers: [{ name: '', target: '10.10.0.5:6002' }],
  check: true,
  backendTls: 'off',
  backendVerifyHost: '', sendProxy: null, rewrite: { mode: 'keep', from: '', to: '' },
});

describe('Der Name einer Pfad-Regel', () => {
  it('entsteht aus dem Pfad und ist immer gültig', () => {
    expect(suggestRouteName('/terminal/ws', new Set())).toBe('terminal_ws');
    for (const path of ['', '/', '/9/', '/Über-uns/', `/${'a'.repeat(90)}`, '/.well-known/x', '/__']) {
      expect(isValidRouteName(suggestRouteName(path, new Set())), path).toBe(true);
    }
  });

  it('ist je Eintrag einmalig, auch neben selbst vergebenen', () => {
    expect(routeNames([row('/api'), row('/api/'), row('/x', 'api_2'), row('/ws', ' Live ')])).toEqual(['api', 'api_3', 'api_2', 'live']);
  });
});
