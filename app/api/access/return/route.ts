import { lockedSite } from '@/lib/auth/site-access';
import { returnLocation } from '@/lib/auth/oidc/flow';
import { getSettings } from '@/lib/settings';

/**
 * Die Rückkehradresse aller Anbieter (`/.strix/rueckkehr`): schickt den Browser dorthin weiter, wo die
 * Anmeldung begann, und tut sonst nichts. Sie steht von außen offen, auch wenn die Oberfläche es nicht
 * tut (`lib/haproxy/user-lock.ts`). Warum das reicht, steht in `lib/auth/oidc/flow.ts`.
 */
export async function GET(request: Request) {
  try {
    const location = await returnLocation(new URL(request.url), await getSettings(), async (host) => (await lockedSite(host)) !== null);
    const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
    return new Response(null, location ? { status: 303, headers: { ...headers, Location: location } } : { status: 404, headers });
  } catch (err) {
    console.error('[anmeldung] Rückkehr vom Anbieter gescheitert:', err);
    return new Response(null, { status: 500 });
  }
}
