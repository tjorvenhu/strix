import type { SyncData } from '@/lib/sync/data';

/**
 * Ein Datenteil, wie ihn ein Hauptknoten packt: zwei Konten (eines mit zweitem
 * Faktor und Passkey), die Einstellungen, eine Zone, ein API-Key.
 * Jeder Aufruf liefert eine eigene Kopie, die der Test ändern darf.
 */
export function sampleSyncData(): SyncData {
  return {
    accounts: {
      users: [
        { id: 'user-a', name: 'Ada', email: 'ada@example.org', emailVerified: true, image: null, createdAt: '2026-11-01T08:00:00.000Z', role: 'all', blocked: false },
        { id: 'user-b', name: 'Ben', email: 'ben@example.org', emailVerified: true, image: null, createdAt: '2026-11-02T08:00:00.000Z', role: 'all', blocked: false },
      ],
      accounts: [
        { id: 'acc-a', accountId: 'user-a', providerId: 'credential', userId: 'user-a', password: 'salz-a:hash-a', createdAt: '2026-11-01T08:00:00.000Z' },
        { id: 'acc-b', accountId: 'user-b', providerId: 'credential', userId: 'user-b', password: 'salz-b:hash-b', createdAt: '2026-11-02T08:00:00.000Z' },
      ],
      passkeys: [
        {
          id: 'pk-a',
          name: 'Laptop',
          publicKey: 'cHVibGlj',
          userId: 'user-a',
          credentialId: 'cred-a',
          counter: 4,
          deviceType: 'multiDevice',
          backedUp: true,
          transports: 'internal',
          createdAt: '2026-11-03T08:00:00.000Z',
          aaguid: null,
        },
      ],
      twoFactor: [
        { userId: 'user-a', secret: 'JBSWY3DPEHPK3PXP', enabled: true, recoveryCodes: ['h2', 'h1'], recoveryCodesCreatedAt: '2026-11-03T09:00:00.000Z' },
      ],
      providers: [
        {
          id: 'idp-a',
          settings: { name: 'Firma', kind: 'keycloak', issuer: 'https://sso.example.org/realms/firma', clientId: 'strix', enabled: true, autoCreate: true, allowedDomains: ['example.org'], allowedGroups: [], groupsClaim: 'groups' },
          clientSecret: 'geheim-beim-anbieter',
        },
      ],
      identities: [{ id: 'verbindung-a', provider: 'idp-a', userId: 'user-b', subject: 's-1', email: 'ben@example.org', groups: ['technik'] }],
      groups: [{ id: 'gruppe-a', group: { name: 'Technik', role: 'proxy', members: ['user-b'], claims: [{ provider: 'idp-a', value: 'technik' }] } }],
    },
    settings: {
      acmeEmail: 'acme@example.org',
      publicUrl: 'https://strix.example.org',
      smtpHost: 'mail.example.org',
      smtpPort: 587,
      smtpSecurity: 'starttls',
      smtpUser: 'strix',
      smtpPass: 'geheim',
      mailFrom: 'Strix <strix@example.org>',
      notifyRecipients: ['ops@example.org'],
      notifyEvents: { sync_failed: true } as SyncData['settings']['notifyEvents'],
      mailLocale: 'de',
      exposure: 'public',
      experimental: ['patterns', 'behaviour', 'lists', 'bot'],
      shieldParked: null,
      certificateSource: 'acme',
      acmeDirectory: null,
      acmeHttpReachable: false,
    oidcReturnHost: null,
    portalMinutes: 60,
      dnsWait: 60,
    },
    channels: [
      {
        id: 'chan-a',
        name: 'Bereitschaft',
        kind: 'slack',
        enabled: true,
        events: ['haproxy_down', 'backend_down'],
        access: '{"url":"https://hooks.example.org/services/abc"}',
      },
    ],
    dnsZones: [{ id: 'zone-a', provider: 'cloudflare', name: 'example.org', zoneId: 'cf-1', access: 'token-a' }],
    dnsDelegations: [{ id: 'delegation-a', domain: 'example.com', kind: 'acme-dns', target: 'a1b2.auth.example.net', server: 'https://auth.example.net', access: 'acme-dns-a' }],
    serviceTokens: [
      {
        id: 'tok-a',
        name: 'deploy',
        tokenHash: 'a'.repeat(64),
        prefix: 'strix_abcdefg',
        description: null,
        createdBy: 'ada@example.org',
        revokedAt: null,
        scopes: null,
        areas: null,
        allowedIps: null,
      },
    ],
  };
}
