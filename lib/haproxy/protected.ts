/**
 * Das Ziel, über das die Oberfläche von Strix erreichbar ist, bleibt stehen.
 *
 * Die Einrichtung legt ein Ziel an, das die Domain der Oberfläche auf den Port
 * von Strix führt. Wer es entfernt, ihm die Domain nimmt oder seine Gruppe
 * abräumt, sperrt sich aus: die Oberfläche, in der sich das rückgängig machen
 * ließe, ist danach nicht mehr erreichbar.
 *
 * ── Woran das Ziel erkannt wird ──
 *
 * An der Adresse von Strix aus den Einstellungen (`publicUrl`), nicht an einem
 * Namen. Geschützt ist das Ziel, dessen Domains den Host dieser Adresse
 * treffen. Ein Name (`strix`, Gruppe `STRIX`) sagte nichts darüber, worüber die
 * Oberfläche wirklich läuft: wer das Ziel von Hand angelegt oder umbenannt hat,
 * wäre ungeschützt, und ein beliebiges Ziel namens `strix` wäre unlöschbar.
 * Ohne Adresse ist nichts geschützt.
 *
 * ── Der Ausweg ──
 *
 * Die Adresse unter „Allgemein" ändern oder leeren, danach greift der Schutz
 * nicht mehr. Die Einrichtung lässt sich nicht erneut öffnen, sie ist kein
 * Ausweg. Die Einrichtung ändert die Domain selbst und setzt die Adresse
 * erst am Ende neu, sie arbeitet deshalb ausdrücklich ohne Schutz
 * (`WITHOUT_SURFACE_PROTECTION`).
 *
 * Die Adresse kommt als Wert herein und wird hier nicht gelesen, wie die Art
 * der Installation in `challenge.ts`: dieselben Funktionen laufen im Browser (Karte und Formular zeigen den Stand,
 * statt einen Knopf anzubieten, der dann scheitert).
 */

import { ownsDomain, type CreateServiceInput } from './config';
import { passedTo, passthroughEntries } from './passthrough';
import { isDefaultHealthcheck } from './healthcheck';
import type { Caller } from './protection-guard';
import { addressInNetwork } from '../geoip/networks';
import { isPublicAddress } from '../setup/rules';
import { msg, type Message } from '../i18n/translate';

/** Was ein Aufrufer zum Vorgang mitgibt. */
export interface SurfaceProtection {
  /** `publicUrl` aus den Einstellungen. `null` heißt: nichts ist geschützt. */
  publicUrl: string | null;
  /**
   * Von wo der Aufrufer kommt, wenn ein Mensch vor der Oberfläche sitzt. Ohne
   * Angabe (API, MCP) prüft `refuseSurfaceLockout` nichts: dort ist die Adresse
   * die eines Skripts und sagt nichts darüber, wer die Oberfläche braucht.
   */
  clientIp?: string | null;
  /** Wer den Vorgang auslöst, auch ein Skript: eine Länderregel am Ziel der Oberfläche träfe API und MCP genauso. */
  caller?: Caller;
}

/** Nur für die Einrichtung (`lib/setup/run.ts`): sie verlegt die Oberfläche selbst. */
export const WITHOUT_SURFACE_PROTECTION: SurfaceProtection = { publicUrl: null };

/** Das geschützte Ziel, wie es die Oberfläche und die Prüfungen brauchen. */
export interface SurfaceTarget {
  serviceId: string;
  scope: string | null;
  /** Der Host der Adresse, klein und ohne Port. */
  host: string;
  /** Die Adresse, wie sie in den Einstellungen steht. */
  url: string;
}

