import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    return entry.isDirectory() ? sources(file) : file.endsWith('.tsx') ? [file] : [];
  });
}

describe('Fenster', () => {
  it('stehen in `Overlay` und nicht im Baum der Seite, sonst springen sie beim Öffnen', () => {
    const own = ['app', 'components', 'ui']
      .flatMap(sources)
      .filter((file) => file !== 'ui/tool/Overlay.tsx' && /className=["'{`][^"'\n]*\bmodal-overlay\b/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
    expect(own).toEqual([]);
  });
});
