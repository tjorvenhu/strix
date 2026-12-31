/**
 * Sperrlisten (CRL) einer hinterlegten Zertifizierungsstelle: welche Client-Zertifikate vor ihrem Ablauf
 * nicht mehr gelten.
 *
 * ── Was HAProxy damit macht ──
 *
 * Mit einer Sperrliste prüft OpenSSL jede Stelle der Kette gegen ihre eigene. Fehlt die einer Zwischenstelle,
 * ist sie abgelaufen oder gehört sie zu einer anderen Stelle, lehnt es JEDES Client-Zertifikat ab. Das fiele erst
 * auf, wenn niemand mehr hineinkommt. Deshalb wird vorher geprüft: jede Stelle der Datei braucht eine Liste, die sie
 * selbst unterschrieben hat und die heute gilt. Vor dem Ablauf kommt eine Meldung (`crlWarnDays`).
 *
 * Node liest keine Sperrlisten, und `openssl` gibt es in Tests nicht überall. Gebraucht werden nur wenige Felder,
 * also liest sie dieser kleine Leser für DER. Rein.
 */

import { createHash, verify, type X509Certificate } from 'node:crypto';
import { msg, type Message } from '../i18n/translate';

const DAY_MS = 24 * 60 * 60 * 1000;
const CRL_BLOCK = /-----BEGIN X509 CRL-----([\s\S]+?)-----END X509 CRL-----/g;

/** Was Liste, API und Protokoll über eine Sperrliste sagen. */
export interface CrlInfo {
  /** Wann die älteste der Listen in der Datei entstand. */
  thisUpdate: string;
  /** Ab wann die erste nicht mehr gilt. `null`: keine nennt ein Ende. */
  nextUpdate: string | null;
  /** Wie viele Zertifikate gesperrt sind. */
  revoked: number;
}

interface Node {
  tag: number;
  /** Der ganze Knoten samt Kopf. */
  raw: Buffer;
  body: Buffer;
}

function readNode(data: Buffer, at: number): Node & { next: number } {
  const tag = data[at];
  let length = data[at + 1];
  let head = 2;
  if (length === undefined) throw new Error('DER zu Ende');
  if (length & 0x80) {
    const size = length & 0x7f;
    if (size === 0 || size > 4) throw new Error('DER mit unbekannter Länge');
    length = data.readUIntBE(at + 2, size);
    head += size;
  }
  const next = at + head + length;
  if (next > data.length) throw new Error('DER abgeschnitten');
  return { tag, raw: data.subarray(at, next), body: data.subarray(at + head, next), next };
}

function children(node: Node): Node[] {
  const list: Node[] = [];
  for (let at = 0; at < node.body.length; ) {
    const child = readNode(node.body, at);
    list.push(child);
    at = child.next;
  }
  return list;
}

const SEQUENCE = 0x30;
const INTEGER = 0x02;
const isTime = (node: Node | undefined) => node?.tag === 0x17 || node?.tag === 0x18;

