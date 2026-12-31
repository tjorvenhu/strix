import { getClientIP } from '@/lib/audit';
import { LoginRefused } from '@/lib/auth/oidc/accounts';
import { beginSurfaceLogin } from '@/lib/auth/oidc/surface';
import { rateKey, rateLimit } from '@/lib/rate-limit';
import { returnPathFrom } from '@/ui/tool/returnPath';

export const dynamic = 'force-dynamic';

/**
 * „Mit … anmelden“ auf der Anmeldeseite: weiter zum Anbieter (`lib/auth/oidc/flow.ts`). Ein Link und
 * kein `fetch`, deshalb steht auch eine Absage als Weiterleitung da.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (problem: string) => new Response(null, { status: 303, headers: { Location: `/login?problem=${problem}`, 'Cache-Control': 'no-store' } });
  const ip = getClientIP(request);
  if (ip !== 'unknown' && !rateLimit(`oidc-start:${rateKey(ip)}`, 30, 15 * 60 * 1000).success) return back('anbieter');
  try {
    const begun = await beginSurfaceLogin(request, {
      provider: url.searchParams.get('anbieter') ?? '',
      purpose: 'surface',
      target: returnPathFrom(url.search, '/dashboard'),
      fresh: url.searchParams.get('frisch') === '1',
    });
    if ('elsewhere' in begun) return new Response(null, { status: 303, headers: { Location: `${begun.elsewhere}/api/auth/oidc/start${url.search}` } });
    return new Response(null, { status: 303, headers: { Location: begun.location, 'Set-Cookie': begun.cookie, 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[anmeldung] Der Weg zum Anbieter ließ sich nicht beginnen:', err instanceof Error ? err.message : err);
    return back(err instanceof LoginRefused ? err.problem : 'anbieter');
  }
}
