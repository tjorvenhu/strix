import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { secrets } from './secrets';

/** AES-256-GCM. Der Schlüssel wird aus `encryptionKey` abgeleitet, damit jede Länge taugt. */
function key(): Buffer {
  return createHash('sha256').update(secrets().encryptionKey).digest();
}

/** Ergebnis: `iv:tag:daten`, alles hex. */
export function encrypt(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${data.toString('hex')}`;
}

export function decrypt(ciphertext: string): string {
  const [ivHex, tagHex, dataHex] = ciphertext.split(':');
  if (!ivHex || !tagHex || dataHex === undefined) throw new Error('Ungültiges Chiffrat');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
