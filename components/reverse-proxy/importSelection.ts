import type { ImportPreview } from '@/lib/haproxy/import';

type Entries = { entries: readonly Pick<ImportPreview['entries'][number], 'key' | 'state'>[] };

const readyKeys = ({ entries }: Entries) => entries.filter((entry) => entry.state === 'ready').map((entry) => entry.key);

/** Die Auswahl nach einer neuen Vorschau: alles Übernehmbare, ohne das, was in `before` abgewählt war. */
export function nextSelection(next: Entries, before: Entries | null, selected: ReadonlySet<string>): Set<string> {
  const dropped = new Set(before ? readyKeys(before).filter((key) => !selected.has(key)) : []);
  return new Set(readyKeys(next).filter((key) => !dropped.has(key)));
}
