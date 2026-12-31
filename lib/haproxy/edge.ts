/**
 * Die `bind`-Zeilen auf den Stand der Ziele bringen (`listeners.ts`), vor jeder Prüfung der Datei. Rein.
 */

import { HaproxyConfigError, parseHaproxyConfig } from './config';
import { usesClientCerts } from './client-cert';
import { ListenerError, plainListeners, syncListeners } from './listeners';
import { passthroughEntries } from './passthrough';
import { inRealPorts } from './trial-ports';

/** `proxyFrom`: von wo HAProxy das PROXY-Protokoll annimmt. Fehlt es, bleibt es, wie es ist. */
export function syncEdge(given: string, proxyFrom?: readonly string[]): string {
  const clientCerts = usesClientCerts(given);
  const passthrough = passthroughEntries(given);
  if (!clientCerts && passthrough.length === 0 && proxyFrom === undefined && plainListeners(given) === given) return given;
  try {
    return inRealPorts(given, (text) =>
      syncListeners(text, {
        clientCerts,
        passthrough,
        httpDomains: parseHaproxyConfig(text).flatMap((service) => service.domains),
        proxyFrom,
      })
    );
  } catch (err) {
    if (err instanceof ListenerError) throw new HaproxyConfigError(err.reason);
    throw err;
  }
}
