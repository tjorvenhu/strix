import { afterEach, describe, expect, it } from 'vitest';
import { withProxyLockLocal } from '@/lib/haproxy/provision';
import { workInProgress } from '@/lib/updates/busy';

/** Worauf ein Update von Strix wartet, bevor es den eigenen Container tauscht. */

const flags = globalThis as { __strix_setup_alive?: boolean; __strix_move_alive?: boolean; __strixRenewals?: number };
afterEach(() => {
  delete flags.__strix_setup_alive;
  delete flags.__strix_move_alive;
  delete flags.__strixRenewals;
});

describe('workInProgress', () => {
  it('nennt Umzug, Einrichtung und Erneuerung', () => {
    expect(workInProgress()).toBeNull();
    flags.__strixRenewals = 1;
    expect(workInProgress()).toContain('Zertifikate');
    flags.__strix_setup_alive = true;
    expect(workInProgress()).toContain('Einrichtung');
    flags.__strix_move_alive = true;
    expect(workInProgress()).toContain('neue Adresse');
  });

  it('sieht einen Vorgang am Proxy, solange er die Sperre hält', async () => {
    let finish!: () => void;
    const run = withProxyLockLocal('prüfung', () => new Promise<void>((resolve) => (finish = resolve)));
    expect(workInProgress()).toContain('Reverse-Proxy');
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish();
    await run;
    expect(workInProgress()).toBeNull();
  });
});
