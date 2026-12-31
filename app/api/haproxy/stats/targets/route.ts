import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { readTargetTraffic } from '@/lib/haproxy/stats-overview';

/** Der Verkehr der letzten 24 Stunden je Ziel, für die Liste „Ziele“. Nur aus der Datenbank. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await readTargetTraffic());
  } catch (err) {
    return handleError(err);
  }
}
