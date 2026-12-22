import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { readRejections } from '@/lib/haproxy/rejections-read';

/** Wer zuletzt abgewiesen wurde und warum, wie unter „Schutzregeln → Abgewiesen". Ohne Audit, wie jede lesende Route. */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await readRejections());
  } catch (err) {
    return handleError(err);
  }
}
