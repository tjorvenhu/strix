import { onlyOnce } from '@/lib/answers';
import { requireSession, requireCsrf } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getT } from '@/lib/i18n/server';
import { getClientIP } from '@/lib/audit';
import { patchProxySettings } from '@/lib/haproxy/api-actions';
import { readGlobalSettings } from '@/lib/haproxy/provision';
import { settingsEditable, type GlobalSettings } from '@/lib/haproxy/config';
import { maskSecrets } from '@/lib/haproxy/config-secrets';
import { localServer } from '@/lib/helpers';
import { geoipTable } from '@/lib/geoip/store';
import { knownCountries } from '@/lib/geoip/networks';
import { lookupCountry } from '@/lib/geoip/format';

/**
 * Was für alle Ziele gilt: die Zeilen unter `# Globale HTTPS-Settings`, der
 * Zugriffsschutz und die Schutzregeln.
 *
 * Wie bei den Diensten steht keine Collection dahinter: gelesen wird bei jedem
 * Aufruf `/etc/haproxy/haproxy.cfg`. Eine Spiegelung wäre genau dann falsch,
 * wenn jemand die Datei von Hand angefasst hat.
 */

interface SettingsRow {
  $id: string;
  name: string;
  host: string;
  settings: GlobalSettings | null;
  /** Die eingerichteten DNS-Anbieter. Sie stehen hier, weil die Seite die
   *  Zugangsdaten dafür setzt — geschrieben werden sie über eine eigene Route,
   *  gelesen kommen sie aus derselben Probe wie die Einstellungen. */
  dnsHooks: string[];
  editable: boolean;
  error: string | null;
}

/** Was die Ländersperre zur Auswahl braucht, einmal für die ganze Seite: die
 *  Länder, die die GeoIP-Tabelle kennt, und woher die Anfrage gerade kommt.
 *  Die eigene Adresse steht da, damit man sieht, wen eine Sperre träfe. */
interface ProtectionContext {
  countries: string[];
  client: { ip: string; country: string | null };
}

async function protectionContext(request: Request): Promise<ProtectionContext> {
  const table = await geoipTable();
  const ip = getClientIP(request);
  return {
    countries: table ? knownCountries(table) : [],
    client: { ip, country: lookupCountry(table, ip) },
  };
}

export async function GET(request: Request) {
  try {
    const { access } = await requireSession(request);
    const { t } = await getT();
    const server = localServer();
    const base = { $id: server.$id, name: server.name, host: server.host };

    // Ein Proxy, der gerade nicht antwortet, ist eine Auskunft und kein Fehler der Seite.
    const row: SettingsRow = await readGlobalSettings(server).then(
      ({ settings, dnsHooks }) => ({
        ...base,
        settings: access === 'read' ? { ...settings, httpsLines: settings.httpsLines?.map(maskSecrets) ?? null } : settings,
        dnsHooks,
        editable: settingsEditable(settings),
        error: null,
      }),
      (err: unknown) => ({
        ...base,
        settings: null,
        dnsHooks: [],
        editable: false,
        error: err instanceof Error ? err.message : t('HAProxy ist nicht erreichbar.'),
      })
    );
    // Der Kontext einmal neben den Zeilen, nicht in jeder.
    return ok({ rows: [row], protectionContext: await protectionContext(request) });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Die Einstellungen schreiben. Wie beim Anlegen eines Ziels antwortet die Route
 * mit der Lauf-ID: geprüft und eingesetzt wird abgekoppelt, sichtbar in der
 * Pille unten rechts.
 */
export const PATCH = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const actor = { userId: session.userId, email: session.email, ip: getClientIP(request) };
    const { runId } = await patchProxySettings(await jsonBody(request), actor);
    return ok({ runId });
  } catch (err) {
    return handleError(err);
  }
});
