import { requireSession } from '@/lib/session';
import { handleError, ok } from '@/lib/api';
import { readRejections } from '@/lib/haproxy/rejections-read';

/** Wer zuletzt abgewiesen wurde und warum, aus dem Log. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await readRejections());
  } catch (err) {
    return handleError(err);
  }
}
