import { describe, expect, it } from 'vitest';
import { accessIcon, type AccessLook } from '@/lib/auth/access-page';
import { bytesToBase64, defaultPageDesign, type PageDesign } from '@/lib/haproxy/page-design';

/** Das Symbol im Tab der Anmeldung vor einer Website gehört zum Aussehen der Seite. */

const svg = (text: string, box = '0 0 40 40') => ({
  mime: 'image/svg+xml' as const,
  data: bytesToBase64(new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"><title>${text}</title></svg>`)),
});
const look = (shared: Partial<PageDesign> = {}, icon: string | null = null): AccessLook => ({ shared: { ...defaultPageDesign(), mode: 'designed', ...shared }, brand: null, icon });
const shown = (value: AccessLook) => {
  const [head, ...rest] = accessIcon(value).split(',');
  return head.endsWith(';base64') ? atob(rest.join(',')) : decodeURIComponent(rest.join(','));
};

describe('Symbol im Tab vor einer Website', () => {
  it('nimmt das der Darstellung, dann Name, Logo und zuletzt das Zeichen von Strix', () => {
    const logo = { kind: 'custom' as const, ...svg('logo') };
    expect(accessIcon(look({ brand: 'Acme', logo }, 'data:image/png;base64,AAAA'))).toBe('data:image/png;base64,AAAA');
    expect(shown(look({ brand: 'Acme', logo, colors: { accent: '#7c3aed', background: null, text: null } }))).toMatch(/#7c3aed.*>A<\/text>/);
    expect(shown(look({ logo }))).toContain('logo');
    expect(shown(look())).toContain('viewBox="2 2 60 60"');
  });

  it('schneidet ein breites Logo auf sein linkes Quadrat zu', () => {
    expect(shown(look({ logo: { kind: 'custom', ...svg('breit', '0 0 160 40') } }))).toContain('<image width="256" height="64"');
    expect(shown(look({ logo: { kind: 'custom', ...svg('fast', '0 0 44 40') } }))).not.toContain('<image');
  });
});
