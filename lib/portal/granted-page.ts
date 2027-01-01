/** Die Seite nach der Anmeldung am Captive Portal, ohne ihr Skript. Rein. */

import { both, staticButton, staticNote, type Said } from '@/ui/static/page';
import { portalOverview, type PortalGoal } from '@/ui/static/portal';
import type { AccessPage } from '../auth/access-page';
import { PORTAL_PATHS } from '../haproxy/portal';
import { msgid } from '../i18n/translate';

/** `#` ersetzt die Seite selbst, während sie offen ist. */
export const LEFT = both(msgid('noch {minutes} Min.'), { minutes: '#' });

const fill = (text: Said, minutes: string): Said =>
  typeof text === 'string' ? text.replace('#', minutes) : { de: text.de.replace('#', minutes), en: text.en.replace('#', minutes) };

export function grantedPage(addresses: readonly { address: string; minutes: number }[], reachable: readonly PortalGoal[]): AccessPage {
  return {
    symbol: 'ok',
    title: both(msgid('Sie sind freigeschaltet')),
    subtitle: both(msgid('Solange diese Seite offen ist, bleibt es dabei.')),
    action: `<form method="post" action="${PORTAL_PATHS.state}">${staticButton(both(msgid('Jetzt beenden')), null)}</form>`,
    body: portalOverview(
      reachable,
      addresses.map(({ address, minutes }) => ({ address, left: fill(LEFT, String(minutes)) })),
      'own',
      staticNote(both(msgid('Freigeschaltet ist Ihr ganzer Anschluss. Wer im selben Netz ist, kommt auch durch.')))
    ),
  };
}
