/**
 * Den Zugang bei einem DNS-Anbieter prüfen und ablegen. Assistent und Zertifikate, Ausstellung
 * nehmen denselben Weg: was hier abgelehnt wird, soll nirgends gespeichert sein.
 */

import { ApiError } from '../api';
import { checkDnsAccess, type AccessCheck } from '../dns/access-check';
import { validateDnsCredentials, type DnsProvider } from './dns-credentials';
import { writeDnsCredentials } from './provision';

export interface SavedDnsAccess {
  values: Record<string, string>;
  /** Welche Felder gesetzt wurden, nicht womit: für das Protokoll, das dauerhaft stehen bleibt. */
  fields: string;
  check: Exclude<AccessCheck, { result: 'rejected' }>;
  /** Die Anbieter, die danach vollständig eingetragen sind. */
  dnsHooks: string[];
}

export async function saveDnsAccess(
  server: Parameters<typeof writeDnsCredentials>[0],
  provider: DnsProvider,
  given: Readonly<Record<string, unknown>> | undefined
): Promise<SavedDnsAccess> {
  const { hook } = provider;
  // Nur die Felder des Anbieters, und jedes als getrimmter String. Ein
  // Leerzeichen am Ende eines eingefügten Tokens ist der Fehler, den man beim
  // ersten Wildcard-Antrag sucht und nicht findet.
  const values = Object.fromEntries(provider.fields.map(({ name }) => [name, String(given?.[name] ?? '').trim()]));

  const invalid = validateDnsCredentials({ hook, values, remove: false });
  if (invalid) throw new ApiError(invalid);
  // Vor dem Ablegen: ein abgelehnter Zugang soll nichts überschreiben, das noch gilt.
  const check = await checkDnsAccess(hook, values);
  if (check.result === 'rejected') throw new ApiError(check.detail);

  const dnsHooks = await writeDnsCredentials(server, { hook, values, remove: false });
  const fields = provider.fields.map(({ name }) => name).filter((name) => values[name]).join(', ');
  return { values, fields, check, dnsHooks };
}
