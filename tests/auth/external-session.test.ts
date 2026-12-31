import { describe, expect, it } from 'vitest';
import { externalExpired, externalToken, justSignedIn, provenFresh } from '@/lib/auth/external-session';

const HOUR = 60 * 60 * 1000;

describe('Sitzungen über einen Anbieter', () => {
  it('enden nach einem Tag, die mit Passwort nicht', () => {
    for (const fresh of [true, false]) {
      expect(externalExpired(externalToken(fresh), 0, 23 * HOUR)).toBe(false);
      expect(externalExpired(externalToken(fresh), 0, 24 * HOUR)).toBe(true);
    }
    expect(externalExpired('a1B2c3', 0, 48 * HOUR)).toBe(false);
  });

  it('sind frisch, wenn der Anbieter eben gefragt hat', () => {
    const now = 1_800_000_000_000;
    expect(justSignedIn({ auth_time: now / 1000 - 60 }, false, now)).toBe(true);
    // Verlangt, aber still wieder angemeldet: die Angabe gilt.
    expect(justSignedIn({ auth_time: now / 1000 - 3600 }, true, now)).toBe(false);
    expect(justSignedIn({}, true, now)).toBe(true);
    expect(justSignedIn({}, false, now)).toBe(false);
    expect(provenFresh(externalToken(true))).toBe(true);
    expect(provenFresh(externalToken(false))).toBe(false);
  });
});
