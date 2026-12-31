/**
 * Den Zugang beim DNS-Anbieter vorzeigen, bevor er für Zertifikate abgelegt wird: im Assistenten
 * und unter „Zertifikate, Ausstellung“.
 *
 * Ohne diese Frage fiele ein falscher erst beim Ausstellen auf: mitten im Ausführen, mit der
 * Meldung des ACME-Servers. Unter „DNS“ prüft `connectZone`, dort steht die Domain schon fest.
 *
 * Drei Antworten. `unknown` heißt, der Anbieter ließ sich nicht fragen: dann wird der Zugang
 * trotzdem abgelegt, und das Ausstellen entscheidet. Eine Ablehnung wird nur aus einer Antwort
 * gelesen, die eine ist.
 */

import { ApiError } from '../api';
import { findDnsProvider, zoneAccess } from '../haproxy/dns-credentials';
import { germanText, msg, type Message } from '../i18n/translate';
import { DnsUnreachableError } from './errors';
import { providerFor } from './provider';
import { dnsProviderForHook } from './zones';

/**
 * `message` ist der Satz auf Deutsch (Logs, Tests), `detail` derselbe Satz zum
 * Übersetzen: die Route wirft ihn als `ApiError`, die Seite zeigt ihn mit `t()`.
 */
export type AccessCheck =
  | { result: 'accepted' }
  | { result: 'rejected'; message: string; detail: Message }
  | { result: 'unknown'; message: string; detail: Message };

function withDetail<R extends 'rejected' | 'unknown'>(result: R, detail: Message) {
  return { result, message: germanText(detail), detail };
}

/** Erwartet geprüfte Werte (`validateDnsCredentials`). */
export async function checkDnsAccess(hook: string, values: Record<string, string>): Promise<AccessCheck> {
  const credentials = findDnsProvider(hook);
  const id = dnsProviderForHook(hook);
  if (!credentials || !id) return withDetail('unknown', msg('Für diesen Anbieter gibt es keine Vorabprüfung.'));

  const provider = providerFor(id);
  const token = zoneAccess(credentials, values);
  try {
    await (provider.probe ? provider.probe(token) : provider.listZones(token));
    return { result: 'accepted' };
  } catch (err) {
    if (err instanceof DnsUnreachableError) {
      return withDetail(
        'unknown',
        msg('{provider} war nicht erreichbar. Ob die Zugangsdaten gelten, zeigt sich beim Ausstellen des Zertifikats.', {
          provider: credentials.label,
        })
      );
    }
    // Die Meldung des Anbieters nennt den Grund schon.
    if (err instanceof ApiError) return withDetail('rejected', { text: err.text, params: err.params });
    throw err;
  }
}
