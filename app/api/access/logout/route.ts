import { CLEAR_ACCESS, lockedSite } from '@/lib/auth/site-access';
import { loggedOutPage } from '@/lib/auth/site-login';

/** Abmelden von einer Website mit Benutzersperre: der Cookie gehört ihrer Domain. */
export async function GET(request: Request) {
  if (!(await lockedSite(request.headers.get('host') ?? ''))) return new Response(null, { status: 404 });
  const response = await loggedOutPage();
  response.headers.append('Set-Cookie', CLEAR_ACCESS);
  return response;
}
