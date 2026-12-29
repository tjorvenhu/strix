/**
 * `haproxy.cfg` aus der Zeit vor einer Umbenennung auf den heutigen Stand bringen: die Bezeichner
 * mit einem früheren Namen, und CrowdSec, das nicht mehr dazugehört.
 *
 * Rein, damit sich jede Zeile prüfen lässt. Umbenannt wird nur, was Strix selbst
 * geschrieben hat. Eine Domain oder ein Backend des Benutzers, in dem das Wort zufällig
 * vorkommt, bleibt.
 */

import { OLD_NAMES } from '@/bin/legacy-name.mjs';

/** CrowdSec gab es nur unter dem ersten Namen. */
const FIRST = OLD_NAMES[OLD_NAMES.length - 1].name;
const OLD_CROWDSEC = `${FIRST}_crowdsec`;
/** Die Ordner, die Strix unter `/etc/haproxy` anlegt und auf die `haproxy.cfg` zeigt. */
export const RENAMED_DIRS = ['lock', 'ca', 'geo', 'shield'] as const;

/** Die Bezeichner, die mit dem Namen beginnen: Sperren, Zugriffsschutz, Schutzregeln. */
const TOKENS = [
  'lock_', 'blocked_ips\\b', 'blocked_countries\\b',
  'bans\\b', 'watch\\b', 'caught\\b', 'banned\\b', 'over\\b', 'listed\\b', 'probe\\b', 'shield_free\\b', 'bot\\b', 'bot_',
];

const SECTION = /^(global|defaults|frontend|backend|listen|userlist|peers|resolvers|cache|program|http-errors|ring|log-forward|mailers|crt-store|traces|fcgi-app)\b/;

/** Eine Zeile, mit der eine Anfrage durch CrowdSec ging, oder ihre Überschrift. */
function isCrowdsecLine(line: string): boolean {
  return (
    /^# CrowdSec(:|$)/.test(line) ||
    /^filter spoe engine crowdsec\b/.test(line) ||
    /^http-request send-spoe-group crowdsec\b/.test(line) ||
    line.startsWith(`# ${FIRST}-app:`) ||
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

/** Ein Ziel, das genau so heißt, legt nur der Assistent an: die Oberfläche selbst. */
function renameSurfaceTarget(text: string, old: string): string {
  const taken = new RegExp(`^\\s*(?:# AUTO: strix|backend strix|listen strix)\\s*$`, 'm');
  if (!new RegExp(`^\\s*# AUTO: ${old}\\s*$`, 'm').test(text) || taken.test(text)) return text;
  return text
    .replace(new RegExp(`^(\\s*# AUTO: )${old}(?=\\s*$)`, 'gm'), '$1strix')
    .replace(new RegExp(`^(\\s*backend )${old}(?=\\s*$)`, 'gm'), '$1strix')
    .replace(new RegExp(`^(\\s*use_backend )${old}(?=\\s)`, 'gm'), '$1strix')
    .replace(new RegExp(`(?<![\\w.-])(host_|pass_|strix_lock_)${old}(?![\\w.-])`, 'g'), '$1strix')
    .replace(new RegExp(`(?<=\\btable |sc_http_req_rate\\(2,)${old}(?![\\w.-])`, 'g'), 'strix');
}

/**
 * Ordner, Variablen und Bezeichner, die mit `name` beginnen, auf `strix` bringen.
 * `locks: false` lässt alles mit `_lock_` stehen, also Cookie und Feld der Passwortsperre.
 */
export function renameTokens(text: string, name: string, { locks = true } = {}): string {
  const tokens = locks ? TOKENS : TOKENS.filter((token) => token !== 'lock_');
  return text
    .replace(new RegExp(`/etc/haproxy/${name}-(${RENAMED_DIRS.join('|')})(?=/|\\s|$)`, 'gm'), (path, dir: string) =>
      dir === 'lock' && !locks ? path : `/etc/haproxy/strix-${dir}`
    )
    .replace(new RegExp(`\\btxn\\.${name}_`, 'g'), 'txn.strix_')
    .replace(new RegExp(`(?<![\\w.-])${name}_(${tokens.join('|')})`, 'g'), 'strix_$1');
}

export function renameConfig(text: string): string {
  const mentionsCrowdsec = /crowdsec/i.test(text) || text.includes(`# ${FIRST}-app:`);
  let next = mentionsCrowdsec ? withoutCrowdsec(text) : text;
  // Der Satz stand in der Grundkonfiguration bis 0.8, als noch acme.sh ausstellte. Die Regel darunter gilt weiter.
  next = next.replace(/^(\s*# )ACME-Challenge an acme\.sh weiterleiten(?=\s*$)/gm, '$1Prüfung für Zertifikate an Strix weiterleiten');

  for (const { name, label, word } of OLD_NAMES) {
    next = renameTokens(next, name).replace(new RegExp(`\\b${label}SRV\\b`, 'g'), 'STRIXSRV');
    next = renameSurfaceTarget(next, name);

    // Die Gruppe, die der Assistent angelegt hat. Gibt es schon eine mit dem neuen Namen, bleibt sie.
    if (!/^\s*#\s*(BEGIN|END)\s+AUTO\s+STRIX\s/im.test(next)) {
      next = next.replace(new RegExp(`^(\\s*#\\s*(?:BEGIN|END)\\s+AUTO\\s+)${label}(?=\\s)`, 'gim'), '$1STRIX');
    }
    // In Kommentaren steht der Name als Wort, etwa im Kopf der Datei.
    next = next.replace(/^\s*#.*$/gm, (line) =>
      /\sAUTO\s/i.test(line) ? line : line.replace(new RegExp(`\\b${word}\\b`, 'g'), 'Strix')
    );
  }
  return next;
}
