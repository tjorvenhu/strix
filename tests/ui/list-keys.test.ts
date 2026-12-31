import { describe, expect, it } from 'vitest';
import { moveInList, typeInList } from '@/ui/tool/listKeys';

const entries = [{ label: 'Alle' }, { label: 'Hetzner', disabled: true }, { label: 'Cloudflare' }, { label: 'Caddy' }, { label: 'deSEC' }];

describe('moveInList', () => {
  it('überspringt Gesperrtes und bleibt am Rand stehen', () => {
    expect(moveInList(entries, 0, 'ArrowDown')).toBe(2);
    expect(moveInList(entries, 2, 'ArrowUp')).toBe(0);
    expect(moveInList(entries, 4, 'ArrowDown')).toBe(4);
    expect(moveInList(entries, 0, 'ArrowUp')).toBe(0);
  });

  it('beginnt ohne Auswahl am Rand, von dem man kommt', () => {
    expect(moveInList(entries, -1, 'ArrowDown')).toBe(0);
    expect(moveInList(entries, -1, 'ArrowUp')).toBe(4);
  });

  it('kennt Anfang, Ende und Seiten', () => {
    expect(moveInList(entries, 2, 'Home')).toBe(0);
    expect(moveInList(entries, 2, 'End')).toBe(4);
    expect(moveInList(entries, 0, 'PageDown')).toBe(4);
    expect(moveInList(entries, 4, 'PageUp')).toBe(0);
  });

  it('lässt andere Tasten und eine leere Liste in Ruhe', () => {
    expect(moveInList(entries, 0, 'a')).toBeNull();
    expect(moveInList([], -1, 'ArrowDown')).toBeNull();
    expect(moveInList([{ label: 'x', disabled: true }], -1, 'End')).toBeNull();
  });
});

describe('typeInList', () => {
  it('springt zum Anfang des Worts und überspringt Gesperrtes', () => {
    expect(typeInList(entries, 0, 'd')).toBe(4);
    expect(typeInList(entries, 0, 'h')).toBeNull();
  });

  it('geht mit demselben Buchstaben der Reihe nach', () => {
    expect(typeInList(entries, 0, 'c')).toBe(2);
    expect(typeInList(entries, 2, 'cc')).toBe(3);
    expect(typeInList(entries, 3, 'ccc')).toBe(2);
  });

  it('bleibt beim Weitertippen auf dem passenden', () => {
    expect(typeInList(entries, 2, 'cl')).toBe(2);
    expect(typeInList(entries, 2, 'ca')).toBe(3);
  });
});
