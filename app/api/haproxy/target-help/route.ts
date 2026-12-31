import { requireCsrf, requireSession } from '@/lib/session';
import { handleError, jsonBody, ok } from '@/lib/api';
import { checkTarget, targetSuggestions } from '@/lib/haproxy/target-help';

/** Die Container dieses Servers, die sich als Ziel eintragen lassen. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok({ suggestions: await targetSuggestions() });
  } catch (err) {
    return handleError(err);
  }
}

/** Ob unter einer Adresse etwas antwortet. Ändert nichts, deshalb ohne Audit. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    await requireSession(request);
    const { target } = await jsonBody<{ target?: unknown }>(request);
    return ok(await checkTarget(target));
  } catch (err) {
    return handleError(err);
  }
}
