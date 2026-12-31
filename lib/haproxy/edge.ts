/**
 * Die `bind`-Zeilen auf den Stand der Ziele bringen (`listeners.ts`), vor jeder Prüfung der Datei. Rein.
 */

import { HaproxyConfigError, parseHaproxyConfig } from './config';
import { usesClientCerts } from './client-cert';
import { assertUntouched, hasListeners, ListenerError, plainListeners, syncListeners } from './listeners';
import { passthroughEntries } from './passthrough';
import { fromTrialPorts, inRealPorts } from './trial-ports';

function asConfigError<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    if (err instanceof ListenerError) throw new HaproxyConfigError(err.reason);
    throw err;
  }
}

/** Die Datei ohne die Zusätze, um sie zu ändern und danach mit `syncEdge` wieder einzusetzen. */
export function withoutEdge(text: string): string {
  asConfigError(() => assertUntouched(fromTrialPorts(text), passthroughEntries(text)));
  return plainListeners(text);
}

/** `proxyFrom`: von wo HAProxy das PROXY-Protokoll annimmt. Fehlt es, bleibt es, wie es ist. */
export function syncEdge(given: string, proxyFrom?: readonly string[]): string {
  const clientCerts = usesClientCerts(given);
  const passthrough = passthroughEntries(given);
  if (!clientCerts && passthrough.length === 0 && proxyFrom === undefined && !hasListeners(given)) return given;
  const wildcard = passthrough.some((entry) => entry.domains.some((domain) => domain.startsWith('*.')));
  return asConfigError(() =>
    inRealPorts(given, (text) =>
      syncListeners(text, {
        clientCerts,
        passthrough,
        // Nur eine durchgereichte Wildcard nähme sie sonst mit. Dafür die ganze Datei zu deuten dauert.
        httpDomains: wildcard ? parseHaproxyConfig(text).flatMap((service) => service.domains) : [],
        proxyFrom,
      })
    )
  );
}
