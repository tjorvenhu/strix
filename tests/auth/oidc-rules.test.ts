import { describe, expect, it } from 'vitest';
import {
  groupsFrom, groupsOf, identityFrom, isLoginProblem, normalizeIssuer, readProviderSettings, refusedBy, strongestRole, validateIssuer, validateProvider, widensToAll, type ProviderSettings,
} from '@/lib/auth/oidc/rules';

const PROVIDER: ProviderSettings = {
  name: 'Firma', kind: 'keycloak', issuer: 'https://sso.example.org/realms/firma', clientId: 'strix', enabled: true, autoCreate: true,
  allowedDomains: [], allowedGroups: [], groupsClaim: 'groups',
};
const text = (message: { text: string } | null) => message?.text ?? null;

describe('Adresse des Anbieters', () => {
  it('nimmt sie, wie sie kopiert wird', () => {
    expect(normalizeIssuer(' https://sso.example.org/realms/a/.well-known/openid-configuration ')).toBe('https://sso.example.org/realms/a');
    // Bei Authentik gehört der Schrägstrich am Ende zum Namen.
    expect(normalizeIssuer('https://auth.example.org/application/o/strix/')).toBe('https://auth.example.org/application/o/strix/');
    expect(validateIssuer('https://sso.example.org/realms/a')).toBeNull();
  });

  it.each([
    ['http://sso.example.org', 'https://'],
    ['https://login.microsoftonline.com/<tenant-id>/v2.0', 'Platzhalter'],
    ['https://login.microsoftonline.com/common/v2.0', 'Tenant-ID'],
    ['https://ada:geheim@sso.example.org', 'nur aus Domain und Pfad'],
    ['sso.example.org', 'keine gültige Adresse'],
  ])('lehnt %s ab', (issuer, reason) => expect(text(validateIssuer(issuer))).toContain(reason));
});

describe('ein Anbieter', () => {
  it('lässt bei Google nicht jeden mit einem Google-Konto herein', () => {
    const google = { ...PROVIDER, kind: 'google' as const, issuer: 'https://accounts.google.com', groupsClaim: '' };
    expect(text(validateProvider(google))).toContain('Mail-Domain');
    expect(validateProvider({ ...google, allowedDomains: ['example.org'] })).toBeNull();
    expect(validateProvider({ ...google, autoCreate: false })).toBeNull();
  });

  it('behält beim Ändern, was fehlt, und legt neue Konten nur auf Wunsch an', () => {
    expect(readProviderSettings({ name: 'Neu' }, PROVIDER)).toEqual({ ...PROVIDER, name: 'Neu' });
    expect(readProviderSettings({ kind: 'authentik' }, null)).toMatchObject({ enabled: true, autoCreate: false, groupsClaim: 'groups' });
    expect(readProviderSettings({ allowedDomains: ['@Example.org', 'example.org', ''] }, null).allowedDomains).toEqual(['example.org']);
  });
});

