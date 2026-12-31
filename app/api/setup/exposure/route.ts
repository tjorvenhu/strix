import { assertSetupOpen } from '@/lib/setup/run';
import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { logAudit, getClientIP } from '@/lib/audit';
import { EXPOSURES, getSettings, updateSettings } from '@/lib/settings';
import { readSetupView } from '@/lib/setup';
import { readEnterprise } from '@/lib/enterprise-features';
import { getSetupState, updateSetupState } from '@/lib/setup/store';
import type { Exposure } from '@/lib/types';

/**
 * Die Einrichtung: intern oder aus dem Internet erreichbar, dazu die Enterprise-Funktionen.
 *
 * Die Wahl gilt sofort, nicht erst am Ende des Assistenten: an ihr hängt, wie
 * das nächste Zertifikat ausgestellt wird (`lib/haproxy/challenge.ts`), und ein
 * Ziel, das jemand zwischendurch von Hand anlegt, soll schon danach gehen.
 */
export async function PUT(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await assertSetupOpen();
    const body = await jsonBody<{ exposure?: unknown; enterprise?: unknown }>(request);

    const exposure = body.exposure as Exposure;
    if (!EXPOSURES.includes(exposure)) {
      throw new ApiError(
        msg('Bitte wählen Sie, ob der Server nur im eigenen Netz oder aus dem Internet erreichbar ist.')
      );
    }

    const state = await getSetupState();
    await updateSetupState({
      exposure,
      // Die erlaubten Adressen gibt es nur aus dem Internet.
      ...(exposure === 'internal' ? { surfaceIps: [] } : {}),
      // „Übersprungen" gibt es bei einer internen Installation nicht: der Schritt kommt dann wieder.
      ...(exposure === 'internal' && state.dns === 'skipped' ? { dns: 'pending' as const } : {}),
      ...(exposure === 'internal' && state.address === 'skipped' ? { address: 'pending' as const } : {}),
    });
    const enterprise = body.enterprise === undefined ? (await getSettings()).enterprise : readEnterprise(body.enterprise === true);
    await updateSettings({ exposure, enterprise });

    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'setup_updated',
      resource: 'settings',
      details: `Erreichbarkeit: ${exposure === 'internal' ? 'nur im eigenen Netz' : 'aus dem Internet'}${enterprise.length > 0 ? ', Enterprise-Funktionen an' : ''}`,
      ip: getClientIP(request),
    });

    return ok({ setup: await readSetupView() });
  } catch (err) {
    return handleError(err);
  }
}
