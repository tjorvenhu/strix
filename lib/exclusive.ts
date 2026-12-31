/**
 * Eine Schlange je Schlüssel: was denselben trägt, läuft nacheinander. Für Schritte, die erst
 * lesen und dann schreiben, und zwischen denen niemand anderes schreiben darf.
 */

// Am Prozess und nicht im Modul: lädt Next es zweimal, gäbe es sonst zwei Schlangen.
const g = globalThis as typeof globalThis & { __strixQueues?: Map<string, Promise<unknown>> };
const queues = (g.__strixQueues ??= new Map());

/** Führt `task` erst aus, wenn alles davor für diesen Schlüssel fertig ist. */
export async function exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => undefined);
  queues.set(key, tail);
  try {
    return await run;
  } finally {
    if (queues.get(key) === tail) queues.delete(key);
  }
}
