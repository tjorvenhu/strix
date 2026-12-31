/** Was in diesem Prozess läuft und einen Tausch von Strix nicht überstünde. Sicherung und Zurückspielen fragt `apply.ts` selbst. */

import { renewalRunning } from '../acme/renew';
import { moveAlive } from '../address-move';
import { proxyBusy } from '../haproxy/provision';
import { msgid } from '../i18n';
import { setupExecutionAlive } from '../setup/run';

/** Als Satz für den Lauf. Umzug und Einrichtung zuerst: ihre Schritte sind selbst Vorgänge am Proxy. */
export function workInProgress(): string | null {
  if (moveAlive()) return msgid('Strix zieht gerade auf eine neue Adresse um. Danach geht es weiter.');
  if (setupExecutionAlive()) return msgid('Die Einrichtung läuft noch. Danach geht es weiter.');
  if (renewalRunning()) return msgid('Zertifikate werden gerade erneuert. Danach geht es weiter.');
  return proxyBusy() ? msgid('Am Reverse-Proxy läuft noch ein Vorgang. Danach geht es weiter.') : null;
}
