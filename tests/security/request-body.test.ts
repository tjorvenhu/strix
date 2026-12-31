import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { jsonBody, publicJsonBody } from '@/lib/api';
import nextConfig from '@/next.config';

const post = (body: string, type?: string) =>
  new Request('http://strix.test/api/x', { method: 'POST', body, ...(type ? { headers: { 'content-type': type } } : {}) });

describe('jsonBody', () => {
  it('nimmt nur ein Objekt: `null` ließe die Route abstürzen', async () => {
    for (const body of ['null', '[]', '1', '"x"', '{', '']) {
      await expect(jsonBody(post(body, 'application/json')), body).rejects.toMatchObject({ status: 400 });
    }
    await expect(jsonBody(post('{"a":1}', 'application/json'))).resolves.toEqual({ a: 1 });
  });

  it('fragt nicht nach der Art: Skripte an der API schicken sie nicht immer', async () => {
    await expect(jsonBody(post('{"a":1}'))).resolves.toEqual({ a: 1 });
  });
});

describe('publicJsonBody', () => {
  it('lehnt ab, was ein Formular auf einer fremden Seite schicken kann', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', undefined]) {
      await expect(publicJsonBody(post('{"a":1}', type)), String(type)).rejects.toMatchObject({ status: 415 });
    }
    await expect(publicJsonBody(post('{"a":1}', 'application/json; charset=utf-8'))).resolves.toEqual({ a: 1 });
  });

  it.each(['auth/login', 'auth/forgot-password', 'auth/reset-password', 'auth/passkey/login/verify', 'setup'])(
    '%s kann kein CSRF-Token prüfen und nimmt sie',
    (route) => {
      const source = readFileSync(`app/api/${route}/route.ts`, 'utf8');
      expect(source).toContain('await publicJsonBody<');
      expect(source).not.toContain('await jsonBody');
    }
  );
});

describe('Kopfzeilen', async () => {
  const rules = await nextConfig.headers!();
  const csp = (source: string) =>
    rules.find((rule) => rule.source === source)?.headers.find((header) => header.key === 'Content-Security-Policy')?.value;

  it('halten Formulare und Basisadresse auf der eigenen Seite', () => {
    expect(csp('/(.*)')).toContain("form-action 'self'");
    expect(csp('/(.*)')).toContain("base-uri 'none'");
    expect(csp('/(.*)')).toContain("object-src 'none'");
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('lassen die Anmeldung vor einer Website weiterleiten, wohin die Website will', () => {
    expect(csp('/api/access/:path*')).toContain("default-src 'self'");
    expect(csp('/api/access/:path*')).not.toContain('form-action');
  });
});
