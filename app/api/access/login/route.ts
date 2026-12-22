import { lockedSite } from '@/lib/auth/site-access';
import { passwordPage, submitSiteLogin } from '@/lib/auth/site-login';

/**
 * Die Anmeldung vor einer Website, die nur bestimmte Benutzer erreichen. HAProxy leitet
 * `/.strix/anmelden` jeder solchen Domain hierher (`lib/haproxy/user-lock.ts`).
 *
 * Ohne `requireCsrf`: eine Sitzung gibt es hier nicht. Fremde Seiten hält `sameOrigin` ab.
 */
async function answer(request: Request, submit: boolean): Promise<Response> {
  const host = request.headers.get('host') ?? '';
  try {
    const service = await lockedSite(host);
    if (!service) return new Response(null, { status: 404 });
    return submit ? await submitSiteLogin(request, service, host) : await passwordPage();
  } catch (err) {
    console.error('[anmeldung] Website-Anmeldung gescheitert:', err);
    return new Response(null, { status: 500 });
  }
}

export function GET(request: Request) {
  return answer(request, false);
}

export function POST(request: Request) {
  return answer(request, true);
}