describe('was der Anbieter schickt', () => {
  it('unterscheidet „keine Gruppe“ von „keine Auskunft“', () => {
    expect(groupsFrom({ groups: ['a', 'b', 'a'] }, 'groups')).toEqual(['a', 'b']);
    expect(groupsFrom({}, 'groups')).toEqual([]);
    expect(groupsFrom({ groups: ['a'] }, '')).toBeNull();
    // Entra mit zu vielen Gruppen.
    expect(groupsFrom({ _claim_names: { groups: 'src1' } }, 'groups')).toBeNull();
    expect(groupsFrom({ realm_access: { roles: ['admin'] } }, 'realm_access.roles')).toEqual(['admin']);
    expect(groupsFrom({ 'https://example.org/groups': ['x'] }, 'https://example.org/groups')).toEqual(['x']);
  });

  it('hält den Anmeldenamen nie für eine bestätigte Adresse', () => {
    expect(identityFrom({ sub: '1', preferred_username: 'Ada@Example.org', email_verified: true }, 'groups')).toMatchObject({ email: 'ada@example.org', emailVerified: false });
    expect(identityFrom({ sub: '1', email: 'ada@example.org', email_verified: 'true', given_name: 'Ada', family_name: 'L' }, '')).toMatchObject({ emailVerified: true, name: 'Ada L' });
    expect(identityFrom({ sub: '1', email: 'ada@example.org' }, '').emailVerified).toBe(false);
  });

  it('lässt nur Zugelassene herein', () => {
    const ada = identityFrom({ sub: '1', email: 'ada@example.org', email_verified: true, groups: ['strix'] }, 'groups');
    expect(refusedBy(PROVIDER, ada)).toBeNull();
    expect(refusedBy({ ...PROVIDER, allowedDomains: ['firma.example'] }, ada)).toBe('domain');
    expect(refusedBy({ ...PROVIDER, allowedDomains: ['example.org'] }, { ...ada, emailVerified: false })).toBe('unverified');
    expect(refusedBy({ ...PROVIDER, kind: 'entra', allowedDomains: ['example.org'] }, { ...ada, emailVerified: false })).toBeNull();
    expect(refusedBy({ ...PROVIDER, allowedGroups: ['chef'] }, ada)).toBe('group');
    expect(refusedBy({ ...PROVIDER, allowedGroups: ['strix'] }, ada)).toBeNull();
    expect(refusedBy({ ...PROVIDER, allowedGroups: ['strix'] }, { ...ada, groups: null })).toBe('groups_unknown');
  });
});

describe('Benutzergruppen', () => {
  const groups = [
    { id: 'hand', members: ['ada'], claims: [], role: null },
    { id: 'technik', members: [], claims: [{ provider: 'p1', value: 'tech' }], role: 'proxy' as const },
  ];

  it('zählen von Hand Zugeordnete und die des richtigen Anbieters', () => {
    expect(groupsOf('ada', groups, []).map((group) => group.id)).toEqual(['hand']);
    expect(groupsOf('ben', groups, [{ provider: 'p1', userId: 'ben', groups: ['tech'] }]).map((group) => group.id)).toEqual(['technik']);
    // Dieselbe Bezeichnung bei einem anderen Anbieter ist eine andere Gruppe.
    expect(groupsOf('ben', groups, [{ provider: 'p2', userId: 'ben', groups: ['tech'] }])).toEqual([]);
    expect(groupsOf('ben', groups, [{ provider: 'p1', userId: 'ben', groups: null }])).toEqual([]);
  });

  it('geben mehr, nie weniger', () => {
    expect(strongestRole('website', [{ role: 'proxy' }, { role: 'read' }])).toBe('proxy');
    expect(strongestRole('all', [{ role: 'read' }])).toBe('all');
    expect(strongestRole('read', [{ role: null }])).toBe('read');
  });

  it('verlangen das Passwort, sobald jemand Neues alles dürfte', () => {
    const base = { name: 'Technik', role: 'all' as const, members: ['ada'], claims: [{ provider: 'p1', value: 'tech' }] };
    expect(widensToAll(base, { ...base, name: 'Neu', members: [] })).toBe(false);
    expect(widensToAll(base, { ...base, members: ['ada', 'ben'] })).toBe(true);
    expect(widensToAll(base, { ...base, claims: [{ provider: 'p1', value: 'alle' }] })).toBe(true);
    expect(widensToAll({ ...base, role: 'proxy' }, base)).toBe(true);
    expect(widensToAll(base, { ...base, role: 'proxy', members: ['ada', 'ben'] })).toBe(false);
  });
});

it('zeigt auf der Anmeldeseite nur bekannte Gründe', () => {
  expect(isLoginProblem('abgelaufen')).toBe(true);
  for (const bad of ['', 'constructor', '<b>', null]) expect(isLoginProblem(bad)).toBe(false);
});
