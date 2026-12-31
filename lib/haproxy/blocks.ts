/**
 * Was jeder braucht, der `haproxy.cfg` zeilenweise liest oder schreibt. Rein und ohne Import:
 * `config.ts`, `shield.ts` und `lock-exceptions.ts` bauen aufeinander auf und nehmen es von hier.
 */

export function clean(line: string): string {
  return line.replace(/\r$/, '').trim();
}

/**
 * Text wörtlich in eine Zeile setzen. In Anführungszeichen ersetzt HAProxy `$NAME` durch eine
 * Umgebungsvariable, deshalb bekommen `"`, `$` und der Backslash einen Backslash davor.
 */
export function quoted(text: string): string {
  return `"${text.replace(/[\\"$]/g, '\\$&')}"`;
}

/** Das Gegenstück, ohne die Anführungszeichen. `null`: so hätte `quoted` es nicht geschrieben. */
export function unquoted(inner: string): string | null {
  return /^(?:[^\\"$]|\\[\\"$])*$/.test(inner) ? inner.replace(/\\(.)/g, '$1') : null;
}

/** Eine Liste aus einem Request-Rumpf. Ein einzelner Text ist ein Eintrag: stillschweigend leer hieße bei einer Sperre „offen“. */
export function asList(value: unknown): string[] {
  const entries = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return entries.map((entry) => String(entry).trim()).filter(Boolean);
}

/** Die Überschrift der globalen Einstellungen. Sie steht genau in dem Frontend, in dem die Ziele stehen. */
export const HTTPS_MARKER = '# Globale HTTPS-Settings';

/** Wo ein Konfigurationsabschnitt endet: jedes dieser Wörter beginnt einen neuen. */
export const SECTION_KEYWORDS =
  /^(global|defaults|frontend|backend|listen|resolvers|peers|userlist|mailers|cache|ring|http-errors|program)\b/;

/** Ein Block unter einem Marker: bis zur nächsten Leerzeile, dem nächsten Kommentar oder Abschnitt. */
export function blockRange(lines: readonly string[], marker: string): { start: number; end: number } | null {
  const start = lines.findIndex((line) => clean(line) === marker);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length) {
    const line = clean(lines[end]);
    if (line === '' || line.startsWith('#') || SECTION_KEYWORDS.test(line)) break;
    end++;
  }
  return { start, end };
}

/** HAProxy liest höchstens 64 Wörter je Zeile. Lange Listen gehen auf mehrere, die es verodert. */
export const VALUES_PER_LINE = 40;

export function chunks<T>(list: readonly T[], size = VALUES_PER_LINE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
