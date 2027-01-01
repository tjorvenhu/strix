/**
 * Die Regeln der globalen Suche (Strg K), ohne Datenbank und ohne React.
 *
 * Mehrere Stellen brauchen dieselbe Antwort: die Route, die Ziele, Zonen und Konten
 * durchsucht, die Palette im Browser, die Seiten und Einstellungen selbst filtert, und
 * die Filter der Listen. Deshalb ohne einen einzigen Import.
 *
 * Mehrere Wörter müssen alle vorkommen, in beliebiger Reihenfolge und über die
 * Felder hinweg: „shop 10.0" findet das Ziel, dessen Name das eine und dessen
 * Adresse das andere trägt. Umlaute zählen in jeder Schreibweise: „lander“, „laender“ und
 * „Länder“ sind dasselbe Wort.
 */

export interface SearchItem {
  title: string;
  subtitle?: string;
  href: string;
  kind?: 'target' | 'stream' | 'group' | 'zone' | 'account';
  /** Ein Konto: statt der Seite öffnet sich sein Fenster. */
  account?: string;
}

export interface SearchGroup {
  label: string;
  items: SearchItem[];
}

/** Darunter wird nicht gesucht: ein einzelner Buchstabe trifft fast alles. */
export const SEARCH_MIN_LENGTH = 2;

/** Treffer je Bereich. Die Palette ist ein Sprungbrett, keine Liste. */
export const SEARCH_MAX_PER_GROUP = 6;

/** Klein geschrieben, ohne Akzente, `ä` und `ae` gleich. Auf beiden Seiten eines Vergleichs angewandt. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([aou])e/g, '$1');
}

/** Die Suchwörter einer Eingabe, wie `foldText` sie schreibt. */
export function searchWords(query: string): string[] {
  return foldText(query).split(/\s+/).filter(Boolean);
}

/** Kommt jedes Wort in mindestens einem der Felder vor? Ohne Wörter: nein. */
export function matchesSearch(
  fields: (string | number | null | undefined)[],
  words: string[]
): boolean {
  if (words.length === 0) return false;
  const hay = foldText(fields.filter((field) => field !== null && field !== undefined && field !== '').join(' '));
  return words.every((word) => hay.includes(word));
}

/**
 * Die Treffer eines Bereichs, begrenzt auf `SEARCH_MAX_PER_GROUP`.
 *
 * Ein Treffer im Titel steht vor einem, der nur über ein Nebenfeld passt: wer
 * „shop" tippt, meint eher das Ziel, das so heißt, als eines, dessen Adresse
 * zufällig das Wort enthält.
 */
export function searchRows<T>(
  rows: T[],
  words: string[],
  fieldsOf: (row: T) => (string | number | null | undefined)[],
  toItem: (row: T) => SearchItem
): SearchItem[] {
  const inTitle: SearchItem[] = [];
  const elsewhere: SearchItem[] = [];
  for (const row of rows) {
    if (!matchesSearch(fieldsOf(row), words)) continue;
    const item = toItem(row);
    (matchesSearch([item.title], words) ? inTitle : elsewhere).push(item);
  }
  return [...inTitle, ...elsewhere].slice(0, SEARCH_MAX_PER_GROUP);
}

/* ── Seiten und Einstellungen: nach Güte, mit Tippfehlern ── */

/** Sagen, dass jemand etwas tun will, aber nicht was. Allein getippt zählen sie. */
const FILLERS = new Set(
  ['ändern', 'einstellen', 'einstellung', 'einstellungen', 'setzen', 'anpassen', 'umstellen', 'wechseln', 'wo', 'wie', 'ich', 'die', 'der', 'das', 'den', 'mein', 'meine', 'change', 'set', 'setting', 'settings', 'how', 'my', 'the', 'to'].map(foldText)
);

/** Ob `word` mit höchstens `max` Tippfehlern am Anfang von `target` steht. Ein Zahlendreher zählt als einer. */
function nearlyStarts(word: string, target: string, max: number): boolean {
  if (target.length < word.length - max || target[0] !== word[0]) return false;
  let older: number[] = [];
  let row = Array.from({ length: target.length + 1 }, (_, i) => i);
  for (let i = 1; i <= word.length; i++) {
    const next = [i];
    for (let j = 1; j <= target.length; j++) {
      let cost = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (word[i - 1] === target[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && word[i - 1] === target[j - 2] && word[i - 2] === target[j - 1]) cost = Math.min(cost, older[j - 2] + 1);
      next.push(cost);
    }
    older = row;
    row = next;
  }
  return row.some((distance) => distance <= max);
}

/** Passt nur mit einem Tippfehler. */
const NEARLY = 0.5;

function wordScore(word: string, title: string, rest: string): number {
  if (title === word) return 6;
  if (title.startsWith(word)) return 5;
  if (title.includes(` ${word}`)) return 4;
  if (title.includes(word)) return 3;
  if (` ${rest}`.includes(` ${word}`)) return 2;
  if (word.length >= 3 && rest.includes(word)) return 1;
  const max = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
  return max > 0 && `${title} ${rest}`.split(/[^\p{L}\p{N}]+/u).some((target) => nearlyStarts(word, target, max)) ? NEARLY : 0;
}

/** Die besten Treffer zuerst, bei gleicher Güte in der gegebenen Reihenfolge. Jedes Wort muss passen, bis auf Füllwörter. */
export function rankSearch<T>(rows: readonly T[], query: string, fieldsOf: (row: T) => { title: string; rest: string }): { row: T; score: number; guessed: boolean }[] {
  const typed = searchWords(query);
  const meant = typed.filter((word) => !FILLERS.has(word));
  const words = meant.length > 0 ? meant : typed;
  if (words.length === 0) return [];
  const found = rows
    .map((row, index) => {
      const { title, rest } = fieldsOf(row);
      const scores = words.map((word) => wordScore(word, foldText(title), foldText(rest)));
      return { row, index, guessed: scores.includes(NEARLY), score: scores.includes(0) ? 0 : scores.reduce((sum, score) => sum + score, 0) };
    })
    .filter((entry) => entry.score > 0);
  // Ein Tippfehler wird nur vermutet, wo sonst nichts passt: „ACME“ meint nicht „access“.
  const sure = found.filter((entry) => !entry.guessed);
  return (sure.length > 0 ? sure : found)
    .sort((a, b) => b.score - a.score || a.index - b.index);
}
