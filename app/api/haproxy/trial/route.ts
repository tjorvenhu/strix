import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { localServer } from '@/lib/helpers';
import { precheckTrialEnd, readTrialState } from '@/lib/haproxy/provision';
import { startHaproxyRun } from '@/lib/haproxy/runner';

export const dynamic = 'force-dynamic';

/** Ob HAProxy zur Probe auf anderen Ports lauscht (`lib/haproxy/trial-ports.ts`). */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await readTrialState(localServer()));
  } catch (err) {
    return handleError(err);
  }
}

/** Auf die eigentlichen Ports umstellen. Antwortet mit der Lauf-ID wie jeder Vorgang am Reverse-Proxy. */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const server = localServer();
    await precheckTrialEnd(server);
    const run = await startHaproxyRun({
      server,
      action: 'trial-end',
      serviceId: 'haproxy.cfg',
      actor: { userId: session.userId, email: session.email, ip: getClientIP(request) },
    });
    return ok({ runId: run.$id, serverId: server.$id });
  } catch (err) {
    return handleError(err);
  }
});
