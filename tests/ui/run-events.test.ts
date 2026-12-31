import { describe, expect, it, vi } from 'vitest';
import { emitRunFinished, emitRunUpdate, subscribeRunFinished, subscribeRunUpdates } from '@/components/runs/runs';
import type { RunView } from '@/components/runs/sources';

/** Die Karte fragt den Lauf ab, die Seiten hören nur zu. */

describe('Läufe an die Seiten melden', () => {
  it('sagt, wie ein Lauf ausging, und dass niemand es weiß', () => {
    const listener = vi.fn();
    const stop = subscribeRunFinished(listener);
    const ref = { kind: 'haproxy' as const, id: 'a' };
    emitRunFinished(ref, 'error');
    emitRunFinished(ref, null);
    stop();
    emitRunFinished(ref, 'success');
    expect(listener.mock.calls).toEqual([[ref, 'error'], [ref, null]]);
  });

  it('reicht Zwischenstände weiter, bis jemand aufhört zuzuhören', () => {
    const listener = vi.fn();
    const stop = subscribeRunUpdates(listener);
    const view = { status: 'running', phase: 'certificate' } as RunView;
    emitRunUpdate({ kind: 'haproxy', id: 'a' }, view);
    stop();
    emitRunUpdate({ kind: 'haproxy', id: 'a' }, view);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
