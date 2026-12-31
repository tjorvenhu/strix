import { requireSession } from '@/lib/session';
import { handleError, ok } from '@/lib/api';
import { countryContext } from '@/lib/haproxy/country-context';

/** Die Länder zur Auswahl an einem Ziel oder einer TCP-Weiterleitung. Unter „Zugriff“ kommen sie mit den Einstellungen. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await countryContext(request));
  } catch (err) {
    return handleError(err);
  }
}
