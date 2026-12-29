/**
 * Das Archiv einer Übernahme lesen: ein `.tar.gz` mit `/etc/haproxy` und dem Ordner von acme.sh,
 * so wie `tar` es auf dem alten Server schreibt.
 *
 * Gelesen wird hier und nicht mit `tar -x`: nichts daraus kommt auf die Platte, bevor jeder Name
 * geprüft ist. Abgelehnt wird dasselbe wie bei einer Sicherung (`lib/backup/archive.ts`): Namen,
 * die hinausführen, Verweise nach draußen, Geräte. Ein Verweis innerhalb des Archivs wird zu der
 * Datei, auf die er zeigt.
 *
 * Rein bis auf `node:zlib`. `tests/takeover/archive.test.ts` nimmt Archive von echtem `tar`.
 */

import { gunzipSync } from 'node:zlib';
import { msg, type Message } from '../i18n/translate';

export const TAKEOVER_MAX_BYTES = 64 * 1024 * 1024;
const MAX_UNPACKED = 512 * 1024 * 1024;
const MAX_ENTRIES = 50_000;

export interface ArchiveFile {
  content: Buffer;
  mode: number;
}

/** Pfad ohne führenden Schrägstrich → Datei. */
export type ArchiveFiles = Map<string, ArchiveFile>;

export class TakeoverArchiveError extends Error {
  constructor(readonly reason: Message) {
    super(reason.text);
    this.name = 'TakeoverArchiveError';
  }
}

const UNREADABLE = () =>
  new TakeoverArchiveError(
    msg('Das Archiv lässt sich nicht vollständig lesen. Es ist beschädigt, unvollständig oder kein .tar.gz-Archiv.')
  );

const text = (block: Buffer, start: number, length: number) => {
  const raw = block.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? length : end).toString('utf8');
};

/** Oktal, oder bei großen Dateien binär mit gesetztem höchsten Bit (GNU tar). */
function number(block: Buffer, start: number, length: number): number {
  if (block[start] & 0x80) {
    let value = block[start] & 0x7f;
    for (let i = start + 1; i < start + length; i++) value = value * 256 + block[i];
    return value;
  }
  const digits = text(block, start, length).trim();
  return digits === '' ? 0 : /^[0-7]+$/.test(digits) ? parseInt(digits, 8) : NaN;
}

function checksumOk(block: Buffer): boolean {
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  return sum === number(block, 148, 8);
}

/** Die Sätze eines erweiterten Kopfs: `<länge> <name>=<wert>\n`. */
function paxRecords(content: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < content.length) {
    const space = content.indexOf(32, at);
    const length = Number(content.subarray(at, space).toString('ascii'));
    if (space === -1 || !Number.isInteger(length) || length <= 0 || at + length > content.length) throw UNREADABLE();
    const record = content.subarray(space + 1, at + length - 1).toString('utf8');
    const cut = record.indexOf('=');
    if (cut > 0) records.set(record.slice(0, cut), record.slice(cut + 1));
    at += length;
  }
  return records;
}

/** Ohne `./` und Schrägstrich am Ende. `null`: der Name führt hinaus. */
function safePath(raw: string): string | null {
  if (raw.startsWith('/') || raw.includes('\0') || raw.includes('\\')) return null;
  const parts = raw.split('/').filter((part) => part !== '' && part !== '.');
  return parts.includes('..') ? null : parts.join('/');
}

