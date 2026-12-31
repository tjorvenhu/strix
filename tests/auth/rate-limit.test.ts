import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_KEYS, failuresBlocked, rateKey, rateLimit, recordFailure, resetCounters } from '@/lib/rate-limit';

/** Die Zähler selbst. Was die Anmeldung daraus macht, prüft `login-limits.test.ts`. */

const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  resetCounters();
});

describe('rateKey', () => {
  it('fasst einen IPv6-Anschluss zusammen und lässt IPv4 für sich', () => {
    expect(rateKey('2001:db8:1:2::1')).toBe(rateKey('2001:0DB8:1:2:ffff:ffff:ffff:ffff'));
    expect(rateKey('2001:db8:1:2::1')).not.toBe(rateKey('2001:db8:1:3::1'));
    expect(rateKey('198.51.100.7')).toBe('198.51.100.7');
    expect(rateKey('::ffff:198.51.100.7')).toBe('198.51.100.7');
    expect(rateKey('fe80::1%eth0')).toBe(rateKey('fe80::2'));
    expect(rateKey('unknown')).toBe('unknown');
  });

  it('nimmt jemandem mit einem ganzen /64 die unbegrenzten Versuche', () => {
    const allowed = Array.from({ length: 50 }, (_, i) => rateLimit(`login:${rateKey(`2001:db8::${i.toString(16)}`)}`, 5, HOUR).success);
    expect(allowed.filter(Boolean)).toHaveLength(5);
  });
});

describe('Obergrenze', () => {
  it('wächst nicht ohne Ende und behält dabei die Zähler, die gerade sperren', () => {
    for (let i = 0; i < 30; i++) recordFailure('login-failures:anna@example.com');
    for (let i = 0; i < MAX_KEYS + 10; i++) recordFailure(`login-failures:${i}@example.com`);
    expect(failuresBlocked('login-failures:anna@example.com', 30, HOUR).blocked).toBe(true);
    // Der erste einzelne Versuch hat Platz gemacht.
    expect(failuresBlocked('login-failures:0@example.com', 1, HOUR).blocked).toBe(false);
    expect(failuresBlocked(`login-failures:${MAX_KEYS + 9}@example.com`, 1, HOUR).blocked).toBe(true);
  });
});

describe('die Datei', () => {
  it('entsteht nebenher, nur für den eigenen Benutzer lesbar', async () => {
    const blocking = vi.spyOn(fs, 'writeFileSync');
    const written = vi.spyOn(fs.promises, 'writeFile');
    rateLimit('datei', 5, HOUR);
    const file = path.join(process.env.STRIX_DATA_DIR!, 'rate-limit.json');
    await vi.waitFor(() => expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toHaveProperty('datei'), 10_000);
    expect(blocking).not.toHaveBeenCalled();
    expect(written).toHaveBeenCalledWith(expect.any(String), expect.any(String), { mode: 0o600 });
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  }, 15_000);
});
