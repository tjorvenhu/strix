import { loginSite } from '@/lib/auth/site-access';
import { showSiteLogin, submitSiteLogin } from '@/lib/auth/site-login';

/**
 * Die Anmeldung vor einer Website, die nur bestimmte Benutzer erreichen, und am Captive Portal. HAProxy
 * leitet `/.strix/anmelden` jeder solchen Domain hierher (`lib/haproxy/user-lock.ts`, `portal.ts`).
 *
 * Ohne `requireCsrf`: eine Sitzung gibt es hier nicht. Fremde Seiten hält `sameOrigin` ab, eine
 * fremde Antwort eines Anbieters der Zettel im Cookie (`lib/auth/oidc/flow.ts`).
 */
async function answer(request: Request, submit: boolean): Promise<Response> {
  const host = request.headers.get('host') ?? '';
  try {
    const service = await loginSite(host);
    if (!service) return new Response(null, { status: 404 });
    return await (submit ? submitSiteLogin : showSiteLogin)(request, service, host);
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
