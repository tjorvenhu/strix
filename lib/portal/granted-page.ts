/** Die Seite nach der Anmeldung am Captive Portal, ohne ihr Skript. Rein: die Gestaltung zeigt sie als Vorschau. */

import { both, staticButton, staticNote, staticRows, type Said } from '@/ui/static/page';
import type { AccessPage } from '../auth/access-page';
// Nur der Typ: die Datei dahinter erreicht `lib/db`.
import type { Reachable } from './visitor';
import { PORTAL_PATHS } from '../haproxy/portal';
import { msgid } from '../i18n/translate';

/** `#` ersetzt die Seite selbst, während sie offen ist. */
export const LEFT = both(msgid('noch {minutes} Min.'), { minutes: '#' });

const fill = (text: Said, minutes: string): Said =>
  typeof text === 'string' ? text.replace('#', minutes) : { de: text.de.replace('#', minutes), en: text.en.replace('#', minutes) };

export function grantedPage(
  addresses: readonly { address: string; minutes: number }[],
  reachable: readonly Pick<Reachable, 'name' | 'note' | 'href' | 'icon'>[]
): AccessPage {
  return {
    symbol: 'ok',
    title: both(msgid('Sie sind freigeschaltet')),
    subtitle: both(msgid('Solange diese Seite offen ist, bleibt es dabei.')),
    body:
      staticRows(both(msgid('Ihre Adressen')), addresses.map(({ address, minutes }) => ({ name: address, note: fill(LEFT, String(minutes)) })), 'own') +
      staticRows(both(msgid('Damit erreichbar')), [...reachable]) +
      staticNote(both(msgid('Freigeschaltet ist Ihr ganzer Anschluss. Wer im selben Netz ist, kommt auch durch.'))) +
      `<form method="post" action="${PORTAL_PATHS.state}">${staticButton(both(msgid('Jetzt beenden')), null)}</form>`,
  };
}
