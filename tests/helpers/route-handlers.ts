/**
 * Die Handler einer Route aus ihrem Quelltext, für die Wächter unter `tests/security`. Beide
 * Schreibweisen: `export async function POST(` und `export const POST = onlyOnce(async (`
 * (`lib/answers.ts`). Wer nur eine kennt, prüft die andere nicht und merkt es nicht.
 */
const HANDLER = /export\s+(?:async\s+function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g;

export function handlers(source: string): { method: string; body: string }[] {
  const starts = [...source.matchAll(HANDLER)];
  return starts.map((match, index) => ({
    method: match[1],
    body: source.slice(match.index, starts[index + 1]?.index ?? source.length),
  }));
}
