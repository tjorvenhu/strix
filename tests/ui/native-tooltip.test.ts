import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Der Tooltip des Browsers sieht auf jedem System anders aus und kommt spät. Strix hat einen eigenen: `data-tooltip`. */

const files = ['app', 'components', 'ui', 'lib'].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx')).map((name) => `${dir}/${name.replaceAll('\\', '/')}`)
);

function nativeTitles(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText() === 'title') {
      const tag = node.parent.parent.tagName.getText();
      // Ein `iframe` braucht einen Namen für Vorlesegeräte, ein `<title>`-Element ist kein Attribut.
      if (/^[a-z]/.test(tag) && tag !== 'iframe') found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} <${tag}>`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('Tooltips', () => {
  it('kommen nie vom Browser', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(nativeTitles)).toEqual([]);
  });
});
