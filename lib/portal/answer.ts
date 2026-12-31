import type { HaproxyService } from '../haproxy/config';
import { portalSite } from './visitor';

/**
 * Der Rahmen der drei Routen unter `app/api/access/portal/`. Ohne `requireCsrf` und ohne Sitzung, wie die
 * Anmeldung vor einer Website: hier weist sich der Browser mit dem Cookie des Portals aus. Direkt über
 * den Port von Strix aufgerufen, gibt es sie nicht: der Host ist dann nicht der des Portals.
 */
export async function answerPortal(
  request: Request,
  work: (request: Request, service: HaproxyService, host: string) => Promise<Response>
): Promise<Response> {
  const host = (request.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '');
  try {
    const service = await portalSite(host);
    return service ? await work(request, service, host) : new Response(null, { status: 404 });
  } catch (err) {
    console.error('[portal] Anfrage gescheitert:', err);
    return new Response(null, { status: 500 });
  }
}
