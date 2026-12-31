/** Eine öffentliche Liste holen. Nach außen geht die Anfrage nach einer Datei, nichts über diese Installation. */

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 8 * 1024 * 1024;

export async function downloadList(url: string): Promise<string> {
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
