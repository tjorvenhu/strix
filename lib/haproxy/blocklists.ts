/**
 * Öffentliche Sperrlisten: Adressen und Netze, von denen erfahrungsgemäß nur Angriffe
 * kommen. Strix holt sie täglich, HAProxy lädt sie als Datei (`acl … src -f`).
 *
 * Rein: was eine Quelle liefert, wird hier geprüft, bevor es eine Datei wird. Eine
 * kaputte oder gekaperte Liste darf niemanden aussperren, der nicht darauf gehört:
 *  - Nur Adressen und Netze, keine anderen Zeichen erreichen HAProxy.
 *  - Private und besondere Netze fallen heraus: sonst sperrte ein Eintrag das eigene LAN.
 *  - Ein Netz, das größer ist als jedes, das ein Betreiber besitzt, ebenso.
 *  - Eine auffällig kurze Liste ist ein Fehler der Quelle und ersetzt die alte nicht.
 */

import { BlockList, isIP, isIPv4 } from 'node:net';

/** Größer wird keine Datei: die von Apple hat rund 290 000 Zeilen. */
const MAX_ENTRIES = 500_000;

/** Netze, die nie von außen kommen dürfen oder nie eine einzelne Gegenstelle sind. */
const PRIVATE_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3],
] as const;
const SPECIAL_V4 = new BlockList();
for (const [net, prefix] of PRIVATE_V4) SPECIAL_V4.addSubnet(net, prefix, 'ipv4');
// Eigene Liste: Node prüft eine IPv4-Adresse auch als `::ffff:…`, und die läge in `::/8`.
const SPECIAL_V6 = new BlockList();
for (const [net, prefix] of [['::', 8], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) {
  SPECIAL_V6.addSubnet(net, prefix, 'ipv6');
}

/** Eine Adresse oder ein Netz in der Form, die HAProxy liest, sonst `null`. */
export function blockEntry(raw: string): string | null {
  const [address, prefix, ...rest] = raw.trim().split('/');
  const family = isIP(address);
  // `isIP` nimmt auch `fe80::1%eth0`. HAProxy nicht: es lüde die ganze Konfiguration nicht mehr.
  if (family === 0 || address.includes('%') || rest.length > 0) return null;
  if (isIPv4(address) ? SPECIAL_V4.check(address) : SPECIAL_V6.check(address, 'ipv6')) return null;
  if (prefix === undefined) return address;
  if (!/^\d{1,3}$/.test(prefix)) return null;
  const bits = Number(prefix);
  // Kleiner als /8 oder /19 hieße: ein ganzer Kontinent.
  if (family === 4 ? bits < 8 || bits > 32 : bits < 19 || bits > 128) return null;
  // Auch umgekehrt: `192.0.0.0/8` ist selbst kein privates Netz, enthält aber eines. Ab /16 trifft das nicht mehr zu.
  if (family === 4 && bits < 16) {
    const net = new BlockList();
    net.addSubnet(address, bits, 'ipv4');
    if (PRIVATE_V4.some(([start]) => net.check(start))) return null;
  }
  return `${address}/${bits}`;
}

const PREFIX_LINE = /"ipv[46]Prefix":\s*"([^"]+)"/;

/** Eine Zeile je Eintrag: als Text, als CSV (Apple), als JSON mit `cidr` (Spamhaus) oder mit `ipv4Prefix` (Google, Bing). */
export function parseBlocklist(body: string): string[] {
  const found = new Set<string>();
  for (const line of body.split('\n')) {
    let value = line.trim();
    const prefix = PREFIX_LINE.exec(value);
    if (prefix) {
      value = prefix[1];
    } else if (value.startsWith('{')) {
      try {
        value = String((JSON.parse(value) as { cidr?: unknown }).cidr ?? '');
      } catch {
        continue;
      }
    } else {
      value = value.replace(/[#;,].*$/, '').trim();
    }
    const entry = value ? blockEntry(value) : null;
    if (entry) found.add(entry);
    if (found.size >= MAX_ENTRIES) break;
  }
  return [...found];
}

/** Der Kopf nennt Stand und Zahl: so weiß die Oberfläche beides, ohne sie anderswo zu führen. */
export function blocklistContent(homepage: string, entries: readonly string[], at: Date): string {
  return `# Von Strix geschrieben. Quelle: ${homepage}\n# Stand: ${at.toISOString()}, Einträge: ${entries.length}\n${entries.join('\n')}\n`;
}

export function readBlocklistHead(text: string): { at: string; entries: number } | null {
  const match = /^# Stand: (\S+), Einträge: (\d+)$/m.exec(text.slice(0, 600));
  return match ? { at: match[1], entries: Number(match[2]) } : null;
}
