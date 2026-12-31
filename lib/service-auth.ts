/**
 * Dienst-zu-Dienst-Authentifizierung für `/api/internal/**`.
 *
 * Die einzige Fläche in Strix, die nicht an `requireSession` hängt und trotzdem
 * schreibt. Deshalb hier die Regeln, aus denen alles Weitere folgt.
 *
 * **Warum es sie gibt.** Ein Deploy-Skript oder eine Pipeline soll eine Domain
 * am Reverse-Proxy anlegen können, ohne dass jemand einen Dialog ausfüllt. Die
 * Richtung ist **Aufrufer → Strix**, nie umgekehrt.
 *
 * **Nur der Hash wird gespeichert.** Der Klartext existiert genau einmal, in
 * der Antwort auf das Anlegen. Ein Token mit Schreibzugriff auf den
 * Reverse-Proxy im Klartext in der Datenbank wäre der Fund, wegen dem ein
 * Datenbank-Leck zum Totalschaden wird. Kein Wiederherstellen, nur
 * Neuausstellen.
 *
 * **Kein Vergleich in JavaScript.** Nachgeschlagen wird über den Unique-Index
 * auf `tokenHash`. Ein `===` über alle Zeilen wäre nicht nur langsam, sondern
 * zeitabhängig; hier entscheidet der Index, und der sieht nur den Hash.
 *
 * **Jeder schreibende Aufruf steht im Audit**, mit dem Namen des aufrufenden
 * Dienstes. Wer im Nachhinein fragt, wer eine Domain angelegt hat, bekommt
 * einen Namen und keine ID — deshalb wird ein zurückgezogenes Token gesperrt
 * und nicht gelöscht.
 *
 * **Ein Token hat eines von drei Rechten** (`lib/service-access.ts`), und geprüft
 * wird hier, bevor eine Route etwas tut: sie muss dafür nichts angeben und kann
 * es deshalb nicht vergessen. Was kein Token darf (Geheimnisse, Konten, die
 * Adresse von Strix), fehlt in der API ganz und steht in docs/mcp.md. Dazu
 * kommt die Liste der Adressen, von denen es gelten darf (`lib/ip-allow.ts`);
 * ein leeres Feld heißt dort „keine Einschränkung".
 */

import { createHash, randomBytes } from 'crypto';
import { listDocuments, updateDocument, Query } from './db';
import { COLLECTIONS } from './types';
import { ApiError } from './api';
import { msg } from './i18n/translate';
import { getClientIP, logAudit, serviceActor } from './audit';
import { ACCESS_LABELS, ACCESS_LEVELS, accessOf, accessRefusal, allows, needOf, type AccessLevel } from './service-access';
import { ipAllowed, parseAllowedIps, readableEntry } from './ip-allow';
import { failuresBlocked, rateKey, recordFailure } from './rate-limit';
import type { ServiceToken } from './types';

/**
 * Erkennbares Präfix.
 *
 * Ein Präfix ist kein Schmuck: Secret-Scanner in Git-Hosts und CI erkennen
 * Token an ihrer Form, und ein Token ohne Form fällt beim versehentlichen
 * Commit niemandem auf. Geprüft wird es nicht: ein früher ausgestelltes Token mit anderem
 * Präfix gilt weiter.
 */
const TOKEN_PREFIX = 'strix_';
const TOKEN_BYTES = 32;

/** So viele Zeichen des Klartexts sind später noch sichtbar. */
const VISIBLE_PREFIX_LENGTH = 12;

/** Nur Fehlversuche zählen: ein Dienst mit hundert Aufrufen am Tag hätte sich sonst selbst ausgesperrt. */
const FAILURES_PER_HOUR = 20;
const HOUR_MS = 60 * 60 * 1000;