/** `YYMMDDHHMMSSZ` oder `YYYYMMDDHHMMSSZ`. */
function readTime(node: Node): Date {
  const text = node.body.toString('ascii');
  const full = node.tag === 0x17 ? `${Number(text.slice(0, 2)) >= 50 ? '19' : '20'}${text}` : text;
  const match = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/.exec(full);
  if (!match) throw new Error('Zeitangabe nicht lesbar');
  const [, year, month, day, hour, minute, second] = match.map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

/** Die Verfahren, mit denen Zertifizierungsstellen unterschreiben: OID in DER zu dem Namen des Hashs. */
const SIGNATURES: Record<string, string | null> = {
  '2a864886f70d010105': 'sha1',
  '2a864886f70d01010b': 'sha256',
  '2a864886f70d01010c': 'sha384',
  '2a864886f70d01010d': 'sha512',
  '2a8648ce3d040302': 'sha256',
  '2a8648ce3d040303': 'sha384',
  '2a8648ce3d040304': 'sha512',
  '2b6570': null,
  '2b6571': null,
};

interface ParsedCrl {
  /** Was unterschrieben ist. */
  signed: Buffer;
  algorithm: string;
  signature: Buffer;
  thisUpdate: Date;
  nextUpdate: Date | null;
  revoked: number;
  pem: string;
}

function parseCrl(der: Buffer): ParsedCrl {
  const [body, algorithm, signature] = children(readNode(der, 0));
  const fields = children(body);
  // Die Fassung ist freiwillig, danach Verfahren, Aussteller und die beiden Zeiten.
  let at = fields[0].tag === INTEGER ? 1 : 0;
  at += 2;
  if (!isTime(fields[at])) throw new Error('Zeitangabe fehlt');
  const thisUpdate = readTime(fields[at++]);
  const nextUpdate = isTime(fields[at]) ? readTime(fields[at++]) : null;
  const revoked = fields[at]?.tag === SEQUENCE ? children(fields[at]).length : 0;
  const base64 = der.toString('base64').replace(/(.{64})/g, '$1\n').trim();
  return {
    signed: body.raw,
    algorithm: children(algorithm)[0].body.toString('hex'),
    // Ein BIT STRING beginnt mit der Zahl der ungenutzten Bits.
    signature: signature.body.subarray(1),
    thisUpdate,
    nextUpdate,
    revoked,
    pem: `-----BEGIN X509 CRL-----\n${base64}\n-----END X509 CRL-----\n`,
  };
}

function signedBy(crl: ParsedCrl, authority: X509Certificate): boolean {
  if (!(crl.algorithm in SIGNATURES)) return false;
  try {
    return verify(SIGNATURES[crl.algorithm], crl.signed, authority.publicKey, crl.signature);
  } catch {
    return false;
  }
}

function describeAll(crls: readonly ParsedCrl[]): CrlInfo {
  const ends = crls.flatMap((crl) => crl.nextUpdate ?? []);
  return {
    thisUpdate: new Date(Math.min(...crls.map((crl) => crl.thisUpdate.getTime()))).toISOString(),
    nextUpdate: ends.length > 0 ? new Date(Math.min(...ends.map((end) => end.getTime()))).toISOString() : null,
    revoked: crls.reduce((sum, crl) => sum + crl.revoked, 0),
  };
}

const readAll = (text: string): ParsedCrl[] => [...text.matchAll(CRL_BLOCK)].map((match) => parseCrl(Buffer.from(match[1], 'base64')));

/** Eine Datei von der Platte. `null`: nicht lesbar. */
export function describeCrl(text: string): CrlInfo | null {
  try {
    const crls = readAll(text);
    return crls.length > 0 ? describeAll(crls) : null;
  } catch {
    return null;
  }
}

export type CrlCheck = { ok: true; pem: string; info: CrlInfo } | { ok: false; message: Message };

/** PEM oder DER, wie Zertifizierungsstellen sie ausliefern (DER kommt als Base64 ohne Rahmen an). */
function toPem(given: string): string {
  const text = given.trim();
  return /^[A-Za-z0-9+/=\s]+$/.test(text) ? `-----BEGIN X509 CRL-----\n${text}\n-----END X509 CRL-----` : text;
}

/** `authorities`: die Zertifikate der Stelle, je mit ihrem Namen für die Meldung. */
export function inspectCrl(given: string, authorities: readonly { cert: X509Certificate; subject: string }[], now: number): CrlCheck {
  const fail = (message: Message): CrlCheck => ({ ok: false, message });
  let crls: ParsedCrl[];
  try {
    crls = readAll(toPem(given));
  } catch {
    return fail(msg('Die Sperrliste lässt sich nicht lesen. Ist der Text vollständig kopiert?'));
  }
  if (crls.length === 0) return fail(msg('Hier steht keine Sperrliste. Erwartet wird ein Text, der mit -----BEGIN X509 CRL----- beginnt.'));

  const seen = new Set<string>();
  const unique = crls.filter((crl) => {
    const digest = createHash('sha256').update(crl.pem).digest('hex');
    return !seen.has(digest) && Boolean(seen.add(digest));
  });
  if (unique.some((crl) => !authorities.some(({ cert }) => signedBy(crl, cert)))) {
    return fail(msg('Die Sperrliste stammt nicht von dieser Zertifizierungsstelle.'));
  }
  const without = authorities.filter(({ cert }) => !unique.some((crl) => signedBy(crl, cert)));
  if (without.length > 0) {
    return fail(
      msg('Für {names} fehlt die Sperrliste. HAProxy lehnte sonst jedes Client-Zertifikat ab. Fügen Sie die Listen aller Stellen hintereinander ein.', {
        names: without.map(({ subject }) => subject).join(', '),
      })
    );
  }
  const expired = unique.find((crl) => crl.nextUpdate && crl.nextUpdate.getTime() <= now);
  if (expired) {
    return fail(
      msg('Die Sperrliste galt nur bis zum {date}. HAProxy lehnte damit jedes Client-Zertifikat ab.', { date: expired.nextUpdate!.toISOString().slice(0, 10) })
    );
  }
  return { ok: true, pem: unique.map((crl) => crl.pem).join(''), info: describeAll(unique) };
}

/**
 * Ab wie vielen Tagen vor dem Ablauf Strix erinnert. Manche Stellen geben jeden Tag eine neue Liste heraus, andere jedes
 * Jahr: gewarnt wird im letzten Drittel, höchstens sieben Tage vorher.
 */
export function crlWarnDays(info: Pick<CrlInfo, 'thisUpdate' | 'nextUpdate'>): number {
  if (!info.nextUpdate) return 0;
  return Math.min(7, (Date.parse(info.nextUpdate) - Date.parse(info.thisUpdate)) / DAY_MS / 3);
}

export const crlDaysLeft = (info: Pick<CrlInfo, 'nextUpdate'>, now: number): number | null =>
  info.nextUpdate ? Math.floor((Date.parse(info.nextUpdate) - now) / DAY_MS) : null;
/** Ob die Liste bald abläuft oder schon abgelaufen ist. */
export const crlEnding = (info: CrlInfo, now: number): boolean =>
  info.nextUpdate !== null && Date.parse(info.nextUpdate) - now < crlWarnDays(info) * DAY_MS;
