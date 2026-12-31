/**
 * Geprüft wird die zusammengebaute Konfiguration, nicht ein laufender
 * Anmeldevorgang: was hier schiefgeht, geht beim Zusammenbauen schief.
 */

import { describe, expect, it } from 'vitest';
import {
  createAuth,
  passkeyApi,
  PASSKEY_NEEDS_USER_VERIFICATION,
  type AuthOptions,
} from '@/lib/auth/core/index';

function baseOptions(over: Partial<AuthOptions> = {}): AuthOptions {
  return {
    db: {},
    appName: 'Test',
    secret: 'x'.repeat(40),
    baseURL: 'https://example.test',
    resetPasswordUrl: (token) => `https://example.test/neu?token=${token}`,
    sendMail: async () => undefined,
    ...over,
  };
}

/** Better-Auth hängt die übergebenen Optionen als `options` an die Instanz. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function optionsOf(auth: unknown): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (auth as any).options;
}

describe('Vorgaben', () => {
  it('beendet alle Sitzungen beim Zurücksetzen des Passworts', () => {
    const auth = createAuth(baseOptions());
    // Ohne das läuft die Sitzung dessen weiter, wegen dem zurückgesetzt wurde.
    expect(optionsOf(auth).emailAndPassword.revokeSessionsOnPasswordReset).toBe(true);
  });

  it('hält Frist des Links und Mindestlänge fest', () => {
    const block = optionsOf(createAuth(baseOptions())).emailAndPassword;
    expect(typeof block.sendResetPassword).toBe('function');
    expect(block.minPasswordLength).toBe(10);
    expect(block.resetPasswordTokenExpiresIn).toBe(3600);
  });
});

describe('Passkeys', () => {
  const passkey = { rpID: 'example.test' };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pluginOf = (auth: unknown): any => optionsOf(auth).plugins.find((p: { id: string }) => p.id === 'passkey');

  it('gibt es ohne die Option nicht', () => {
    const auth = createAuth(baseOptions());
    expect(optionsOf(auth).plugins.map((plugin: { id: string }) => plugin.id)).toEqual(['strix-external-sign-in']);
    expect(() => passkeyApi(auth)).toThrow(/keine Passkeys/);
  });

  it('bindet sie an die genannte Domain und an die Herkunft aus baseURL', () => {
    const plugin = pluginOf(createAuth(baseOptions({ passkey })));
    expect(plugin.options.rpID).toBe('example.test');
    expect(plugin.options.origin).toBe('https://example.test');
    expect(plugin.options.rpName).toBe('Test');
  });

  it('stellt die Endpunkte über passkeyApi bereit', () => {
    const api = passkeyApi(createAuth(baseOptions({ passkey })));
    for (const name of [
      'generatePasskeyRegistrationOptions',
      'verifyPasskeyRegistration',
      'generatePasskeyAuthenticationOptions',
      'verifyPasskeyAuthentication',
      'listPasskeys',
      'deletePasskey',
      'updatePasskey',
    ] as const) {
      expect(typeof api[name], name).toBe('function');
    }
  });

  /**
   * Eine Anmeldung per Passkey gilt als beide Faktoren. Das stimmt nur, wenn
   * das Gerät die Person geprüft hat. Das Plugin fragt nur „bevorzugt" danach
   * und prüft es nicht: ohne diese beiden Haken genügte es, einen
   * Sicherheitsschlüssel zu berühren.
   */
  it('verlangt beim Hinterlegen einen auffindbaren Passkey mit Bestätigung der Person', () => {
    const plugin = pluginOf(createAuth(baseOptions({ passkey })));
    expect(plugin.options.authenticatorSelection).toEqual({ residentKey: 'required', userVerification: 'required' });
  });

  it('lehnt eine Anmeldung ab, bei der das Gerät die Person nicht bestätigt hat', () => {
    const { authentication } = pluginOf(createAuth(baseOptions({ passkey }))).options;
    expect(() => authentication.afterVerification({ verification: { authenticationInfo: { userVerified: false } } })).toThrow(
      PASSKEY_NEEDS_USER_VERIFICATION
    );
    expect(() => authentication.afterVerification({ verification: { authenticationInfo: { userVerified: true } } })).not.toThrow();
  });

  it('lehnt das Hinterlegen ohne Bestätigung der Person ab', () => {
    const { registration } = pluginOf(createAuth(baseOptions({ passkey }))).options;
    expect(() => registration.afterVerification({ verification: { registrationInfo: { userVerified: false } } })).toThrow(
      PASSKEY_NEEDS_USER_VERIFICATION
    );
    expect(() => registration.afterVerification({ verification: {} })).toThrow(PASSKEY_NEEDS_USER_VERIFICATION);
    expect(() => registration.afterVerification({ verification: { registrationInfo: { userVerified: true } } })).not.toThrow();
  });
});
