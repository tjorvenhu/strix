import { describe, expect, it } from 'vitest';
import { accessIcon, type AccessLook } from '@/lib/auth/access-page';
import { bytesToBase64, defaultPageDesign, parsePageDesign, type PageDesign } from '@/lib/haproxy/page-design';
import { grantedPage } from '@/lib/portal/granted-page';

/** Das Symbol im Tab gehört zum Aussehen der Seite, und die Liste zeigt, was eine Website ist und was ein Port. */

const svg = (text: string) => ({ mime: 'image/svg+xml' as const, data: bytesToBase64(new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><title>${text}</title></svg>`)) });
const look = (portal: Partial<PageDesign> | null, over: Partial<AccessLook> = {}): AccessLook => ({
  portal: portal && { ...defaultPageDesign(), mode: 'designed', ...portal },
  shared: defaultPageDesign(),
  brand: null,
  icon: null,
  ...over,
});
const shown = (value: AccessLook) => {
  const [head, ...rest] = accessIcon(value).split(',');
  return head.endsWith(';base64') ? atob(rest.join(',')) : decodeURIComponent(rest.join(','));
};

describe('Symbol im Tab der Portalseite', () => {
  it('nimmt das eigene, dann das der Darstellung, dann Name, Logo und zuletzt das Zeichen von Strix', () => {
    const logo = { kind: 'custom' as const, ...svg('logo') };
    expect(shown(look({ icon: svg('eigenes'), brand: 'Acme', logo }, { icon: 'data:image/png;base64,AAAA' }))).toContain('eigenes');
    expect(accessIcon(look({ brand: 'Acme', logo }, { icon: 'data:image/png;base64,AAAA' }))).toBe('data:image/png;base64,AAAA');
    expect(shown(look({ brand: 'Acme', logo, colors: { accent: '#7c3aed', background: null, text: null } }))).toMatch(/#7c3aed.*>A<\/text>/);
    expect(shown(look({ logo }))).toContain('logo');
    expect(shown(look(null))).toContain('viewBox="2 2 60 60"');
  });

  it('schneidet ein breites Logo auf sein linkes Quadrat zu', () => {
    const sized = (width: number) => ({ kind: 'custom' as const, mime: 'image/svg+xml' as const, data: bytesToBase64(new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 40"/>`)) });
    expect(shown(look({ logo: sized(160) }))).toContain('<image width="256" height="64"');
    expect(shown(look({ logo: sized(44) }))).not.toContain('<image');
  });

  it('gilt nur für die eigene Gestaltung des Portals', () => {
    const standard = look(null);
    expect(accessIcon({ ...standard, portal: { ...defaultPageDesign(), icon: svg('eigenes') } })).toBe(accessIcon(standard));
  });

  it('wird geprüft wie ein Logo, und ohne eines fehlt das Feld', () => {
    const read = (icon: unknown) => parsePageDesign({ ...defaultPageDesign(), icon });
    expect(read({ mime: 'image/png', data: 'QUJD' }).ok).toBe(false);
    expect(read(svg('x'))).toMatchObject({ ok: true, design: { icon: { mime: 'image/svg+xml' } } });
    const none = read(null);
    expect(none.ok && 'icon' in none.design).toBe(false);
  });
});

it('zeigt an Website und Port verschiedene Zeichen', () => {
  const icons = (icon: 'website' | 'port') => /<svg.*?<\/svg>/.exec(grantedPage([], [{ name: 'x.example.org', href: null, icon }]).body)?.[0];
  expect(icons('website')).toBeTruthy();
  expect(icons('port')).toBeTruthy();
  expect(icons('website')).not.toBe(icons('port'));
});
