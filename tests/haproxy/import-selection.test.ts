import { describe, expect, it } from 'vitest';
import { nextSelection } from '@/components/reverse-proxy/importSelection';

const preview = (states: Record<string, 'ready' | 'blocked' | 'conflict'>) => ({
  entries: Object.entries(states).map(([key, state]) => ({ key, state })),
});

describe('Auswahl beim Import', () => {
  it('wählt zuerst alles Übernehmbare', () => {
    expect([...nextSelection(preview({ a: 'ready', b: 'blocked' }), null, new Set(['alt']))]).toEqual(['a']);
  });

  it('lässt Abgewähltes abgewählt und nimmt neu Übernehmbares dazu', () => {
    const before = preview({ a: 'ready', b: 'ready', c: 'blocked' });
    const next = preview({ a: 'ready', b: 'ready', c: 'ready' });
    expect([...nextSelection(next, before, new Set(['a']))]).toEqual(['a', 'c']);
  });
});
