import { passkeyStatus } from '@/lib/auth/passkeys';
import { loginProviders } from '@/lib/auth/groups';
import { mailConfigured } from '@/lib/mail';
import { getSettings } from '@/lib/settings';
import { ok, handleError } from '@/lib/api';

export const dynamic = 'force-dynamic';

/**
 * Was die Anmeldeseite anbieten darf. Öffentlich und ohne Sitzung.
 *
 * Deshalb nur, was auf der Seite als Knopf steht: ob es Passkeys gibt, ob
 * „Passwort vergessen" per Mail geht und die Namen der Anbieter. Keine Adresse,
 * kein Mailserver, keine Auskunft über Konten.
 */
export async function GET() {
  try {
    const [passkeys, settings, mail, providers] = await Promise.all([passkeyStatus(), getSettings(), mailConfigured(), loginProviders()]);
    return ok({ passkeys: passkeys.available, passwordReset: Boolean(settings.publicUrl) && mail, providers: settings.publicUrl ? providers : [] });
  } catch (err) {
    return handleError(err);
  }
}
