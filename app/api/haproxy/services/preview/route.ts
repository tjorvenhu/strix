import { onlyOnce } from '@/lib/answers';
import { handleError, jsonBody, ok } from '@/lib/api';
import { previewServiceRun } from '@/lib/haproxy/api-actions';
import { getT } from '@/lib/i18n/server';
import { requireCsrf, requireSession } from '@/lib/session';

/** Eigene Zeilen eines Ziels prüfen und den Unterschied zeigen, ohne etwas zu ändern. `target` ist beim Ändern die Kennung. */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    await requireSession(request);
    const { t } = await getT();
    const { target, ...body } = await jsonBody<{ target?: string } & Record<string, unknown>>(request);
    const { problems, warnings, ...preview } = await previewServiceRun(target ?? null, body, true);
    return ok({ ...preview, problems: problems.map((entry) => ({ ...entry, text: t(entry.text) })), warnings: warnings.map((entry) => t(entry)) });
  } catch (err) {
    return handleError(err);
  }
});
