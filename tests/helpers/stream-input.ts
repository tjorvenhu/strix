import { HaproxyConfigError } from '@/lib/haproxy/config';
import type { CreateStreamInput, HaproxyStream } from '@/lib/haproxy/streams';
import { msg } from '@/lib/i18n/translate';

/**
 * Einen gelesenen Abschnitt zurück in die Form bringen, aus der er entstanden
 * ist. Nur für `editable`-Einträge sinnvoll; bei allen anderen wäre das
 * Ergebnis eine Behauptung darüber, was in der Datei steht.
 */
export function toStreamInput(stream: HaproxyStream): CreateStreamInput {
  if (!stream.editable || !stream.scope || stream.port === null) {
    throw new HaproxyConfigError(
      msg(
        '„{id}“ wurde von Hand geändert und lässt sich hier nicht bearbeiten.',
        { id: stream.id }
      )
    );
  }
  return {
    scope: stream.scope,
    id: stream.id,
    name: stream.name,
    port: stream.port,
    ...(stream.domains.length > 0 ? { domains: [...stream.domains] } : {}),
    ...(stream.sendProxy ? { sendProxy: stream.sendProxy } : {}),
    servers: stream.servers.map((s) => ({ name: s.name, target: s.target, weight: s.weight, ...(s.backup ? { backup: true } : {}) })),
    balance: stream.balance,
    check: stream.check,
    allowedSources: [...stream.allowedSources],
    ...(stream.portal ? { portal: structuredClone(stream.portal) } : {}),
    ...(stream.blockedCountries.length > 0 ? { blockedCountries: [...stream.blockedCountries] } : {}),
    ...(stream.allowedCountries.length > 0 ? { allowedCountries: [...stream.allowedCountries] } : {}),
  };
}
