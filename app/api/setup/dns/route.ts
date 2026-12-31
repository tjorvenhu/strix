import { assertSetupOpen } from '@/lib/setup/run';
import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { logAudit, getClientIP } from '@/lib/audit';
import { localServer } from '@/lib/helpers';
import { probeProxy, writeDnsCredentials } from '@/lib/haproxy/provision';
import { checkDnsAccess } from '@/lib/dns/access-check';
import { viewDelegationById } from '@/lib/dns/delegation-actions';
import { DELEGATION_HOOK } from '@/lib/dns/delegation-rules';
import { getLocale } from '@/lib/i18n/server';
import { findDnsProvider, validateDnsCredentials, zoneAccess } from '@/lib/haproxy/dns-credentials';
import { readSetupView } from '@/lib/setup';
import { getSetupState, setDnsAccess, updateSetupState } from '@/lib/setup/store';

/**
 * Die Einrichtung: der DNS-Anbieter.
 *
 * Fünf Antworten. Zugangsdaten eintragen (`hook`, `values`), einen schon
 * eingerichteten Hook übernehmen (`keep`), einen CNAME-Weg nehmen, der eben unter
 * `/api/dns/delegations` entstand (`delegation`: seine Kennung), einen eigenen
 * DNS-Server nennen (`manual`), oder den Schritt überspringen (`skip`, aus der Zeit vor
 * `manual`; nur eine öffentliche Installation darf es).
 *
 * „Eigener DNS-Server" heißt: Strix richtet bei keinem Anbieter etwas ein und
 * nennt stattdessen die Einträge, die von Hand gesetzt werden. Das geht intern
 * wie öffentlich. Wie dann Zertifikate entstehen, fragt der nächste Schritt.
 *
 * Geschrieben wird über denselben Weg wie unter Zertifikate, Ausstellung
 * (`writeDnsCredentials`): der Token geht nach `account.conf`. Über Erfolg
 * entscheidet der Rückabgleich: welche Anbieter danach vollständig eingetragen sind.
 *
 * Den Zugang (`zoneAccess`) hält der Assistent verschlüsselt, bis die Einrichtung zu Ende ist: mit der Domain aus dem nächsten Schritt
 * richtet er die Zone unter „DNS" ein und setzt auf Wunsch den Eintrag der
 * Oberfläche. Im Protokoll steht er nie.
 */
export async function PUT(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await assertSetupOpen();
    const body = await jsonBody<{
      hook?: unknown;
      values?: Record<string, unknown>;
      keep?: unknown;
      skip?: unknown;
      manual?: unknown;
      delegation?: unknown;
    }>(request);

    const state = await getSetupState();
    if (!state.exposure) throw new ApiError(msg('Bitte wählen Sie zuerst die Erreichbarkeit.'));

    const audit = (details: string) =>
      logAudit({
        userId: session.userId,
        userEmail: session.email,
        action: 'setup_updated',
        resource: 'settings',
        details,
        ip: getClientIP(request),
      });

    if (body.manual === true) {
      // Ohne Anbieter gibt es keine Wildcard, und das Token des Assistenten hat keinen Zweck mehr.
      await updateSetupState({ dns: 'manual', dnsHook: null, wildcard: false, wildcardBase: null });
      await setDnsAccess(null);
      await audit('DNS-Anbieter: eigener DNS-Server');
      return ok({ setup: await readSetupView(), tokenCheck: null });
    }

    if (body.skip === true) {
      if (state.exposure === 'internal') {
        throw new ApiError(
          msg('Eine interne Installation braucht einen DNS-Anbieter: ohne ihn lässt sich kein Zertifikat ausstellen.')
        );
      }
      // Ohne Anbieter gibt es keine Wildcard.
      await updateSetupState({ dns: 'skipped', dnsHook: null, wildcard: false, wildcardBase: null });
      await setDnsAccess(null);
      await audit('DNS-Anbieter: übersprungen');
      return ok({ setup: await readSetupView(), tokenCheck: null });
    }

    if (typeof body.delegation === 'string') {
      // Dieselbe Prüfung wie hinter dem Knopf: ohne den Eintrag scheiterte erst das Ausführen.
      const view = await viewDelegationById(body.delegation, await getLocale());
      if (view.state !== 'ok' && view.state !== 'unknown') throw new ApiError(view.message, 409);
      await updateSetupState({ dns: 'configured', dnsHook: DELEGATION_HOOK });
      await setDnsAccess(null);
      await audit(`DNS-Anbieter: CNAME-Eintrag für ${view.domain}`);
      return ok({ setup: await readSetupView(), tokenCheck: null });
    }

    const server = localServer();

    if (typeof body.keep === 'string') {
      const hook = body.keep.trim();
      const { dnsHooks } = await probeProxy(server);
      if (!dnsHooks.includes(hook)) {
        throw new ApiError(msg('Der DNS-Anbieter {hook} ist nicht eingerichtet.', { hook }));
      }
      await updateSetupState({ dns: 'configured', dnsHook: hook });
      // Übernommen heißt: das Token kennt nur Strix.
      await setDnsAccess(null);
      await audit(`DNS-Anbieter: ${hook} übernommen`);
      return ok({ setup: await readSetupView(), tokenCheck: null });
    }

    const hook = String(body.hook ?? '').trim();
    const provider = findDnsProvider(hook);
    if (!provider) throw new ApiError(msg('Bitte wählen Sie einen DNS-Anbieter.'));

    const values: Record<string, string> = {};
    for (const field of provider.fields) {
      values[field.name] = String(body.values?.[field.name] ?? '').trim();
    }
    const invalid = validateDnsCredentials({ hook, values, remove: false });
    if (invalid) throw new ApiError(invalid);

    // Vor dem Ablegen: ein abgelehnter Token soll nichts hinterlassen.
    const tokenCheck = await checkDnsAccess(hook, values);
    if (tokenCheck.result === 'rejected') throw new ApiError(tokenCheck.detail);

    const dnsHooks = await writeDnsCredentials(server, { hook, values, remove: false });
    if (!dnsHooks.includes(hook)) {
      throw new ApiError(
        msg(
          'Gespeichert, aber die Angaben sind unvollständig. Bitte prüfen Sie sie noch einmal.',
          { hook }
        )
      );
    }

    await updateSetupState({ dns: 'configured', dnsHook: hook });
    const apiToken = zoneAccess(provider, values);
    await setDnsAccess({ hook, token: apiToken });
    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'haproxy_settings_updated',
      resource: 'server',
      resourceId: server.$id,
      // Welche Felder gesetzt wurden, nicht womit.
      details:
        `DNS-Zugangsdaten für ${provider.label} gesetzt (Einrichtung): ` +
        provider.fields
          .filter((field) => values[field.name])
          .map((field) => field.name)
          .join(', '),
      ip: getClientIP(request),
    });

    return ok({ setup: await readSetupView(), tokenCheck });
  } catch (err) {
    return handleError(err);
  }
}
