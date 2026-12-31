import { handleError, jsonBody, ok } from '@/lib/api';
import { previewServiceRun } from '@/lib/haproxy/api-actions';
import { getT } from '@/lib/i18n/server';
import { idempotent } from '@/lib/idempotency';
import { requireServiceToken } from '@/lib/service-auth';

/** Wie `POST /services` oder mit `target` wie `PATCH /services/<id>`, nur ohne etwas zu ändern. */
export const POST = idempotent(async (request: Request) => {
  try {
    await requireServiceToken(request);
    const { t } = await getT();
    const { target, ...body } = await jsonBody<{ target?: string } & Record<string, unknown>>(request);
    const { problems, warnings, ...preview } = await previewServiceRun(target ?? null, body, false);
    return ok({ ...preview, problems: problems.map((entry) => ({ ...entry, text: t(entry.text) })), warnings: warnings.map((entry) => t(entry)) });
  } catch (err) {
    return handleError(err);
  }
});
