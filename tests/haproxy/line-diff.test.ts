import { describe, it, expect } from 'vitest';
import { diffLines, splitLines, type LineDiff } from '@/lib/haproxy/line-diff';

const marks = { same: ' ', added: '+', removed: '-' } as const;
const show = (diff: LineDiff) => diff.hunks.map((hunk) => hunk.map((line) => `${marks[line.kind]}${line.text}`));

/** Mit voller Umgebung lassen sich beide Texte aus dem Unterschied zurückrechnen. */
function rebuilt(before: string, after: string): [string[], string[]] {
  const lines = diffLines(before, after, 1_000_000).hunks.flat();
  return [
    lines.filter((line) => line.kind !== 'added').map((line) => line.text),
    lines.filter((line) => line.kind !== 'removed').map((line) => line.text),
  ];
}

describe('diffLines', () => {
  it('findet bei gleichem Text nichts, auch nicht am Zeilenende', () => {
    expect(diffLines('a\nb\n', 'a\nb\n')).toEqual({ added: 0, removed: 0, hunks: [] });
    expect(diffLines('a\r\nb\r\n', 'a\nb').hunks).toEqual([]);
    expect(diffLines('', '').hunks).toEqual([]);
  });

  it('zeigt eine geänderte Zeile als entfernt und hinzugefügt, mit Umgebung', () => {
    const diff = diffLines('1\n2\n3\n4\n5\n6\n7\n8\n9\n', '1\n2\n3\n4\nX\n6\n7\n8\n9\n');
    expect(show(diff)).toEqual([[' 2', ' 3', ' 4', '-5', '+X', ' 6', ' 7', ' 8']]);
    expect(diff).toMatchObject({ added: 1, removed: 1 });
  });

  it('nummeriert die Zeilen in beiden Texten', () => {
    const [hunk] = diffLines('a\nb\nc', 'a\nneu\nb\nc', 1).hunks;
    expect(hunk).toEqual([
      { kind: 'same', before: 1, after: 1, text: 'a' },
      { kind: 'added', before: null, after: 2, text: 'neu' },
      { kind: 'same', before: 2, after: 3, text: 'b' },
    ]);
  });

  it('trennt weit entfernte Stellen und verbindet nahe, ohne eine Zeile doppelt zu zeigen', () => {
    const base = Array.from({ length: 30 }, (_, i) => `z${i}`);
    const change = (...at: number[]) => base.map((line, i) => (at.includes(i) ? `${line}!` : line)).join('\n');
    expect(diffLines(base.join('\n'), change(3, 25)).hunks).toHaveLength(2);
    const [near, ...rest] = diffLines(base.join('\n'), change(3, 9)).hunks;
    expect(rest).toEqual([]);
    expect(near.map((line) => line.before).filter((n) => n !== null)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('kommt mit leerem Anfang und leerem Ende zurecht', () => {
    expect(show(diffLines('', 'a\nb'))).toEqual([['+a', '+b']]);
    expect(show(diffLines('a\nb', ''))).toEqual([['-a', '-b']]);
  });

  it('gibt beide Texte vollständig wieder, bei zufälligen Änderungen', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 200; round++) {
      const text = () => Array.from({ length: random(25) }, () => 'abcde'[random(5)]).join('\n');
      const [a, b] = [text(), text()];
      expect(rebuilt(a, b)).toEqual([splitLines(a), splitLines(b)]);
    }
  });

  it('bleibt bei völlig verschiedenen großen Texten richtig und schnell', () => {
    const a = Array.from({ length: 6000 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 6000 }, (_, i) => `b${i}`).join('\n');
    const diff = diffLines(a, b);
    expect(diff).toMatchObject({ added: 6000, removed: 6000 });
  });
});
