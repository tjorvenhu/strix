/** Warten, bis ein eben angelegter Eintrag auf allen Nameservern steht. Die Zertifizierungsstelle fragt irgendeinen davon. */

import { Resolver } from 'node:dns/promises';

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const EVERY_MS = 3_000;
/** So oft darf ein Nameserver schweigen, danach zählt er nicht mehr. */
const MISSES = 3;

/** `all`: jeder zeigt es. `blind`: keiner war zu fragen. `late`: die Zeit ist um. `waited`: beim ersten Mal fehlte es noch. */
export interface Seen {
  state: 'all' | 'blind' | 'late';
  waited: boolean;
}

/** `check` sagt, ob dieser Nameserver alles zeigt. „Gibt es nicht“ darf auch als Fehler kommen. */
export async function seenOnAll(servers: readonly string[], check: (resolver: Resolver) => Promise<boolean>, limitMs: number): Promise<Seen> {
  const start = Date.now();
  const waiting = new Set(servers);
  const silent = new Map<string, number>();
  let waited = false;
  for (;;) {
    for (const server of [...waiting]) {
      const resolver = new Resolver({ timeout: 3_000, tries: 1 });
      resolver.setServers([server]);
      const seen = await check(resolver).catch((err: { code?: string }) => (err.code === 'ENODATA' || err.code === 'ENOTFOUND' ? false : null));
      if (seen) waiting.delete(server);
      if (seen === false) waited = true;
      if (seen !== null) continue;
      const misses = (silent.get(server) ?? 0) + 1;
      silent.set(server, misses);
      if (misses >= MISSES) waiting.delete(server);
    }
    if (waiting.size === 0) {
      const answered = servers.length - [...silent.values()].filter((misses) => misses >= MISSES).length;
      return { state: answered > 0 ? 'all' : 'blind', waited };
    }
    if (Date.now() > start + limitMs) return { state: 'late', waited };
    await sleep(EVERY_MS);
  }
}
