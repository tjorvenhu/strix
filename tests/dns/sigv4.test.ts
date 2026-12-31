import { describe, expect, it } from 'vitest';
import { signAws } from '@/lib/dns/sigv4';

/** Gegen „get-vanilla“ und „get-vanilla-query-order-key-case“ aus der Testreihe, die AWS zu Signature Version 4 veröffentlicht. */
describe('signAws', () => {
  const key = { id: 'AKIDEXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };
  const request = { method: 'GET', body: '', region: 'us-east-1', service: 'service', at: new Date('2015-08-30T12:36:00Z') };

  it('unterschreibt wie das Beispiel von AWS', () => {
    expect(signAws(key, { ...request, url: new URL('https://example.amazonaws.com/') })).toEqual({
      'X-Amz-Date': '20150830T123600Z',
      Authorization:
        'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, ' +
        'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    });
  });

  it('ordnet die Abfrage, bevor es sie unterschreibt', () => {
    const { Authorization } = signAws(key, { ...request, url: new URL('https://example.amazonaws.com/?Param2=value2&Param1=value1') });
    expect(Authorization).toContain('Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500');
  });
});
