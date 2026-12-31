import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { readConnections } from '@/lib/haproxy/connections-read';

/** Wer gerade verbunden ist. `scope`: nur, wer gerade etwas von diesem Ziel lädt. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const scope = new URL(request.url).searchParams.get('scope')?.trim() || undefined;
    return ok(await readConnections(scope));
  } catch (err) {
    return handleError(err);
  }
}
