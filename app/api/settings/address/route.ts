import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { logAudit, getClientIP } from '@/lib/audit';
import { checkAddressMove, readAddressMoveView, startAddressMove } from '@/lib/address-move';
import { getSSHConfig, localServer } from '@/lib/helpers';
import { parseHaproxyConfig } from '@/lib/haproxy/config';
import { readConfigText } from '@/lib/haproxy/config-version-store';
import { surfaceTarget } from '@/lib/haproxy/protected';
import { getSettings } from '@/lib/settings';

/**
 * Der Umzug auf eine neue Adresse (Assistent unter „Allgemein").
 *
 * GET ohne Parameter: Stand und letzter Umzug, für das Pollen während des
 * Laufs. GET mit `?ziel=1`: dazu die Kennung des Ziels, über das die Adresse
 * läuft (`surfaceId`), für den Link dorthin. GET mit `?domain=`: die Prüfung der neuen Domain (DNS, Zone,
 * Zertifikat). POST startet den Umzug und antwortet, sobald er läuft.
 */
/** `null`: keines, in keiner Gruppe von Strix, oder die Konfiguration ist nicht lesbar. */
async function surfaceId(): Promise<string | null> {
  const [text, { publicUrl }] = await Promise.all([readConfigText(await getSSHConfig(localServer())), getSettings()]);
  const surface = text === null ? null : surfaceTarget(parseHaproxyConfig(text), { publicUrl });
  return surface?.scope ? surface.serviceId : null;
}

export async function GET(request: Request) {
  try {
    await requireSession(request);
    const params = new URL(request.url).searchParams;
    const domain = params.get('domain');
    if (domain !== null) return ok(await checkAddressMove(domain));
    if (!params.has('ziel')) return ok(await readAddressMoveView());
    const [view, id] = await Promise.all([readAddressMoveView(), surfaceId().catch(() => null)]);
    return ok({ ...view, surfaceId: id });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const body = await jsonBody<{ domain?: unknown; confirmed?: unknown }>(request);

    const ip = getClientIP(request);
    const view = await startAddressMove(String(body.domain ?? ''), body.confirmed === true, {
      userId: session.userId,
      email: session.email,
      ip,
    });

    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'address_move_started',
      resource: 'settings',
      details: `${view.move?.previousUrl ?? 'ohne Adresse'} → https://${view.move?.domain ?? ''}`,
      ip,
    });

    return ok(view);
  } catch (err) {
    return handleError(err);
  }
}
