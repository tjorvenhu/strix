import { getClientIP } from '@/lib/audit';
import { finishSurfaceLogin } from '@/lib/auth/oidc/surface';
import { rateKey, rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const failed = () => new Response(null, { status: 303, headers: { Location: '/login?problem=anbieter', 'Cache-Control': 'no-store' } });

/** Zurück vom Anbieter, für die Oberfläche. Ohne CSRF-Token: davor steht der Zettel im Cookie (`lib/auth/oidc/flow.ts`). */
export async function GET(request: Request) {
  // Jede Rückkehr schreibt eine Zeile ins Protokoll und fragt vielleicht den Anbieter.
  const ip = getClientIP(request);
  if (ip !== 'unknown' && !rateLimit(`oidc-callback:${rateKey(ip)}`, 30, 15 * 60 * 1000).success) return failed();
  try {
    return await finishSurfaceLogin(request);
  } catch (err) {
    console.error('[anmeldung] Anmeldung über einen Anbieter gescheitert:', err);
    return failed();
  }
}