/** Der Host aus der Adresse von Strix. `null` ohne Adresse und bei einer, die keine ist. */
export function surfaceHost(publicUrl: string | null | undefined): string | null {
  if (!publicUrl) return null;
  try {
    return new URL(publicUrl.trim()).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Das Ziel, über das die Adresse läuft.
 *
 * `services` steht in der Reihenfolge der Weichen, und HAProxy nimmt die erste
 * passende. Treffen ein Ziel mit der Domain selbst und eine Wildcard darunter,
 * ist deshalb das obere gemeint und nur dieses geschützt.
 */
export function surfaceTarget(
  services: readonly { id: string; scope: string | null; domains: string[] }[],
  protection: SurfaceProtection
): SurfaceTarget | null {
  const host = surfaceHost(protection.publicUrl);
  if (!host || !protection.publicUrl) return null;
  const service = services.find((entry) => ownsDomain(entry.domains, host));
  if (!service) return null;
  return { serviceId: service.id, scope: service.scope, host, url: protection.publicUrl.trim() };
}

/*
 * Jede Meldung nennt am Ende den Ausweg: die Adresse unter Allgemein ändern.
 * Er steht in jedem Schlüssel ganz, weil ein Schlüssel nicht zusammengesetzt
 * wird (docs/i18n.md).
 */

/**
 * Die Gruppe der Oberfläche trägt nur das Ziel der Oberfläche. Ein weiteres
 * Ziel oder eine TCP-Weiterleitung darin legt niemand von Hand an, und es zieht
 * auch nichts dorthin um: die Gruppe lässt sich nicht entfernen, solange die
 * Oberfläche darin liegt, und alles andere darin hinge an ihrem Schutz.
 *
 * `id` ist der Eintrag, um den es geht (`null` beim Anlegen), `currentScope`
 * seine bisherige Gruppe. Was schon dort liegt, darf bleiben: ein Ziel, das
 * jemand früher von Hand hineingelegt hat, soll sich weiter ändern lassen.
 */
export function refuseSurfaceScopeEntry(
  surface: SurfaceTarget | null,
  scope: string,
  id: string | null,
  currentScope: string | null
): Message | null {
  if (!surface || surface.scope === null) return null;
  const target = surface.scope.toUpperCase();
  if (scope.trim().toUpperCase() !== target) return null;
  if (id !== null && id === surface.serviceId) return null;
  if (currentScope !== null && currentScope.toUpperCase() === target) return null;
  return msg(
    'Die Gruppe {scope} gehört der Oberfläche von Strix. Weitere Ziele und Weiterleitungen kommen in eine andere Gruppe.',
    { scope: surface.scope }
  );
}

/** Die Meldung, wenn dieses Ziel nicht entfernt werden darf, sonst `null`. */
export function refuseSurfaceDelete(surface: SurfaceTarget | null, id: string): Message | null {
  if (!surface || surface.serviceId !== id) return null;
  return msg(
    'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Es lässt sich nicht entfernen. Wer die Adresse ändern will, ändert sie unter Allgemein. Danach lässt sich dieses Ziel entfernen.',
    { url: surface.url }
  );
}

/**
 * Die Meldung, wenn das Ziel nach der Änderung die Domain der Oberfläche nicht
 * mehr trüge, sonst `null`. Alles andere an ihm bleibt änderbar.
 */
export function refuseSurfaceUpdate(
  surface: SurfaceTarget | null,
  id: string,
  nextDomains: string[],
  paused = false
): Message | null {
  if (!surface || surface.serviceId !== id) return null;
  if (paused) {
    return msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Es lässt sich nicht pausieren.', {
      url: surface.url,
    });
  }
  if (ownsDomain(nextDomains, surface.host)) return null;
  return msg(
    'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Die Domain {host} muss deshalb bei diesem Ziel bleiben. Wer die Adresse ändern will, ändert sie unter Allgemein. Danach lässt sich die Domain ändern.',
    { url: surface.url, host: surface.host }
  );
}

/**
 * Womit sich die Oberfläche am eigenen Ziel abschalten ließe: ein umgeschriebener Pfad führt ins Leere, und
 * ein Healthcheck, dem ihre Antwort nicht genügt, nimmt sie aus dem Betrieb. Das PROXY-Protokoll versteht sie nicht.
 */
export function refuseSurfaceOptions(
  surface: SurfaceTarget | null,
  id: string,
  next: Pick<CreateServiceInput, 'sendProxy' | 'rewrite' | 'healthcheck' | 'healthcheckPath' | 'healthcheckHost' | 'healthcheckStatus'>
): Message | null {
  if (!surface || surface.serviceId !== id) return null;
  if (next.rewrite) {
    return msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Der Pfad lässt sich hier nicht umschreiben.', {
      url: surface.url,
    });
  }
  if (next.sendProxy) {
    return msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Sie versteht das PROXY-Protokoll nicht.', {
      url: surface.url,
    });
  }
  return next.healthcheck && !isDefaultHealthcheck(next)
    ? msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Pfad, Host und Statuscodes des Healthchecks bleiben hier, wie sie sind.', {
        url: surface.url,
      })
    : null;
}

/** Ob die Adresse von Strix an diesem Ziel gesperrt ist, egal auf welche Art. */
export function surfaceLocked(surface: SurfaceTarget, lockedDomains: string[]): boolean {
  return ownsDomain(lockedDomains, surface.host);
}

/**
 * Am Ziel der Oberfläche gilt die Sperre nicht für API und MCP (`API_EXEMPT`), an jedem anderen Ziel immer.
 * Ohne bekanntes Ziel bleibt es bei der Eingabe: Einrichtung und Adresswechsel schreiben es, bevor die
 * Adresse in den Einstellungen steht.
 */
export function withOpenApi(input: CreateServiceInput, surface: SurfaceTarget | null, id: string): CreateServiceInput {
  if (!surface) return input;
  const { apiOpen: _ignored, ...rest } = input;
  return surface.serviceId === id ? { ...rest, apiOpen: true } : rest;
}

/**
 * Die Meldung, wenn sich der Aufrufer mit dieser Liste erlaubter Adressen selbst
 * aussperrt, sonst `null`. Dieselbe Regel wie im Assistenten.
 *
 * Nur bei einer öffentlichen Adresse: über einen Tunnel oder aus dem Netz des
 * Servers kommt der Aufrufer später von einer anderen, und genau dieser Weg muss
 * offen bleiben, um eine falsche Liste zu berichtigen.
 */
