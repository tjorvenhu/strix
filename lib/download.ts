/** Eine öffentliche Liste holen. Nach außen geht die Anfrage nach einer Datei, nichts über diese Installation. */

const TIMEOUT_MS = 30_000;
/** Die größte ist die von Apple mit 12 MB. */
const MAX_BYTES = 32 * 1024 * 1024;

const running = new Map<string, Promise<string>>();

/** Die Sperrlisten und die Auskunft zu einer Adresse holen manche Datei zur selben Zeit: dann nur einmal. */
export function downloadList(url: string): Promise<string> {
  const known = running.get(url);
  if (known) return known;
  const download = read(url).finally(() => running.delete(url));
  running.set(url, download);
  return download;
}

async function read(url: string): Promise<string> {
  const { host } = new URL(url);
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'Strix' } });
  if (!response.ok) throw new Error(`${host} antwortet mit ${response.status}.`);
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  // Gezählt wird beim Lesen: die Länge im Kopf ist eine Behauptung der Gegenseite.
  for (let size = 0; reader; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`${host} liefert mehr als ${MAX_BYTES / 1024 / 1024} MB.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
