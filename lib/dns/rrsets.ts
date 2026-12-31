/**
 * Was jeder Anbieter braucht, der Sätze von Werten führt (RRSet) statt einzelner
 * Einträge: die Kennung eines Werts, seine Schreibweise und die Namen. Rein und
 * ohne Netz.
 *
 * ── Die Kennung ist Name, Art und Wert ──
 *
 * Eine eigene gibt es dort nicht. Sie wird lesbar verpackt und nicht gehasht: zum
 * Entfernen braucht es den Wert WÖRTLICH, wie der Anbieter ihn führt, und der ist
 * aus der Anzeige nicht sicher zurückzurechnen (`"a" "b"` und `"ab"` sind
 * derselbe TXT-Text). Ändert jemand den Wert beim Anbieter, ist es ein anderer
 * Eintrag mit anderer Kennung, und der alte ist „nicht mehr da". Das stimmt.
 *
 * ── Werte stehen in der Schreibweise einer Zonendatei ──
 *
 * Ziele von CNAME, MX und NS enden auf
 * einen Punkt (`mail.example.org.`), die Priorität steht vor dem Ziel
 * (`10 mail.example.org.`), ein TXT-Wert steht in Anführungszeichen und wird ab
 * 255 Zeichen geteilt. Strix rechnet in der Form, die Cloudflare auch hat: Ziel
 * ohne Punkt, Priorität als eigenes Feld, Text ohne Anführungszeichen.
 */

import type { DnsRecord } from './records';
import { normalizeDomain, recordName } from './zones';

/** Ein Wert in seinem Satz, wörtlich wie der Anbieter ihn führt. */
export interface RecordKey {
  name: string;
  type: string;
  value: string;
}

/** Arten, von denen ein Name nur einen Wert trägt. */
export const SINGLE_VALUE_TYPES: readonly string[] = ['CNAME'];

/** Arten, deren Wert auf einen Hostnamen zeigt, die Priorität als eigenes Feld. */
export const HOST_TYPES: readonly string[] = ['CNAME', 'MX', 'NS'];

/** Arten, deren Wert ein Hostname ist. */
const NAME_TYPES: readonly string[] = ['CNAME', 'NS'];

export function encodeRecordId(key: RecordKey): string {
  return Buffer.from(JSON.stringify([key.name, key.type, key.value]), 'utf8').toString('base64url');
}

export function decodeRecordId(id: string): RecordKey | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(id, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      parsed.every((part) => typeof part === 'string')
    ) {
      const [name, type, value] = parsed as [string, string, string];
      return { name, type, value };
    }
  } catch {
    // Keine Kennung von hier, etwa die eines Cloudflare-Eintrags.
  }
  return null;
}

const TXT_CHUNK = 255;

function isQuotedTxt(text: string): boolean {
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"');
}

/**
 * Ein Text als TXT-Wert: in Anführungszeichen, ab 255 Zeichen in Stücke geteilt.
 *
 * Wer den Wert schon in dieser Form eingibt (aus einer Zonendatei kopiert),
 * bekommt ihn unverändert: ein zweites Paar Anführungszeichen darum wäre ein
 * anderer Text.
 */