export function refuseSurfaceLockout(
  surface: SurfaceTarget | null,
  id: string,
  next: Pick<CreateServiceInput, 'clientCert' | 'lockedDomains' | 'passwordLock' | 'userLock' | 'allowedIps' | 'bypassIps' | 'deniedPaths' | 'portal'>,
  clientIp: string | null | undefined
): Message | null {
  if (!surface || surface.serviceId !== id) return null;
  // Auch der Browser, der es zurücknehmen will, und jeder Aufruf der API bräuchten dann eines.
  if (next.clientCert?.required) {
    return msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Ein Client-Zertifikat geht hier nur freiwillig.', {
      url: surface.url,
    });
  }
  // Gilt auch für Angemeldete und trifft leicht eine Route, die die Oberfläche selbst braucht.
  if (next.deniedPaths?.length) {
    return msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Einzelne Pfade lassen sich hier nicht sperren.', {
      url: surface.url,
    });
  }
  if (!surfaceLocked(surface, next.lockedDomains) || next.passwordLock || next.userLock) return null;
  // Schaltet jemand das Portal aus, käme niemand mehr hinein, der es wieder einschalten könnte.
  if (next.portal && next.allowedIps && next.allowedIps.length + (next.bypassIps?.length ?? 0) === 0) {
    return msg('Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Neben den angemeldeten Adressen braucht es mindestens eine feste.', {
      url: surface.url,
    });
  }
  if (!clientIp || !isPublicAddress(clientIp)) return null;
  // Ohne Liste bleibt die bisherige stehen, und durch die kam der Aufrufer gerade.
  if (!next.allowedIps || [...next.allowedIps, ...(next.bypassIps ?? [])].some((network) => addressInNetwork(clientIp, network))) return null;
  return msg('Ihre eigene Adresse {ip} steht nicht in der Liste. Die Oberfläche wäre danach für Sie nicht mehr aufrufbar.', {
    ip: clientIp,
  });
}

/** Die Meldung, wenn in dieser Konfiguration ein anderes Ziel die Domain der Oberfläche durchreicht: dann kommt dort niemand mehr an. */
export function refuseSurfacePassthrough(surface: SurfaceTarget | null, config: string, httpDomains: readonly string[]): Message | null {
  const id = surface && passedTo(passthroughEntries(config), httpDomains, surface.host);
  if (!id) return null;
  return msg('Unter {host} ist die Oberfläche von Strix erreichbar ({url}). Diese Domain lässt sich nicht durchreichen.', { host: surface.host, url: surface.url });
}

/** Was `refuseSurfaceLoss` von einem Ziel wissen muss. */
export interface SurfaceCandidate {
  id: string;
  scope: string | null;
  domains: string[];
  servers: { target: string }[];
  redirect: unknown;
}

/**
 * Die Meldung, wenn die Oberfläche mit einer ganzen anderen Konfiguration nicht
 * mehr über ihre Adresse erreichbar wäre, sonst `null`. Für das Zurückholen
 * einer Fassung: dort wechselt nicht ein Ziel, sondern jedes.
 *
 * Verglichen wird das Backend und nicht nur die Domain. In einer alten Fassung
 * kann die Domain an einem anderen Ziel hängen (eine Wildcard darüber) oder auf
 * einen Port zeigen, auf dem Strix nicht mehr antwortet.
 */
export function refuseSurfaceLoss(
  current: readonly SurfaceCandidate[],
  next: readonly SurfaceCandidate[],
  protection: SurfaceProtection
): Message | null {
  const surface = surfaceTarget(current, protection);
  if (!surface) return null;
  const targets = (services: readonly SurfaceCandidate[], id: string | undefined) =>
    services.find((service) => service.id === id && !service.redirect)?.servers.map((s) => s.target.toLowerCase()) ?? [];
  const today = targets(current, surface.serviceId);
  const then = targets(next, surfaceTarget(next, protection)?.serviceId);
  if (then.some((target) => today.includes(target))) return null;
  return msg(
    'Mit dieser Fassung wäre die Oberfläche von Strix nicht mehr erreichbar ({url}): das Ziel {id} fehlt darin oder zeigt woanders hin. Es wurde nichts geändert.',
    { url: surface.url, id: surface.serviceId }
  );
}

/** Die Meldung, wenn in dieser Gruppe das Ziel der Oberfläche liegt, sonst `null`. */
export function refuseSurfaceScopeRemoval(surface: SurfaceTarget | null, scope: string): Message | null {
  if (!surface || surface.scope === null) return null;
  if (surface.scope.toUpperCase() !== scope.trim().toUpperCase()) return null;
  return msg(
    'In dieser Gruppe liegt das Ziel, über das die Oberfläche von Strix erreichbar ist ({url}). Sie lässt sich nicht entfernen. Wer die Adresse ändern will, ändert sie unter Allgemein. Danach lässt sich die Gruppe entfernen.',
    { url: surface.url }
  );
}
