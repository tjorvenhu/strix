import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { listedCas } from '@/lib/haproxy/backend-ca';
import type { HaproxyService } from '@/lib/haproxy/config';
import { crlDaysLeft, crlEnding, crlWarnDays, describeCrl, inspectCrl } from '@/lib/haproxy/crl';
import { visitorAuthorities } from '@/lib/haproxy/visitor-authorities';
import { germanText } from '@/lib/i18n/translate';
import { CLIENT_ISSUING, CLIENT_ROOT, EXPIRED_CRL, ISSUING_CRL, ROOT_CRL } from './fixtures/client-ca';

const NOW = Date.parse('2027-01-05T12:00:00Z');
const authority = (pem: string, subject: string) => ({ cert: new X509Certificate(pem), subject });
const ROOT = authority(CLIENT_ROOT, 'Root');
const ISSUING = authority(CLIENT_ISSUING, 'Issuing');

const refusal = (given: string, authorities = [ROOT], now = NOW) => {
  const checked = inspectCrl(given, authorities, now);
  return checked.ok ? null : germanText(checked.message);
};

describe('Sperrlisten lesen', () => {
  it('Zeiten und Zahl der gesperrten Zertifikate, mit EC und RSA unterschrieben', () => {
    expect(describeCrl(ROOT_CRL)).toEqual({ thisUpdate: '2027-01-01T00:00:00.000Z', nextUpdate: '2027-01-31T00:00:00.000Z', revoked: 1 });
    expect(describeCrl(`${ROOT_CRL}\n${ISSUING_CRL}`)).toEqual({ thisUpdate: '2027-01-01T00:00:00.000Z', nextUpdate: '2027-01-08T00:00:00.000Z', revoked: 2 });
    expect(describeCrl('kein PEM')).toBeNull();
    expect(describeCrl(ROOT_CRL.slice(0, 200) + '\n-----END X509 CRL-----')).toBeNull();
  });

  it('nimmt PEM und den Inhalt einer DER-Datei', () => {
    const plain = ROOT_CRL.split('\n').slice(1, -1).join('');
    const checked = inspectCrl(plain, [ROOT], NOW);
    expect(checked).toMatchObject({ ok: true, info: { revoked: 1 } });
    expect(checked.ok && checked.pem.trim()).toBe(ROOT_CRL);
    expect(inspectCrl(`${ROOT_CRL}\n${ROOT_CRL}`, [ROOT], NOW)).toMatchObject({ ok: true, info: { revoked: 1 } });
  });

  it('lehnt ab, was HAProxy jedes Zertifikat ablehnen ließe', () => {
    expect(refusal(ROOT_CRL, [ISSUING])).toContain('stammt nicht von dieser');
    expect(refusal(ROOT_CRL, [ROOT, ISSUING])).toContain('Für Issuing fehlt die Sperrliste');
    expect(refusal(`${ROOT_CRL}\n${ISSUING_CRL}`, [ROOT, ISSUING])).toBeNull();
    expect(refusal(EXPIRED_CRL)).toContain('nur bis zum 2026-01-31');
    expect(refusal(CLIENT_ROOT)).toContain('keine Sperrliste');
    expect(refusal('-----BEGIN X509 CRL-----\nAAAA\n-----END X509 CRL-----')).toContain('nicht lesen');
  });

  it('merkt eine veränderte Liste', () => {
    const der = Buffer.from(ROOT_CRL.split('\n').slice(1, -1).join(''), 'base64');
    // Die Seriennummer des gesperrten Zertifikats.
    const at = der.indexOf(Buffer.from('020101', 'hex'), 100);
    der[at + 2] = 9;
    expect(refusal(der.toString('base64'))).toContain('stammt nicht von dieser');
  });
});

describe('Vor dem Ablauf', () => {
  const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const month = describeCrl(ROOT_CRL)!;
  const week = describeCrl(ISSUING_CRL)!;

  it('erinnert im letzten Drittel, höchstens sieben Tage vorher', () => {
    expect(crlWarnDays(month)).toBe(7);
    expect(crlWarnDays(week)).toBeCloseTo(7 / 3);
    expect(crlWarnDays({ ...week, nextUpdate: null })).toBe(0);
    expect([crlEnding(month, at('2027-01-23')), crlEnding(month, at('2027-01-25')), crlEnding(month, at('2027-02-02'))]).toEqual([false, true, true]);
    expect([crlEnding(week, at('2027-01-05')), crlEnding(week, at('2027-01-06'))]).toEqual([false, true]);
    expect([crlDaysLeft(month, at('2027-01-30')), crlDaysLeft(month, at('2027-02-02')), crlDaysLeft({ nextUpdate: null }, NOW)]).toEqual([1, -2, null]);
  });

  it('meldet nur Stellen, die Besucher prüfen', () => {
    const cas = listedCas([
      { file: 'firma.pem', pem: CLIENT_ROOT },
      { file: 'firma.crl', pem: ROOT_CRL },
      { file: 'andere.pem', pem: CLIENT_ROOT },
    ]);
    expect(cas.map((ca) => [ca.name, ca.crl?.info?.revoked ?? null])).toEqual([['andere', null], ['firma', 1]]);
    const services = [
      { id: 'a', clientCert: { ca: 'firma', required: true, header: null } },
      { id: 'b', clientCert: null, servers: [{ tls: 'ca:andere' }] },
    ] as unknown as HaproxyService[];
    expect(visitorAuthorities(cas, services, at('2027-01-26'))).toEqual([
      expect.objectContaining({ name: 'firma', kind: 'ca', due: false, usedBy: ['a'] }),
      expect.objectContaining({ name: 'firma', kind: 'crl', due: true, daysLeft: 5, usedBy: ['a'] }),
    ]);
  });
});
