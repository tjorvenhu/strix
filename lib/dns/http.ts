/**
 * Der gemeinsame Weg zu den Anbietern mit einer API im Internet: Zeitlimit, kein
 * Zwischenspeicher, und eine Meldung, wenn niemand antwortet. Was eine Antwort heißt, weiß
 * nur der Anbieter selbst.
 *
 * Die Zugangsdaten gehen in Kopfzeile oder Rumpf mit, nie in der Adresse, und keine Meldung von
 * hier nennt sie. Einer Weiterleitung folgt Strix nicht: sie gingen sonst an eine fremde Stelle.
 */

import { msg } from '../i18n';
import { DnsUnreachableError } from './errors';

const TIMEOUT_MS = 10_000;

/** `label` ist der Name des Anbieters für die Meldung. */
export async function fetchProvider(label: string, url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Next cacht `fetch` von sich aus. Ein zwischengespeicherter Eintragsbestand wäre genau
      // die zweite Quelle, gegen die es hier keine Collection gibt.
      cache: 'no-store',
    });
  } catch (err) {
    throw new DnsUnreachableError(
      err instanceof Error && err.name === 'TimeoutError'
        ? msg('{provider} hat nicht rechtzeitig geantwortet.', { provider: label })
        : msg('{provider} ist nicht erreichbar.', { provider: label }),
      502
    );
  }
}
