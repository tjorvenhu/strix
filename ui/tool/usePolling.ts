'use client';

import { useEffect, useRef } from 'react';
import { pollGate } from './pollGate';

/**
 * Re-run a data loader on an interval so a page reflects server-side changes
 * without a manual reload.
 *
 * Three rules that keep this from becoming a load problem:
 *  - It pauses while the tab is hidden. The database is the bottleneck, and
 *    nobody is looking at a background tab, so there is no reason to keep
 *    hitting it.
 *  - The loader must only refresh DATA, never `loading`/modal/form state. This
 *    hook fires blindly; a loader that resets a spinner or clears a form on every
 *    tick would flicker the page. Pass a loader that just re-fetches and setState.
 *  - It skips a tick while the previous one is still running (`pollGate`). For
 *    that the loader has to RETURN its promise: `() => load(true)`, not
 *    `() => void load(true)`.
 *
 * The loader is held in a ref so a caller can pass an inline async function
 * without the interval resetting on every render.
 */
export function usePolling(load: () => unknown, intervalMs: number): void {
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    if (intervalMs <= 0) return;

    const run = pollGate();
    const tick = () => {
      if (!document.hidden) run(() => loadRef.current());
    };

    const id = setInterval(tick, intervalMs);
    // Catch up immediately when the tab becomes visible again, rather than
    // waiting out a full interval on a stale view.
    document.addEventListener('visibilitychange', tick);

    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);
}
