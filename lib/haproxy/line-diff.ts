/**
 * Zeilenweiser Unterschied zweier Texte, in Abschnitten mit etwas Umgebung.
 *
 * Nicht `base-config-diff.ts`: das vergleicht Direktiven ohne Reihenfolge und
 * Kommentare gegen die Grundkonfiguration. Hier geht es um zwei Stände
 * derselben Datei, Zeile für Zeile.
 *
 * Verfahren: gleicher Anfang und gleiches Ende fallen weg, dazwischen Myers
 * (kürzeste Folge aus Entfernen und Hinzufügen). Der Speicher dafür wächst mit
 * dem Quadrat der Unterschiede, deshalb die Grenze `MAX_EDITS`: darüber steht
 * der ganze Mittelteil als entfernt und hinzugefügt da. Auch das ist richtig,
 * nur nicht das Kürzeste.
 *
 * Rein. `tests/haproxy/line-diff.test.ts`.
 */

export type DiffKind = 'same' | 'removed' | 'added';

export interface DiffLine {
  kind: DiffKind;
  /** Zeilennummer im alten und im neuen Text, ab 1. `null`: dort gibt es sie nicht. */
  before: number | null;
  after: number | null;
  text: string;
}

export interface LineDiff {
  added: number;
  removed: number;
  /** Zusammenhängende Stellen, je mit bis zu `context` gleichen Zeilen davor und danach. */
  hunks: DiffLine[][];
}

const MAX_EDITS = 2000;
export const DIFF_CONTEXT = 3;

/** Die Zeilen eines Textes. Der Umbruch am Ende der Datei ist keine eigene Zeile. */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}

/** Je Paar gleicher Zeilen die beiden Stellen, aufsteigend. `null`: zu verschieden. */
function matches(a: string[], b: string[]): [number, number][] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    // Nur der Teil, den diese Runde lesen kann.
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, n, m);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], n: number, m: number): [number, number][] {
  const pairs: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const row = trace[d];
    const at = (k: number) => row[k + d + 1];
    const k = x - y;
    const fromK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const fromX = d === 0 ? 0 : at(fromK);
    const fromY = d === 0 ? 0 : fromX - fromK;
    while (x > fromX && y > fromY) {
      x--;
      y--;
      pairs.push([x, y]);
    }
    x = fromX;
    y = fromY;
  }
  return pairs.reverse();
}

function allLines(a: string[], b: string[]): DiffLine[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const pairs: [number, number][] = [
    ...Array.from({ length: head }, (_, i): [number, number] => [i, i]),
    ...(matches(midA, midB) ?? []).map(([x, y]): [number, number] => [x + head, y + head]),
    ...Array.from({ length: tail }, (_, i): [number, number] => [a.length - tail + i, b.length - tail + i]),
  ];

  const lines: DiffLine[] = [];
  let x = 0;
  let y = 0;
  const upTo = (endX: number, endY: number) => {
    for (; x < endX; x++) lines.push({ kind: 'removed', before: x + 1, after: null, text: a[x] });
    for (; y < endY; y++) lines.push({ kind: 'added', before: null, after: y + 1, text: b[y] });
  };
  for (const [px, py] of pairs) {
    upTo(px, py);
    lines.push({ kind: 'same', before: px + 1, after: py + 1, text: a[px] });
    x = px + 1;
    y = py + 1;
  }
  upTo(a.length, b.length);
  return lines;
}

export function diffLines(before: string, after: string, context = DIFF_CONTEXT): LineDiff {
  const lines = allLines(splitLines(before), splitLines(after));
  const hunks: DiffLine[][] = [];
  let current: DiffLine[] | null = null;
  let lastShown = -1;
  let added = 0;
  let removed = 0;

  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    if (line.kind === 'added') added++;
    else removed++;
    const from = Math.max(index - context, lastShown + 1);
    // Eine Lücke zur vorigen Stelle: neuer Abschnitt.
    if (!current || from > lastShown + 1) {
      current = [];
      hunks.push(current);
    }
    for (let i = from; i <= index; i++) current.push(lines[i]);
    lastShown = index;
    // Die Umgebung dahinter, bis zur nächsten geänderten Zeile.
    for (let i = index + 1; i <= index + context && i < lines.length && lines[i].kind === 'same'; i++) {
      current.push(lines[i]);
      lastShown = i;
    }
  });
  return { added, removed, hunks };
}
