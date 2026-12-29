/**
 * `Idempotency-Key`: ein schreibender Aufruf der API, dessen Antwort verloren ging, lässt sich
 * gefahrlos wiederholen.
 *
 * Ein Aufrufer, der nach `POST /services` keine Antwort sieht, weiß nicht, ob der Lauf begonnen
 * hat. Schickt er noch einmal, entstünde ein zweiter, der an der belegten Domain scheitert, und
 * der erste liefe unbeobachtet weiter. Unter `GET /runs` nachzusehen heißt raten: dort stehen die
 * Läufe aller Keys. Mit einer Kennung, die der Aufrufer selbst wählt, bekommt die Wiederholung die
 * Antwort der ersten, mit derselben `runId`.
 *
 * ── Unterschied zu `onlyOnce` (`lib/answers.ts`) ──
 *
 * Dort geht es um einen Browser, der Sekunden später fragt, und der Speicher reicht. Hier wartet
 * eine Pipeline vielleicht bis nach dem nächsten Neustart von Strix. Die Antwort steht deshalb in
 * der Datenbank, einen Tag lang.
 *
 * ── Was gemerkt wird ──
 *
 * Nur, was gelungen ist. Eine Absage (belegte Domain, falsche Eingabe) hat nichts getan: derselbe
 * Aufruf darf danach mit derselben Kennung gelingen. Eine Kennung gilt je Key und für genau einen
 * Aufruf: mit anderem Pfad oder Rumpf ist sie ein Versehen, und das sagt die Antwort.
 */

import { createHash } from 'node:crypto';
import { ApiError, handleError } from './api';
import { createDocument, deleteDocument, deleteWhere, getDocument, NotFoundError, Query, updateDocument } from './db';
import { msg } from './i18n/translate';
import { requireServiceToken } from './service-auth';
import { COLLECTIONS, type ApiRequestRecord } from './types';

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
/** Steht an einer Antwort, die schon einmal hinausging. */
export const REPLAYED_HEADER = 'Idempotency-Replayed';

const KEY = /^[\x21-\x7e]{1,200}$/;
const KEEP_MS = 24 * 60 * 60 * 1000;

interface Stored {
  status: number;
  body: string;
}

interface Running {
  what: string;
  outcome: Promise<Stored | null>;
}

// Next bündelt jede Route für sich, ein Zustand im Modul wäre je Route ein eigener.
const g = globalThis as typeof globalThis & { __strixIdempotent?: Map<string, Running> };
const running = (g.__strixIdempotent ??= new Map());

const sha256 = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');

const respond = ({ status, body }: Stored, replayed: boolean) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(replayed ? { [REPLAYED_HEADER]: 'true' } : {}) },
  });

async function read(id: string): Promise<ApiRequestRecord | null> {
  try {
    const found = await getDocument<ApiRequestRecord>(COLLECTIONS.API_REQUESTS, id);
    if (Date.now() - Date.parse(found.startedAt) < KEEP_MS) return found;
    await deleteDocument(COLLECTIONS.API_REQUESTS, id);
    return null;
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

/** Um eine schreibende Route unter `/api/internal`. Ohne die Kopfzeile ändert sich nichts. */
export function idempotent<A extends unknown[]>(
  handler: (request: Request, ...rest: A) => Promise<Response>
): (request: Request, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    const key = request.headers.get(IDEMPOTENCY_HEADER);
    if (key === null) return handler(request, ...rest);
    try {
      const service = await requireServiceToken(request);
      if (!KEY.test(key)) {
        throw new ApiError(msg('{header} braucht 1 bis 200 druckbare ASCII-Zeichen ohne Leerzeichen.', { header: IDEMPOTENCY_HEADER }));
      }
      const { pathname, search } = new URL(request.url);
      const what = sha256(request.method, `${pathname}${search}`, await request.clone().text());
      const id = sha256(service.id, key);

      const belongs = (other: string) => {
        if (other !== what) {
          throw new ApiError(msg('Diese Kennung gehört schon zu einem anderen Aufruf. Nehmen Sie für jeden Vorgang eine neue.'), 422);
        }
      };

      for (;;) {
        let record = await read(id);
        const first = running.get(id);
        if (first) {
          // Die erste Anfrage ist noch unterwegs: auf sie warten, statt sie ein zweites Mal auszuführen.
          belongs(first.what);
          const stored = await first.outcome;
          if (stored) return respond(stored, true);
          continue;
        }
        if (!record) break;
        belongs(record.what);
        // Zwischen Lesen und Nachsehen kann die erste fertig geworden sein.
        if (!record.response) record = await read(id);
        if (!record) break;
        if (record.response) return respond(record.response, true);
        throw new ApiError(
          msg('Strix wurde bei diesem Aufruf unterbrochen. Ob der Vorgang begonnen hat, steht unter GET /runs?mine=true. Danach mit einer neuen Kennung wiederholen.'),
          409
        );
      }

      // Kein `await` zwischen dem letzten Blick und diesem Eintrag: sonst kämen zwei zugleich hindurch.
      let settle!: (stored: Stored | null) => void;
      running.set(id, { what, outcome: new Promise((resolve) => (settle = resolve)) });
      let stored: Stored | null = null;
      try {
        await createDocument<ApiRequestRecord>(COLLECTIONS.API_REQUESTS, { what, startedAt: new Date().toISOString(), response: null }, id);
        const response = await handler(request, ...rest);
        const answer = { status: response.status, body: await response.text() };
        if (response.ok) {
          stored = answer;
          await updateDocument<ApiRequestRecord>(COLLECTIONS.API_REQUESTS, id, { response: stored }).catch((err) =>
            // Der Vorgang läuft, und die Antwort soll hinaus. Nur wiederholen lässt sie sich nach einem Neustart nicht.
            console.error('[api] Antwort nicht gemerkt:', err instanceof Error ? err.message : err)
          );
        }
        return respond(answer, false);
      } finally {
        if (!stored) await deleteDocument(COLLECTIONS.API_REQUESTS, id).catch(() => undefined);
        running.delete(id);
        settle(stored);
      }
    } catch (err) {
      return handleError(err);
    }
  };
}

/** Im täglichen Lauf. */
export async function pruneApiRequests(): Promise<void> {
  await deleteWhere(COLLECTIONS.API_REQUESTS, [Query.lessThan('startedAt', new Date(Date.now() - KEEP_MS).toISOString())]);
}
