/**
 * Übersetzungen entfernen, die im Quelltext niemand mehr benutzt.
 *
 *   pnpm i18n:prune
 *
 * `tests/i18n/dictionary.test.ts` nennt sie nur. Nach einem Umbau sind es oft hundert.
 */

import ts from 'typescript';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectKeys } from './scan';

const DIR = 'lib/i18n/en';
const used = new Set(collectKeys(process.cwd()).keys.map((entry) => entry.key));
let removed = 0;

for (const name of readdirSync(DIR).filter((file) => file !== 'index.ts')) {
  const path = join(DIR, name);
  let text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const cuts: [number, number][] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name)) && !used.has(node.name.text)) {
      let end = node.end;
      if (text[end] === ',') end++;
      while (text[end] === '\r' || text[end] === '\n') {
        end++;
        if (text[end - 1] === '\n') break;
      }
      cuts.push([text.lastIndexOf('\n', node.getStart(source)) + 1, end]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const [from, to] of cuts.reverse()) text = text.slice(0, from) + text.slice(to);
  if (cuts.length > 0) writeFileSync(path, text);
  removed += cuts.length;
}
console.log(`${removed} Einträge entfernt.`);
