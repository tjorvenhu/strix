import { describe, expect, it } from 'vitest';
import { compileOperators, decodeOperators, listsOperators, lookupOperator } from '@/lib/geoip/operators';

const CSV = [
  '1.0.0.0,1.0.0.255,13335,"Cloudflare, Inc."',
  '5.9.0.0,5.9.255.255,24940,"Hetzner Online GmbH"',
  '5.10.0.0,5.10.0.255,64500,"Die ""Beste"" AG"',
  '5.10.1.0,5.10.1.255,64501,Ohne Anführungszeichen',
  'kaputt',
  '2a01:4f8::,2a01:4f8:ffff:ffff:ffff:ffff:ffff:ffff,24940,"Hetzner Online GmbH"',
].join('\n');

const { bytes, count } = compileOperators(CSV, { version: '2026-12', source: 'Test', builtAt: '' });
const table = decodeOperators(bytes);
const at = (ip: string) => lookupOperator(table, ip);

describe('Betreiber eines Netzes', () => {
  it('nennt Nummer und Namen, auch mit Komma und Anführungszeichen darin', () => {
    expect(count).toBe(4);
    expect(at('1.0.0.7')).toEqual({ asn: 13335, name: 'Cloudflare, Inc.' });
    expect(at('5.10.0.1')?.name).toBe('Die "Beste" AG');
    expect(at('5.10.1.1')?.name).toBe('Ohne Anführungszeichen');
  });

  it('kennt IPv6 und die IPv4-Schreibweise darin', () => {
    expect(at('2a01:4f8:1::1')?.asn).toBe(24940);
    expect(at('::ffff:5.9.3.4')?.asn).toBe(24940);
  });

  it('sagt in einer Lücke „unbekannt“ und nicht den Betreiber davor', () => {
    expect(at('1.0.1.0')).toBeNull();
    expect(at('10.0.0.1')).toBeNull();
    expect(at('0.0.0.1')).toBeNull();
    expect(at('keine Adresse')).toBeNull();
    expect(lookupOperator(null, '1.0.0.7')).toBeNull();
  });

  it('unterscheidet die Datei von der der Länder', () => {
    expect(listsOperators(CSV)).toBe(true);
    expect(listsOperators('1.0.0.0,1.0.0.255,AU')).toBe(false);
  });
});
