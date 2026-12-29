/**
 * Warten, bis Sicherung, Zurückspielen und Update einander nicht mehr im Weg
 * stehen. Für die nächtlichen Läufe: beide dürfen auf dieselbe Uhrzeit gestellt
 * sein, und eine Absage hieße, dass einer davon jede Nacht ausfällt.
 *
 * Rein, damit `tests/backup/backup.test.ts` jeden Ausgang nachrechnen kann.
 */

import { ApiError } from '../api';

/** Ein Abbild über eine langsame Leitung und die Frist der Übergabe passen hinein. */
export const WAIT_FOR_OTHERS_MS = 60 * 60_000;
const LOOK_AGAIN_MS = 5000;

export interface WaitOptions {
  timeoutMs?: number;
  everyMs?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `true`, sobald nichts mehr im Weg steht, `false` nach Ablauf der Frist. */
export async function waitUntilFree(
  busy: () => boolean | Promise<boolean>,
  { timeoutMs = WAIT_FOR_OTHERS_MS, everyMs = LOOK_AGAIN_MS }: WaitOptions = {}
): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (await busy()) {
    if (Date.now() >= until) return false;
    await sleep(everyMs);
  }
  return true;
}

/**
 * `start` rufen, sobald nichts mehr im Weg steht. Kam in dem Moment etwas
 * anderes zuvor (409), noch einmal warten. Nach der Frist ist die Absage von
 * `start` das Ergebnis.
 */
export async function whenFree<T>(
  busy: () => boolean | Promise<boolean>,
  start: () => Promise<T>,
  { timeoutMs = WAIT_FOR_OTHERS_MS, everyMs = LOOK_AGAIN_MS }: WaitOptions = {}
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    await waitUntilFree(busy, { timeoutMs: Math.max(0, until - Date.now()), everyMs });
    try {
      return await start();
    } catch (err) {
      const refused = err instanceof ApiError && err.status === 409;
      // Eine Absage, obwohl nichts läuft, hat einen anderen Grund: Warten hilft da nicht.
      if (!refused || Date.now() >= until || !(await busy())) throw err;
    }
  }
}
