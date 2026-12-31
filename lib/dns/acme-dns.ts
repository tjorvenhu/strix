/**
 * Ein acme-dns-Server (github.com/joohoi/acme-dns): ein kleiner Nameserver, der nichts kann als
 * die TXT-Einträge für Zertifikate. Strix meldet sich einmal an und bekommt einen Namen, unter dem
 * nur es selbst etwas eintragen darf. Geprüft gegen einen echten mit `pnpm acme:verify`.
 *
 * Der Server hält je Name die letzten beiden Werte. Das reicht für eine Domain samt Wildcard, und
 * zum Wegräumen gibt es nichts.
 */

import { ApiError } from '../api';
import { TRUST_DIR } from '../haproxy/dns-credentials';
import { msg } from '../i18n';
import { outbound, type OutboundResponse } from '../outbound';
import { DnsUnreachableError } from './errors';
import { normalizeDomain, validateZoneName } from './zones';

const TIMEOUT_MS = 10_000;

export interface AcmeDnsAccess {
  username: string;
  password: string;
  subdomain: string;
}

async function ask(server: string, path: string, body?: object, headers: Record<string, string> = {}): Promise<OutboundResponse> {
  try {
    return await outbound(`${server}${path}`, {
      method: body ? 'POST' : 'GET',
      ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      trust: [TRUST_DIR],
      timeoutMs: TIMEOUT_MS,
    });
  } catch (err) {
    const code = String((err as { code?: unknown }).code ?? '');
    throw new DnsUnreachableError(
      /CERT|SELF_SIGNED|UNABLE_TO/.test(code)
        ? msg('Dem Zertifikat des acme-dns-Servers {server} vertraut Strix nicht.', { server })
        : msg('Der acme-dns-Server {server} ist nicht erreichbar.', { server }),
      502
    );
  }
}

function parse(body: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Beim Server anmelden. `target` ist der Name, auf den der CNAME zeigen muss. */
export async function registerAcmeDns(server: string): Promise<{ target: string; access: AcmeDnsAccess }> {
  const { status, body } = await ask(server, '/register', {});
  if (status === 403 || status === 404 || status === 405) {
    throw new ApiError(
      msg('{server} nimmt keine neue Anmeldung an. Bei einem eigenen Server steht dafür disable_registration auf true: stellen Sie es für die Einrichtung kurz auf false.', { server }),
      502
    );
  }
  const { username, password, subdomain, fulldomain } = parse(body);
  const target = typeof fulldomain === 'string' ? normalizeDomain(fulldomain) : '';
  if (
    status >= 300 ||
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    typeof subdomain !== 'string' ||
    validateZoneName(target) !== null
  ) {
    throw new ApiError(msg('Unter {server} antwortet kein acme-dns-Server (HTTP {status}).', { server, status }), 502);
  }
  return { target, access: { username, password, subdomain } };
}

/** Einen Wert eintragen. Er ist sofort zu sehen: der Server ist selbst der Nameserver. */
export async function updateAcmeDns(server: string, access: AcmeDnsAccess, txt: string): Promise<void> {
  const { status } = await ask(server, '/update', { subdomain: access.subdomain, txt }, {
    'X-Api-User': access.username,
    'X-Api-Key': access.password,
  });
  if (status === 401) {
    throw new ApiError(msg('Der acme-dns-Server {server} kennt die Anmeldung von Strix nicht mehr. Entfernen Sie den CNAME-Weg und richten Sie ihn neu ein.', { server }), 502);
  }
  if (status >= 300) throw new ApiError(msg('Der acme-dns-Server {server} hat mit {status} geantwortet.', { server, status }), 502);
}

/** Ob der Server antwortet. Ältere Fassungen kennen `/health` nicht, jede Antwort genügt. Wirft, wenn keine kommt. */
export async function reachAcmeDns(server: string): Promise<void> {
  await ask(server, '/health');
}
