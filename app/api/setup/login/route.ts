import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { getClientIP, logAudit } from '@/lib/audit';
import { createProvider } from '@/lib/auth/oidc/providers';
import { msg } from '@/lib/i18n';
import { requireCsrf, requireSession } from '@/lib/session';
import { readSetupView } from '@/lib/setup';
import { assertSetupOpen } from '@/lib/setup/run';
import { getSetupState, updateSetupState } from '@/lib/setup/store';

/**
 * Die Einrichtung: ein Anbieter für die Anmeldung, oder keiner. Erst nach der Adresse, an ihr hängt die
 * Weiterleitungs-URI. Anmelden kann sich darüber jemand erst, wenn die Oberfläche dort steht.
 */
export async function PUT(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await assertSetupOpen();
    const body = await jsonBody(request);
    if (!(await getSetupState()).domain) throw new ApiError(msg('Bitte geben Sie zuerst die Domain der Oberfläche ein.'));
    if (body.skip !== true) await createProvider(body, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    await updateSetupState({ login: body.skip === true ? 'skipped' : 'set' });
    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'setup_updated',
      resource: 'settings',
      details: `Anmeldung über einen Anbieter: ${body.skip === true ? 'übersprungen' : 'eingerichtet'}`,
      ip: getClientIP(request),
    });
    return ok({ setup: await readSetupView() });
  } catch (err) {
    return handleError(err);
  }
}
