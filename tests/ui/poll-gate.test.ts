import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollGate } from '@/ui/tool/pollGate';

/** Ein Takt überspringt, solange der vorige läuft, und hängt trotzdem nie für immer. */

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Abfragen, die erst enden, wenn der Test es sagt. */
function requests() {
  const ends: (() => void)[] = [];
  return { ends, load: () => new Promise<void>((resolve) => ends.push(resolve)) };
}

describe('pollGate', () => {
  it('wartet auf den vorigen Lauf und fragt danach wieder', async () => {
    const { ends, load } = requests();
    const run = pollGate(20_000);
    run(load);
    run(load);
    expect(ends).toHaveLength(1);
    ends[0]();
    await vi.advanceTimersByTimeAsync(0);
    run(load);
    expect(ends).toHaveLength(2);
  });

  it('geht auch nach einem Fehler weiter', async () => {
    const run = pollGate(20_000);
    const load = vi.fn(() => Promise.reject(new Error('weg')));
    run(load);
    await vi.advanceTimersByTimeAsync(0);
    run(load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('gibt einen Lauf auf, der nie endet', () => {
    const { ends, load } = requests();
    const run = pollGate(20_000);
    run(load);
    vi.advanceTimersByTime(19_999);
    run(load);
    expect(ends).toHaveLength(1);
    vi.advanceTimersByTime(1);
    run(load);
    expect(ends).toHaveLength(2);
  });

  it('lässt sich von einem aufgegebenen Lauf nicht freigeben, der doch noch endet', async () => {
    const { ends, load } = requests();
    const run = pollGate(20_000);
    run(load);
    vi.advanceTimersByTime(20_000);
    run(load);
    ends[0]();
    await vi.advanceTimersByTimeAsync(0);
    run(load);
    expect(ends).toHaveLength(2);
  });

  it('kommt mit einem Takt zurecht, der nichts lädt', async () => {
    const run = pollGate(20_000);
    const load = vi.fn(() => undefined);
    run(load);
    await vi.advanceTimersByTimeAsync(0);
    run(load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
