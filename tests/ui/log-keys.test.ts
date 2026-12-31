import { describe, expect, it } from 'vitest';
import { logKeys } from '@/app/(app)/reverse-proxy/logs/logKeys';

const line = (text: string, time: string | null = '2026-01-01T00:00:00Z') => ({ time, text });

describe('logKeys', () => {
  it('lässt den Zeilen ihren Schlüssel, wenn oben neue dazukommen', () => {
    const before = [line('GET /b'), line('GET /a'), line('GET /a')];
    const keys = logKeys(before);
    expect(new Set(keys).size).toBe(3);
    // Eine neue Zeile, die schon zweimal dasteht, ist die dritte und nicht die erste.
    expect(logKeys([line('GET /a'), line('GET /c'), ...before]).slice(2)).toEqual(keys);
  });

  it('trennt gleiche Texte zu verschiedenen Zeiten', () => {
    expect(new Set(logKeys([line('x', null), line('x'), line('x', '2026-01-01T00:00:01Z')])).size).toBe(3);
  });
});