export function readTakeoverArchive(packed: Buffer): ArchiveFiles {
  let raw: Buffer;
  try {
    raw = gunzipSync(packed, { maxOutputLength: MAX_UNPACKED });
  } catch {
    throw UNREADABLE();
  }

  const files: ArchiveFiles = new Map();
  const links: { path: string; target: string }[] = [];
  let at = 0;
  let entries = 0;
  let ended = false;
  let next: { path?: string; link?: string; size?: number } = {};

  while (at + 512 <= raw.length) {
    const head = raw.subarray(at, at + 512);
    if (head.every((byte) => byte === 0)) {
      ended = true;
      break;
    }
    if (!checksumOk(head)) throw UNREADABLE();
    const kind = String.fromCharCode(head[156] || 48);
    const size = next.size !== undefined && !'xgLK'.includes(kind) ? next.size : number(head, 124, 12);
    const start = at + 512;
    if (!Number.isSafeInteger(size) || size < 0 || start + size > raw.length) throw UNREADABLE();
    const content = raw.subarray(start, start + size);
    at = start + Math.ceil(size / 512) * 512;
    if (++entries > MAX_ENTRIES) throw new TakeoverArchiveError(msg('Das Archiv hat mehr als {count} Einträge.', { count: MAX_ENTRIES }));

    if (kind === 'x') {
      const records = paxRecords(content);
      const long = records.get('size');
      next = {
        ...next,
        ...(records.has('path') ? { path: records.get('path') } : {}),
        ...(records.has('linkpath') ? { link: records.get('linkpath') } : {}),
        ...(long !== undefined ? { size: Number(long) } : {}),
      };
      continue;
    }
    if (kind === 'g' || kind === 'V') continue;
    if (kind === 'L' || kind === 'K') {
      const name = text(content, 0, content.length);
      next = { ...next, ...(kind === 'L' ? { path: name } : { link: name }) };
      continue;
    }

    const ustar = text(head, 257, 5) === 'ustar' && head[262] === 0;
    const prefix = ustar ? text(head, 345, 155) : '';
    const name = next.path ?? (prefix ? `${prefix}/${text(head, 0, 100)}` : text(head, 0, 100));
    const link = next.link ?? text(head, 157, 100);
    next = {};

    const path = safePath(name);
    if (path === null || !'012570'.includes(kind)) {
      throw new TakeoverArchiveError(
        msg('Das Archiv enthält Namen außerhalb seines Ordners oder Geräte. Strix übernimmt es nicht.')
      );
    }
    if (kind === '5' || path === '') continue;
    if (kind === '1' || kind === '2') {
      // Ein symbolischer Verweis rechnet ab seinem Ordner, ein fester ab dem Anfang des Archivs.
      const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
      const target = safePath(link);
      if (target === null || target === '') {
        throw new TakeoverArchiveError(
          msg(
            '{path} ist ein Verweis auf {target}, und die Datei dahinter liegt nicht im Archiv. Mit dem Schalter -h packt tar die Dateien selbst ein.',
            { path, target: link }
          )
        );
      }
      links.push({ path, target: kind === '2' ? `${folder}${target}` : target });
      continue;
    }
    files.set(path, { content, mode: number(head, 100, 8) & 0o777 });
  }
  if (!ended) throw UNREADABLE();

  // Ein Verweis kann auf einen anderen zeigen. Im Kreis zeigt er auf nichts.
  for (let round = 0; round < 8 && links.length > 0; round++) {
    for (const entry of links.splice(0)) {
      const file = files.get(entry.target);
      if (file) files.set(entry.path, file);
      else links.push(entry);
    }
  }
  return files;
}

export interface TakeoverSource {
  /** Der Ordner von HAProxy im Archiv, etwa `etc/haproxy`. */
  haproxyDir: string;
  /** Der Ordner von acme.sh, etwa `root/.acme.sh`. `null`: keiner im Archiv. */
  acmeDir: string | null;
}

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const depth = (path: string) => path.split('/').length;

/** Wo im Archiv was liegt. Erkannt wird es am Inhalt: der Ordner von acme.sh liegt nicht überall gleich. */
export function locate(files: ArchiveFiles): TakeoverSource {
  const configs = [...files.keys()].filter((path) => /(^|\/)haproxy\.cfg$/.test(path));
  if (configs.length === 0) {
    throw new TakeoverArchiveError(msg('Im Archiv fehlt haproxy.cfg.'));
  }
  const config = configs.find((path) => path === 'etc/haproxy/haproxy.cfg') ?? configs.sort((a, b) => depth(a) - depth(b))[0];

  const homes = new Map<string, number>();
  for (const [path, file] of files) {
    const match = /^(.*?)\/?([^/]+)\/([^/]+)\.conf$/.exec(path);
    if (!match || match[2].replace(/_ecc$/, '') !== match[3]) continue;
    if (/^Le_Domain=/m.test(file.content.toString('utf8'))) homes.set(match[1], (homes.get(match[1]) ?? 0) + 1);
  }
  for (const path of files.keys()) {
    if (/(^|\/)\.acme\.sh\/account\.conf$/.test(path)) homes.set(dirOf(path), homes.get(dirOf(path)) ?? 0);
  }
  const [acme] = [...homes].sort((a, b) => b[1] - a[1]);
  return { haproxyDir: dirOf(config), acmeDir: acme ? acme[0] : null };
}

/** Die Dateien unter einem Ordner, mit Pfaden ab ihm. */
export function filesUnder(files: ArchiveFiles, dir: string): ArchiveFiles {
  const prefix = dir === '' ? '' : `${dir}/`;
  return new Map([...files].filter(([path]) => path.startsWith(prefix)).map(([path, file]) => [path.slice(prefix.length), file]));
}
