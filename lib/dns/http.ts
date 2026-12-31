/**
 * Der gemeinsame Weg zu den Anbietern mit einer API im Internet: Zeitlimit, kein
 * Zwischenspeicher, und eine Meldung, wenn niemand antwortet. Was eine Antwort heißt, weiß
 * nur der Anbieter selbst.
 *
 * Die Zugangsdaten gehen in Kopfzeile oder Rumpf mit, nie in der Adresse, und keine Meldung von
 * hier nennt sie. Einer Weiterleitung folgt Strix nicht: sie gingen sonst an eine fremde Stelle.
 */

import { ApiError } from '../api';
import { msg } from '../i18n';
import { unpackFields } from './access';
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

export interface ProviderAnswer {
  status: number;
  headers: Headers;
  text: string;
  /** Der Rumpf als JSON, `null`, wenn er keins ist. */
  json: unknown;
}

/** So oft wartet Strix eine Ratengrenze ab, und so lange höchstens je Mal. */
const RATE_RETRIES = 2;
const RATE_WAIT_MAX_S = 10;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Eine Anfrage samt Rumpf. Eine Ratengrenze wird kurz abgewartet, wenn der Anbieter sagt, wie
 * lange. Danach, und bei einem Fehler auf seiner Seite (5xx), ist er so gut wie nicht erreichbar:
 * beides sagt nichts über die Zugangsdaten.
 */
export async function callProvider(label: string, url: string, init: RequestInit = {}): Promise<ProviderAnswer> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchProvider(label, url, init);
    const text = await response.text().catch(() => {
      throw new DnsUnreachableError(msg('{provider} hat nicht rechtzeitig geantwortet.', { provider: label }), 502);
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after') ?? '1');
      if (attempt < RATE_RETRIES && seconds >= 0 && seconds <= RATE_WAIT_MAX_S) {
        await pause(seconds * 1000);
        continue;
      }
      throw rateLimited(label);
    }
    if (response.status >= 500) {
      throw new DnsUnreachableError(
        msg('{provider} hat gerade eine Störung (HTTP {status}). Bitte später noch einmal versuchen.', {
          provider: label,
          status: response.status,
        }),
        502
      );
    }
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Kein JSON: leer nach dem Entfernen, XML bei Route 53.
    }
    return { status: response.status, headers: response.headers, text, json };
  }
}

export function rateLimited(label: string): DnsUnreachableError {
  return new DnsUnreachableError(
    msg('{provider} nimmt gerade keine weiteren Anfragen an. Bitte in einer Minute noch einmal versuchen.', {
      provider: label,
    }),
    502
  );
}

/** Die Angaben eines Zugangs mit mehreren Feldern. Fehlt eine Pflichtangabe, ist er keiner für diesen Anbieter. */
export function readFields<K extends string>(
  token: string,
  label: string,
  required: readonly K[]
): Record<K, string> & Partial<Record<string, string>> {
  const fields = unpackFields(token);
  if (required.some((name) => !fields[name])) {
    throw new ApiError(
      msg('Die gespeicherten Zugangsdaten für {provider} sind unvollständig. Bitte neu hinterlegen.', { provider: label }),
      409
    );
  }
  return fields as Record<K, string>;
}

/** Die Zugangsdaten gelten nicht. */
export function credentialsRejected(label: string): ApiError {
  return new ApiError(
    msg('{provider} hat die Zugangsdaten abgelehnt. Bitte prüfen Sie, ob sie vollständig kopiert sind und noch gelten.', {
      provider: label,
    }),
    502
  );
}

/**
 * Was eine Ablehnung heißt. `detail` ist der Satz des Anbieters: benannt werden die Fälle, die
 * hier wirklich vorkommen, alles andere geht mit seinem Satz weiter.
 */
export function refused(label: string, status: number, detail: string | null): ApiError {
  switch (status) {
    case 401:
      return credentialsRejected(label);
    case 403:
      return new ApiError(
        msg('{provider}: Der Zugang darf das nicht. Bitte prüfen Sie, ob er die Zone lesen und ändern darf.', {
          provider: label,
        }),
        403
      );
    case 404:
      return new ApiError(
        msg('{provider} kennt diese Zone oder diesen Eintrag nicht (mehr).', { provider: label }),
        404
      );
    default:
      return new ApiError(
        detail
          ? msg('{provider}: {message}', { provider: label, message: detail.slice(0, 300) })
          : msg('{provider} hat mit {status} geantwortet.', { provider: label, status }),
        status >= 400 ? 409 : 502
      );
  }
}

/** Eine abgeschnittene Liste zeigte einen Namen als frei, der es nicht ist. Deshalb lieber gar keine. */
export function tooMany(label: string): ApiError {
  return new ApiError(msg('{provider} liefert mehr Zonen oder Einträge, als Strix liest.', { provider: label }), 502);
}
