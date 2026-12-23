/**
 * Jede Handlung am Proxy geschieht je Anfrage genau einmal, und ihre Antwort geht nicht verloren.
 *
 * Die Oberfläche steht hinter dem HAProxy, den solche Handlungen neu laden. Reißt die Verbindung
 * dabei ab, ist die Handlung trotzdem geschehen. Browser schicken die Anfrage dann von selbst noch
 * einmal, auch ein POST: der zweite Versuch scheiterte („gibt es nicht mehr“) oder täte alles doppelt.
 *
 * Der Browser gibt jeder schreibenden Anfrage deshalb eine Kennung mit (`ui/tool/lostAnswer.ts`).
 * Kommt dieselbe noch einmal, bekommt sie die Antwort der ersten. Kam keine an, holt der Browser sie
 * unter `/api/answers/<kennung>` ab.
 *
 * Nur im Speicher und nur für Minuten: nach einem Neustart von Strix ist die Antwort weg, und der
 * Browser meldet dann, was er ohne sie gemeldet hätte.
 */

import { getSession } from './session';

export const REQUEST_HEADER = 'X-Strix-Request';
/** Steht an jeder abgeholten Antwort: sie kommt von der Handlung und nicht von dieser Route. */
export const ANSWER_HEADER = 'X-Strix-Answer';

const ID = /^[0-9a-f]{32}$/;
const KEEP_MS = 5 * 60_000;
const MAX_ANSWERS = 500;

interface Stored {
  status: number;
  type: string;
  body: string;
}

interface Entry {
  /** Methode und Pfad: eine Kennung gilt nur für ihre Anfrage. */
  what: string;
  answer: Promise<Stored>;
  /** Wann die Antwort feststand. `null`: die Handlung läuft noch. */
  doneAt: number | null;
}

// Next bündelt jede Route für sich, ein Zustand im Modul wäre je Route ein eigener.
const g = globalThis as typeof globalThis & { __strixAnswers?: Map<string, Entry> };
const answers = (g.__strixAnswers ??= new Map());

function forget(now: number): void {
  for (const [key, entry] of answers) {
    // In der Reihenfolge des Entstehens: über der Grenze gehen die ältesten zuerst.
    if (entry.doneAt !== null && (now - entry.doneAt > KEEP_MS || answers.size > MAX_ANSWERS)) answers.delete(key);
  }
}

const respond = ({ status, type, body }: Stored, repeated: boolean) =>
  new Response(body, { status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store', ...(repeated ? { [ANSWER_HEADER]: '1' } : {}) } });

/** Um eine schreibende Route: dieselbe Anfrage ein zweites Mal bekommt die Antwort der ersten. */
export function onlyOnce<A extends unknown[]>(
  handler: (request: Request, ...rest: A) => Promise<Response>
): (request: Request, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    const id = request.headers.get(REQUEST_HEADER) ?? '';
    // Ohne Konto antwortet die Route selbst mit ihrer Absage.
    const userId = ID.test(id) ? (await getSession()).userId : '';
    if (!userId) return handler(request, ...rest);

    const key = `${userId}:${id}`;
    const what = `${request.method} ${new URL(request.url).pathname}`;
    const known = answers.get(key);
    if (known?.what === what) return respond(await known.answer, true);
    if (known) return handler(request, ...rest);

    forget(Date.now());
    const entry: Entry = {
      what,
      doneAt: null,
      answer: handler(request, ...rest).then(async (response) => ({
        status: response.status,
        type: response.headers.get('Content-Type') ?? 'application/json',
        body: await response.text(),
      })),
    };
    answers.set(key, entry);
    try {
      return respond(await entry.answer, false);
    } catch (err) {
      answers.delete(key);
      throw err;
    } finally {
      entry.doneAt = Date.now();
    }
  };
}

/** Die Antwort auf eine frühere Anfrage dieses Kontos. `null`: unbekannt. `'running'`: noch keine nach `waitMs`. */
export async function answerFor(userId: string, id: string, waitMs: number): Promise<Response | 'running' | null> {
  const entry = answers.get(`${userId}:${id}`);
  if (!entry) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'running'>((resolve) => {
    timer = setTimeout(() => resolve('running'), waitMs);
  });
  try {
    const answer = await Promise.race([entry.answer, late]);
    return answer === 'running' ? answer : respond(answer, true);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
