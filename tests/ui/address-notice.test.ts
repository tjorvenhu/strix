import { describe, expect, it } from 'vitest';
import { isDomain } from '@/components/AddressNotice';

describe('isDomain', () => {
  it('unterscheidet eine Domain von IP und localhost', () => {
    expect(isDomain('proxy.example.org')).toBe(true);
    for (const host of ['10.0.0.5', 'localhost', '[2001:db8::1]', 'app.localhost', 'server']) {
      expect(isDomain(host), host).toBe(false);
    }
  });
});
