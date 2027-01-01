import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultBranding } from '@/lib/branding/branding';
import { signInPage } from '@/lib/auth/access-page';
import { portalBrand, portalDocument, STRIX_FAVICON } from '@/lib/portal/document';
import { grantedPage } from '@/lib/portal/granted-page';
import { PORTAL_TOKENS } from '@/ui/static/portal';

/** Die Seiten des Captive Portals: im Design der Oberfläche, aber ohne deren Dateien. */

const strix = portalBrand(defaultBranding(), null, null);
const signIn = (locale: 'de' | 'en' = 'de', email?: string) => portalDocument(signInPage({ portal: true, providers: [], email, address: '203.0.113.7' }), strix, locale);

describe('Captive Portal', () => {
  it('hat die hellen Farben der Oberfläche', () => {
    const css = readFileSync('ui/css/08-shell-tokens.css', 'utf8');
    for (const [name, value] of Object.entries(PORTAL_TOKENS)) {
      expect(new RegExp(`${name}: light-dark\\((#[0-9a-f]{6}),`).exec(css)?.[1], name).toBe(value);
    }
  });

  it('trägt das Favicon von Strix, mit eigener Darstellung das daraus', () => {
    expect(STRIX_FAVICON).toBe(readFileSync('public/favicon.svg', 'utf8').trim());
    expect(signIn()).toContain(`<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(STRIX_FAVICON).replaceAll("'", '&#39;')}">`);
    expect(decodeURIComponent(portalBrand({ ...defaultBranding(), name: 'Acme' }, null, null).icon)).toContain('>A</text>');
    expect(portalBrand(defaultBranding(), null, { mime: 'image/png', data: 'AAAA' }).icon).toBe('data:image/png;base64,AAAA');
  });

  it('lädt nichts nach und maskiert, was nicht von Strix kommt', () => {
    const pages = [signIn('en', '"><script>x'), portalDocument(grantedPage([{ address: '203.0.113.7', minutes: 60 }], [{ name: '<b>SSH', note: 'vpn.example.org:22', href: null, icon: 'port' }]), strix, 'de')];
    for (const html of pages) {
      expect(html.replace(/url\(data:[^)]*\)/g, '')).not.toMatch(/url\(|<link(?! rel="icon" href="data:)| src="(?!data:)/);
      expect(html).not.toMatch(/"><script>x|<b>SSH/);
    }
    expect(pages[0]).toContain('<html lang="en">');
  });

  it('öffnet eine Website und bietet die Adresse eines Ports zum Kopieren an', () => {
    const { body } = grantedPage([], [
      { name: 'wiki.example.org', href: 'https://wiki.example.org', icon: 'website' },
      { name: 'SSH', note: 'vpn.example.org:2222', href: null, icon: 'port' },
    ]);
    expect(body).toContain('href="https://wiki.example.org" target="_blank"');
    expect(body.match(/data-copy="[^"]*"/g)).toEqual(['data-copy="vpn.example.org:2222"']);
  });
});
