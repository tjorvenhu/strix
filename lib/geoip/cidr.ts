/** Netze zusammenfassen: zwei Hälften werden eins, und was in einem größeren steckt, fällt weg. Rein. */

import { parseAddress } from './format';

const BITS = { 4: 32, 6: 128 } as const;

function format(family: 4 | 6, start: bigint, prefix: number): string {
  if (family === 4) {
    const address = [24n, 16n, 8n, 0n].map((shift) => (start >> shift) & 0xffn).join('.');
    return prefix === 32 ? address : `${address}/${prefix}`;
  }
  const groups = Array.from({ length: 8 }, (_, i) => ((start >> BigInt(112 - i * 16)) & 0xffffn).toString(16));
  // Die Nullen am Ende kurz, wie in jeder Liste. Dazwischen bleibt alles stehen.
  let end = 8;
  while (end > 0 && groups[end - 1] === '0') end--;
  const address = end >= 7 ? groups.join(':') : `${groups.slice(0, end).join(':')}::`;
  return prefix === 128 ? address : `${address}/${prefix}`;
}

export function mergeNetworks(entries: readonly string[]): string[] {
  const out: string[] = [];
  for (const family of [4, 6] as const) {
    const bits = BITS[family];
    /** Je Länge des Netzes die Anfänge, ohne die Bits dahinter. */
    const levels: Set<bigint>[] = Array.from({ length: bits + 1 }, () => new Set<bigint>());
    for (const entry of entries) {
      const [address, length] = entry.split('/');
      const parsed = parseAddress(address);
      if (parsed?.family !== family) continue;
      const prefix = length === undefined ? bits : Number(length);
      levels[prefix].add(parsed.key >> BigInt(bits - prefix));
    }
    for (let prefix = bits; prefix > 0; prefix--) {
      for (const start of levels[prefix]) {
        if ((start & 1n) === 1n || !levels[prefix].has(start | 1n)) continue;
        levels[prefix].delete(start);
        levels[prefix].delete(start | 1n);
        levels[prefix - 1].add(start >> 1n);
      }
    }
    const used = levels.flatMap((starts, prefix) => (starts.size > 0 ? [prefix] : []));
    for (const prefix of used) {
      for (const start of levels[prefix]) {
        if (used.some((shorter) => shorter < prefix && levels[shorter].has(start >> BigInt(prefix - shorter)))) continue;
        out.push(format(family, start << BigInt(bits - prefix), prefix));
      }
    }
  }
  return out;
}