export function formatTxt(text: string): string {
  if (isQuotedTxt(text)) return text;
  const chunks: string[] = [];
  for (let at = 0; at < text.length; at += TXT_CHUNK) chunks.push(text.slice(at, at + TXT_CHUNK));
  if (chunks.length === 0) chunks.push('');
  return chunks.map((chunk) => `"${chunk.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(' ');
}

/** Der Text eines TXT-Werts: die Stücke aneinander, ohne Anführungszeichen. */
export function parseTxt(value: string): string {
  if (!value.includes('"')) return value;
  let text = '';
  let quoted = false;
  for (let at = 0; at < value.length; at += 1) {
    const char = value[at];
    if (char === '\\' && at + 1 < value.length) {
      const decimal = /^\d{3}/.exec(value.slice(at + 1));
      if (decimal) {
        text += String.fromCharCode(Number(decimal[0]));
        at += 3;
      } else {
        text += value[at + 1];
        at += 1;
      }
    } else if (char === '"') {
      quoted = !quoted;
    } else if (quoted || !/\s/.test(char)) {
      text += char;
    }
  }
  return text;
}

/**
 * Ein Ziel als voller Name ohne Punkt.
 *
 * Ohne Punkt am Ende ist ein Ziel in einer Zonendatei relativ zur Zone, `@` ist
 * die Zone selbst. Strix schreibt Ziele immer mit Punkt, diese Fälle kommen also
 * nur von Einträgen, die jemand anderes gesetzt hat.
 */
function absoluteTarget(target: string, zoneName: string): string {
  if (target === '@') return zoneName;
  if (target === '.') return target;
  if (target.endsWith('.')) return target.slice(0, -1);
  return `${target}.${zoneName}`;
}

function writtenTarget(target: string): string {
  return `${target.trim().replace(/\.+$/, '')}.`;
}

/** Aus dem Wert, wie der Anbieter ihn führt, die Form, mit der Strix rechnet. */
export function readValue(
  type: string,
  value: string,
  zoneName: string
): { content: string; priority: number | null } {
  if (NAME_TYPES.includes(type)) {
    return { content: absoluteTarget(value.trim(), zoneName), priority: null };
  }
  if (type === 'MX') {
    const parts = /^(\d+)\s+(\S+)$/.exec(value.trim());
    // Was nicht „Priorität Ziel" ist, wird gezeigt, wie es dasteht. Eine
    // erfundene Priorität wäre eine Aussage über den Eintrag.
    if (!parts) return { content: value, priority: null };
    return { content: absoluteTarget(parts[2], zoneName), priority: Number(parts[1]) };
  }
  if (type === 'TXT') return { content: parseTxt(value), priority: null };
  return { content: value, priority: null };
}

/** Die Gegenrichtung: der Wert, wie der Anbieter ihn führt. */
export function writeValue(type: string, content: string, priority: number | null): string {
  if (NAME_TYPES.includes(type)) return writtenTarget(content);
  if (type === 'MX') return `${priority ?? 0} ${writtenTarget(content)}`;
  if (type === 'TXT') return formatTxt(content);
  return content.trim();
}

/** Der Name eines Satzes aus dem vollen Namen: `@` oder der Teil vor der Zone. */
export function rrsetName(fqdn: string, zoneName: string): string {
  return recordName(fqdn, zoneName);
}

/**
 * Der volle Name eines Satzes. Hetzner führt den Namen IMMER relativ zur Zone:
 * `@` ist die Zone, alles andere bekommt sie angehängt, auch ein Name, der
 * selbst wie ein voller aussieht. `app.example.org` in der Zone `example.org`
 * ist `app.example.org.example.org` (so entsteht er, wenn jemand bei Hetzner
 * den vollen Namen ins Feld tippt).
 *
 * Ein Name, der auf die Zone endet, gilt deshalb nicht als schon vollständig: der
 * vertippte Eintrag stünde sonst als `app.example.org` in der Liste, und Strix
 * hielte ihn für den Eintrag des Ziels. Mit dem Ziel ginge der falsche weg. Die Gegenrichtung (`rrsetName`) nimmt genau eine Zone weg und
 * passt damit dazu.
 */
export function rrsetFqdn(name: string, zoneName: string): string {
  const value = normalizeDomain(name);
  const zone = normalizeDomain(zoneName);
  return value === '' || value === '@' ? zone : `${value}.${zone}`;
}

/** Ein Eintrag bei einem Anbieter, der einzelne Einträge mit Kennung und Priorität führt. `name` ist der volle Name. */
export function plainRecord(
  raw: { id: string | number; type: string; content: string; ttl: number; prio?: number },
  name: string
): DnsRecord {
  return {
    id: String(raw.id),
    type: raw.type,
    name,
    content: raw.type === 'TXT' ? parseTxt(raw.content) : HOST_TYPES.includes(raw.type) ? normalizeDomain(raw.content) : raw.content,
    ttl: raw.ttl ?? null,
    proxied: false,
    priority: raw.type === 'MX' ? (raw.prio ?? null) : null,
    comment: null,
    locked: raw.type === 'SOA',
  };
}
