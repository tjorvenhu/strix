import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRejections, recentRejections } from '@/lib/haproxy/rejections-cache';
import type { RejectionsView } from '@/lib/haproxy/rejections-read';

/** Das Lesen kostet Sekunden. Gemerkt wird es, bis ein Vorgang am Proxy andere Regeln einsetzt. */

const view = (scanned: number) => ({ scanned }) as RejectionsView;

describe('recentRejections', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    forgetRejections();
  });
  afterEach(() => vi.useRealTimers());

  it('liest im Takt der Oberfläche nur jedes zweite Mal', async () => {
    const read = vi.fn(async () => view(1));
    for (let tick = 0; tick < 4; tick++) {
      await recentRejections(read);
      vi.advanceTimersByTime(30_000);
    }
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('gibt nach einem Vorgang nichts zurück, was davor zu lesen begann', async () => {
    let finish!: (value: RejectionsView) => void;
    const old = recentRejections(() => new Promise((resolve) => (finish = resolve)));
    forgetRejections();
    const next = recentRejections(async () => view(2));
    finish(view(1));
    expect((await old).scanned).toBe(1);
    expect((await next).scanned).toBe(2);
    expect((await recentRejections(async () => view(3))).scanned).toBe(2);
  });

  it('merkt sich keinen Fehler', async () => {
    await expect(recentRejections(async () => Promise.reject(new Error('Log weg')))).rejects.toThrow('Log weg');
    expect((await recentRejections(async () => view(4))).scanned).toBe(4);
  });
});
