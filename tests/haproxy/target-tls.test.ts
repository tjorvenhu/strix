import { describe, expect, it } from 'vitest';
import { foundTls } from '@/components/reverse-proxy/targetTls';

describe('foundTls', () => {
  const answers = { '10.0.0.5:8443': true, '10.0.0.5:8080': false };

  it('nimmt HTTPS, sobald ein Ziel so antwortet', () => {
    expect(foundTls(['10.0.0.5:8443'], answers, null)).toBe('insecure');
    expect(foundTls(['10.0.0.5:8080', ' 10.0.0.5:8443 '], answers, null)).toBe('insecure');
  });

  it('vergisst das HTTPS einer Adresse, die nicht mehr dasteht', () => {
    expect(foundTls(['10.0.0.5:8080'], answers, null)).toBe('off');
    expect(foundTls(['10.0.0.5:9000'], answers, null)).toBe('off');
  });

  it('glaubt dem Schema nur ohne Antwort des Ziels', () => {
    expect(foundTls(['10.0.0.5:9000'], answers, 'insecure')).toBe('insecure');
    expect(foundTls(['10.0.0.5:8080'], answers, 'insecure')).toBe('off');
  });
});
