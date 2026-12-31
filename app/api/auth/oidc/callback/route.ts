import { finishSurfaceLogin } from '@/lib/auth/oidc/surface';

export const dynamic = 'force-dynamic';

/** Zurück vom Anbieter, für die Oberfläche. Ohne CSRF-Token: davor steht der Zettel im Cookie (`lib/auth/oidc/flow.ts`). */
export async function GET(request: Request) {
  try {
    return await finishSurfaceLogin(request);
  } catch (err) {
    console.error('[anmeldung] Anmeldung über einen Anbieter gescheitert:', err);
    return new Response(null, { status: 303, headers: { Location: '/login?problem=anbieter' } });
  }
}