export function generateServiceToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`;
}

export function hashServiceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function tokenPrefix(token: string): string {
  return token.slice(0, VISIBLE_PREFIX_LENGTH);
}

/**
 * Das Token aus dem Header ziehen.
 *
 * `Authorization: Bearer …` und `X-Service-Token: …` — der zweite, weil manche
 * Proxys den Authorization-Header abräumen oder für sich beanspruchen.
 */
export function extractToken(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    const value = auth.slice(7).trim();
    if (value) return value;
  }
  const header = request.headers.get('x-service-token')?.trim();
  return header || null;
}

export interface ServiceIdentity {
  id: string;
  name: string;
  access: AccessLevel;
}

// Am Prozess und nicht im Modul, wie in `rate-limit.ts`.
const g = globalThis as typeof globalThis & { __strixNotedRefusals?: Map<string, number> };
const noted = (g.__strixNotedRefusals ??= new Map());

/** Ein Skript fragt oft im Minutentakt. Im Protokoll steht dieselbe Absage deshalb einmal je Stunde. */
function noteOnce(key: string): boolean {
  const now = Date.now();
  if ((noted.get(key) ?? 0) > now - HOUR_MS) return false;
  if (noted.size > 1000) noted.clear();
  noted.set(key, now);
  return true;
}

/**
 * Aufrufenden Dienst feststellen oder abbrechen.
 *
 * ── Die Ausgänge und ihre Statuscodes ──
 *
 * **401 bei unbekanntem oder zurückgezogenem Token**, mit derselben Meldung für
 * beides: ob ein Token nie existiert hat oder gesperrt wurde, geht den Aufrufer
 * nichts an. Der Unterschied hilft nur jemandem, der Token durchprobiert.
 *
 * **403 bei nicht freigegebener Adresse**, und hier ausdrücklich MIT
 * Begründung. Der Aufrufer hat sein Token bereits bewiesen — ihm zu sagen,
 * woran es lag, verrät nichts, was er nicht ohnehin erfragen könnte. Umgekehrt
 * ist ein wortloses 401 an dieser Stelle die Sorte Fehler, an der jemand eine
 * Stunde sucht, weil sie wie ein falscher Schlüssel aussieht und keiner ist.
 *
 * Die Ablehnung zählt als Fehlversuch und steht im Audit. Ein Token, das von
 * einer fremden Adresse auftaucht, ist der Fall, für den die Liste da ist —
 * dass es passiert, soll man nachlesen können und nicht erst bemerken, wenn
 * jemand danach sucht.
 */
export async function requireServiceToken(request: Request): Promise<ServiceIdentity> {
  // `getClientIP` und nicht der linkeste X-Forwarded-For-Eintrag: der ist vom
  // Aufrufer gesetzt und frei wählbar. Wer ihn je Versuch dreht, hätte den
  // Fehlversuchszähler damit wirkungslos gemacht. Steht so in lib/audit.ts.
  const ip = getClientIP(request);
  const failureKey = `api-key-failures:${rateKey(ip)}`;

  // Vor dem Nachschlagen, damit die Datenbank nicht der Flaschenhals ist, den
  // jemand mit erfundenen Token belastet.
  if (failuresBlocked(failureKey, FAILURES_PER_HOUR, HOUR_MS).blocked) {
    throw new ApiError('Zu viele Fehlversuche.', 429);
  }

  const token = extractToken(request);
  if (!token) {
    recordFailure(failureKey);
    throw new ApiError('Service-Token ungültig.', 401);
  }

  const matches = await listDocuments<ServiceToken>(COLLECTIONS.SERVICE_TOKENS, [
    Query.equal('tokenHash', hashServiceToken(token)),
    Query.limit(1),
  ]);

  const found = matches[0];
  if (!found || found.revokedAt) {
    recordFailure(failureKey);
    throw new ApiError('Service-Token ungültig.', 401);
  }

  const allowed = parseAllowedIps(found.allowedIps);
  if (!ipAllowed(allowed, ip)) {
    if (!allowed.some(readableEntry) && noteOnce(`${found.$id} allowedIps`)) {
      console.error(`[api] Die Adressliste des API-Keys „${found.name}“ ist nicht lesbar. Bis sie neu gesetzt ist, gilt er nirgends.`);
    }
    recordFailure(failureKey);
    await logAudit({
      ...serviceActor({ id: found.$id, name: found.name }),
      action: 'service_token_ip_rejected',
      resource: 'service_token',
      resourceId: found.$id,
      details: `${found.name} (${found.prefix}…): Adresse ${ip} steht nicht auf der Freigabeliste`,
      ip,
    });
    throw new ApiError(
      `Die Adresse ${ip} ist für dieses Token nicht freigegeben.`,
      403
    );
  }

  const access = accessOf(found.areas);
  const { pathname } = new URL(request.url);
  if (access === null || !allows(access, needOf(request.method, pathname))) {
    if (noteOnce(`${found.$id} ${request.method} ${pathname}`)) {
      await logAudit({
        ...serviceActor({ id: found.$id, name: found.name }),
        action: 'service_token_area_rejected',
        resource: 'service_token',
        resourceId: found.$id,
        details: `${found.name} (${found.prefix}…): ${request.method} ${pathname} mit dem Recht „${access ? ACCESS_LABELS[access] : found.areas}“`,
        ip,
      });
    }
    // Kein Fehlversuch: das Token ist echt, und das Erlaubte soll es danach weiter dürfen.
    throw new ApiError(accessRefusal(access), 403);
  }

  // Best effort. Ein fehlgeschlagener Zeitstempel darf einen gültigen Aufruf
  // nicht abbrechen — die Angabe ist Komfort, nicht Autorisierung.
  void updateDocument<ServiceToken>(COLLECTIONS.SERVICE_TOKENS, found.$id, {
    lastUsedAt: new Date().toISOString(),
    lastUsedIp: ip,
  }).catch(() => {});

  return { id: found.$id, name: found.name, access };
}

/** Aus einem Request-Rumpf. Wer keines nennt, bekommt „Alles“ wie bisher. Ein unbekanntes wird abgelehnt. */
export function readAccessLevel(value: unknown): AccessLevel {
  if (value === undefined || value === null || value === '') return 'all';
  if (ACCESS_LEVELS.includes(value as AccessLevel)) return value as AccessLevel;
  throw new ApiError(msg('Dieses Recht gibt es nicht. Möglich sind {levels}.', { levels: ACCESS_LEVELS.join(', ') }));
}
