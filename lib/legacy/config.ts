/**
 * `haproxy.cfg` aus der Zeit vor der Umbenennung auf den heutigen Stand bringen: die Bezeichner
 * mit dem früheren Namen, und CrowdSec, das nicht mehr dazugehört.
 *
 * Rein, damit sich jede Zeile prüfen lässt. Umbenannt wird nur, was Tyto selbst
 * geschrieben hat. Eine Domain oder ein Backend des Benutzers, in dem das Wort zufällig
 * vorkommt, bleibt.
 */

import { OLD_LABEL, OLD_NAME } from '@/bin/legacy-name.mjs';

const OLD_CROWDSEC = `${OLD_NAME}_crowdsec`;
/** Die Ordner, die Tyto unter `/etc/haproxy` anlegt und auf die `haproxy.cfg` zeigt. */
export const RENAMED_DIRS = ['lock', 'ca', 'geo'] as const;

const SECTION = /^(global|defaults|frontend|backend|listen|userlist|peers|resolvers|cache|program|http-errors|ring|log-forward|mailers|crt-store|traces|fcgi-app)\b/;

/** Eine Zeile, mit der eine Anfrage durch CrowdSec ging, oder ihre Überschrift. */
function isCrowdsecLine(line: string): boolean {
  return (
    /^# CrowdSec(:|$)/.test(line) ||
    /^filter spoe engine crowdsec\b/.test(line) ||
    /^http-request send-spoe-group crowdsec\b/.test(line) ||
    line.startsWith(`# ${OLD_NAME}-app:`) ||
    (/^(acl|http-request|http-response)\b/.test(line) && (line.includes(`${OLD_CROWDSEC}_`) || line.includes('txn.crowdsec.')))
  );
}

function withoutCrowdsec(text: string): string {
  const out: string[] = [];
  let inBouncer = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === `backend ${OLD_CROWDSEC}_spoa`) {
      inBouncer = true;
      continue;
    }
    // Der Abschnitt endet am nächsten oder an einem Kommentar, der schon zu diesem gehört.
    if (inBouncer && (SECTION.test(line) || line.startsWith('#'))) inBouncer = false;
    if (inBouncer || isCrowdsecLine(line)) continue;
    // Zwei Leerzeilen hintereinander entstehen nur dort, wo etwas weggefallen ist.
    if (line === '' && out.length > 0 && out[out.length - 1].trim() === '') continue;
    out.push(raw);
  }
  return out.join('\n');
}

export function renameConfig(text: string): string {
  const mentionsCrowdsec = /crowdsec/i.test(text) || text.includes(`# ${OLD_NAME}-app:`);
  let next = mentionsCrowdsec ? withoutCrowdsec(text) : text;

  next = next
    .replace(new RegExp(`/etc/haproxy/${OLD_NAME}-(${RENAMED_DIRS.join('|')})(?=/|\\s|$)`, 'gm'), '/etc/haproxy/tyto-$1')
    .replace(new RegExp(`(?<![\\w.-])${OLD_NAME}_(lock_|blocked_ips\\b|blocked_countries\\b)`, 'g'), 'tyto_$1')
    .replace(new RegExp(`\\b${OLD_LABEL}SRV\\b`, 'g'), 'TYTOSRV');

  // Die Gruppe, die der Assistent angelegt hat. Gibt es schon eine mit dem neuen Namen, bleibt sie.
  if (!/^\s*#\s*(BEGIN|END)\s+AUTO\s+TYTO\s/im.test(next)) {
    next = next.replace(new RegExp(`^(\\s*#\\s*(?:BEGIN|END)\\s+AUTO\\s+)${OLD_LABEL}(?=\\s)`, 'gim'), '$1TYTO');
  }
  // In Kommentaren steht der Name als Wort, etwa im Kopf der Datei.
  return next.replace(/^\s*#.*$/gm, (line) => (/\sAUTO\s/i.test(line) ? line : line.replace(new RegExp(`\\b${OLD_LABEL}\\b`, 'g'), 'Tyto')));
}
