import { onlyOnce } from '@/lib/answers';
import { ApiError, handleError, jsonBody, ok } from '@/lib/api';
import { getClientIP, logAudit } from '@/lib/audit';
import { loadAccessLook } from '@/lib/auth/site-page';
import { BRANDING_IMAGE_MAX_BYTES } from '@/lib/branding/branding';
import { parsePageDesign } from '@/lib/haproxy/page-design';
import { getLocale } from '@/lib/i18n/server';
import { savePortalDesign } from '@/lib/portal/design-store';
import { requireCsrf, requireSession } from '@/lib/session';

/** Das Aussehen der Portalseite. Die Seite schickt Strix selbst, HAProxy erfährt davon nichts. */

export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await loadAccessLook(true));
  } catch (err) {
    return handleError(err);
  }
}

export const PUT = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { design } = await jsonBody<{ design?: unknown }>(request);
    const parsed = parsePageDesign(design, await getLocale(), BRANDING_IMAGE_MAX_BYTES);
    if (!parsed.ok) throw new ApiError(parsed.error);
    await savePortalDesign(parsed.design);
    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'portal_updated',
      resource: 'portal',
      details: `Gestaltung der Seite: ${parsed.design.mode === 'designed' ? 'eigene' : 'wie die Fehlerseiten'}`,
      ip: getClientIP(request),
    });
    return ok(await loadAccessLook(true));
  } catch (err) {
    return handleError(err);
  }
});
