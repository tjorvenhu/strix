/**
 * Der Antrag auf ein Zertifikat (PKCS#10) als Bytes. `node:crypto` erzeugt Schlüssel und
 * Unterschriften, aber keine Anträge. Gebraucht wird nur diese eine Form: ein Name, die
 * übrigen als `subjectAltName`, unterschrieben mit dem Schlüssel des Zertifikats.
 */

import { sign, type KeyObject } from 'node:crypto';

function tlv(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  if (body.length < 0x80) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const size: number[] = [];
  for (let n = body.length; n > 0; n = Math.floor(n / 256)) size.unshift(n % 256);
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length, ...size]), body]);
}

const sequence = (...parts: Buffer[]) => tlv(0x30, ...parts);
const set = (...parts: Buffer[]) => tlv(0x31, ...parts);
const NULL = Buffer.from([0x05, 0x00]);

function oid(text: string): Buffer {
  const [first, second, ...rest] = text.split('.').map(Number);
  const bytes = [first * 40 + second];
  for (const part of rest) {
    const chunk = [part % 128];
    for (let n = Math.floor(part / 128); n > 0; n = Math.floor(n / 128)) chunk.unshift((n % 128) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

/** Eine Unterschrift über den Antrag: ECDSA mit SHA-384 oder RSA mit SHA-256. */
function algorithm(key: KeyObject): { id: Buffer; hash: string } {
  return key.asymmetricKeyType === 'ec'
    ? { id: sequence(oid('1.2.840.10045.4.3.3')), hash: 'sha384' }
    : { id: sequence(oid('1.2.840.113549.1.1.11'), NULL), hash: 'sha256' };
}

/** `domains` klein geschrieben, der erste ist der Name des Zertifikats. */
export function createCsr(domains: readonly string[], key: KeyObject, publicKey: KeyObject): Buffer {
  // Der Name (CN) fasst 64 Zeichen. Länger bleibt er leer, es zählt die Liste.
  const subject =
    domains[0].length <= 64 ? sequence(set(sequence(oid('2.5.4.3'), tlv(0x0c, Buffer.from(domains[0], 'utf8'))))) : sequence();
  const names = sequence(...domains.map((domain) => tlv(0x82, Buffer.from(domain, 'ascii'))));
  const extension = sequence(oid('2.5.29.17'), tlv(0x04, names));
  const attributes = tlv(0xa0, sequence(oid('1.2.840.113549.1.9.14'), set(sequence(extension))));
  const info = sequence(
    tlv(0x02, Buffer.from([0])),
    subject,
    publicKey.export({ type: 'spki', format: 'der' }),
    attributes
  );
  const { id, hash } = algorithm(key);
  return sequence(info, id, tlv(0x03, Buffer.from([0]), sign(hash, info, key)));
}
