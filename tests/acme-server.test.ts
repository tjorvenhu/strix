import { describe, it, expect } from 'vitest';
import {
  effectiveAcmeServer,
  validateAcmeDirectory,
  validateEab,
} from '@/lib/acme-server';
import { germanText } from '@/lib/i18n/translate';

/** Der eigene ACME-Server: welche Adresse und welche Schlüssel durchgehen. */

describe('effectiveAcmeServer', () => {
  it('Einstellung vor Umgebung vor Let\'s Encrypt', () => {
    expect(effectiveAcmeServer(null, undefined)).toBe('letsencrypt');
    expect(effectiveAcmeServer(null, ' letsencrypt_test ')).toBe('letsencrypt_test');
    expect(effectiveAcmeServer('https://ca.example.org/dir', 'letsencrypt_test')).toBe('https://ca.example.org/dir');
  });
});

describe('validateAcmeDirectory', () => {
  it.each([
    'https://ca.example.org/acme/acme/directory',
    'https://ca.internal:9000/acme/acme/directory',
    'https://10.0.0.5:9000/acme/strix/directory',
    'https://acme.zerossl.com/v2/DV90',
  ])('nimmt %s', (url) => {
    expect(validateAcmeDirectory(url)).toBeNull();
  });

  it.each([
    ['', 'Directory-URL'],
    ['http://ca.example.org/directory', 'https://'],
    ["https://ca.example.org/dir'x", 'Zeichen'],
    ['https://ca.example.org/dir?x=1', 'Zeichen'],
    ['https://ca.example.org/dir dir', 'Zeichen'],
    ['https://user:pass@ca.example.org/dir', 'Zeichen'],
    ['https://ca.example.org/$(id)', 'Zeichen'],
    ['https://-ca.example.org/dir', 'Servernamen'],
  ])('lehnt %s ab', (url, expected) => {
    const message = validateAcmeDirectory(url);
    expect(message).not.toBeNull();
    expect(germanText(message!)).toContain(expected);
  });
});

describe('validateEab', () => {
  it('beides oder keins', () => {
    expect(validateEab({ keyId: '', hmacKey: '' })).toBeNull();
    expect(validateEab({ keyId: 'kid-123', hmacKey: 'c2VjcmV0LWhtYWMta2V5LWJhc2U2NA' })).toBeNull();
    expect(germanText(validateEab({ keyId: 'kid-123', hmacKey: '' })!)).toContain('beides');
    expect(germanText(validateEab({ keyId: '', hmacKey: 'abcdefghij' })!)).toContain('beides');
  });

  it('lehnt Zeichen ab, die keine CA vergibt', () => {
    expect(validateEab({ keyId: "kid'x", hmacKey: 'abcdefghij' })).not.toBeNull();
    expect(validateEab({ keyId: 'kid', hmacKey: "abc'defghij" })).not.toBeNull();
    expect(validateEab({ keyId: 'kid', hmacKey: 'abc def ghij' })).not.toBeNull();
  });
});
