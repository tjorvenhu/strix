/** Eine Datei aus dem Rumpf einer Anfrage auf die Platte, gestreamt und mit Obergrenze. */

import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { ApiError } from './api';
import { msg, type Message } from './i18n/translate';

class TooLarge extends Error {}

/** Gibt die Größe zurück. Scheitert es, liegt unter `target` nichts. */
export async function receiveFile(
  body: ReadableStream<Uint8Array>,
  target: string,
  maxBytes: number,
  tooLarge: Message
): Promise<number> {
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) callback(new TooLarge());
      else callback(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(body as unknown as WebReadableStream<Uint8Array>),
      limit,
      fs.createWriteStream(target, { mode: 0o600 })
    );
  } catch (err) {
    fs.rmSync(target, { force: true });
    if (err instanceof TooLarge) throw new ApiError(tooLarge, 413);
    throw new ApiError(msg('Die Datei kam nicht vollständig an.'));
  }
  if (size === 0) {
    fs.rmSync(target, { force: true });
    throw new ApiError(msg('Die Datei ist leer.'));
  }
  return size;
}
