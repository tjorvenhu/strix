import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Was es als Baustein gibt, baut keine Seite nach (`docs/oberflaeche.md`, „Ein Baustein je Sache").
 * Jede Zeile hier war einmal an drei bis zehn Stellen einzeln gebaut und lief auseinander:
 * andere Symbolgröße, andere Schreibweise der Dauer, kein Knopf zum Leeren.
 */
const PARTS: { pattern: RegExp; part: string }[] = [
  { pattern: /className=["{`]+kpi-(value|label|body)/, part: 'ui/tool/Kpi.tsx' },
  { pattern: /className=["{`]+segmented/, part: 'ui/tool/Segmented.tsx' },
  { pattern: /["'`]page-search/, part: 'ui/tool/SearchField.tsx' },
  { pattern: /className=["{`]+pager/, part: 'ui/tool/Pager.tsx' },
  { pattern: /navigator\.clipboard\.writeText/, part: 'ui/tool/useCopy.ts' },
  { pattern: /RUN_STATUS_CLASS/, part: 'components/runs/RunBadge.tsx' },
  { pattern: /["'`]modal-overlay/, part: 'ui/tool/Overlay.tsx' },
];

/** `ui/static` bleibt draußen: dort entstehen Dokumente ohne React, die keinen Baustein benutzen können. */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx?$/.test(path) && !dir.endsWith('static')) out.push(path.replace(/\\/g, '/'));
  }
  return out;
}

const FILES = ['app', 'components', 'ui'].flatMap((dir) => walk(dir)).map((file) => ({ file, text: readFileSync(file, 'utf8') }));

describe('Gemeinsame Bausteine', () => {
  it.each(PARTS)('$part wird benutzt und nicht nachgebaut', ({ pattern, part }) => {
    const found = FILES.filter(({ text }) => pattern.test(text)).map(({ file }) => file);
    expect(found, 'der Ausdruck trifft den Baustein selbst nicht mehr').toContain(part);
    // `format.ts` legt die Farben fest, `RunBadge` zeigt sie.
    expect(found.filter((file) => file !== part && file !== 'components/system/format.ts')).toEqual([]);
  });

  it('setzt die Strichstärke der Symbole nur im Stylesheet', () => {
    const found = FILES.filter(({ text }) => /size=\{[^}]+\} strokeWidth=\{(1\.5|2)\}/.test(text)).map(({ file }) => file);
    expect(found).toEqual([]);
  });
});
