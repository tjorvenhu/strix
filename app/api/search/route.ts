import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getT } from '@/lib/i18n/server';
import { localServer } from '@/lib/helpers';
import { probeProxy } from '@/lib/haproxy/provision';
import { surfaceTarget } from '@/lib/haproxy/protected';
import { getSettings } from '@/lib/settings';
import { findScope, parseScopes, type HaproxyScopeInfo } from '@/lib/haproxy/config';
import { streamLabel } from '@/lib/haproxy/streams';
import { groupHref, targetHref } from '@/lib/haproxy/target-links';
import { allows, needOf } from '@/lib/access';
import { listUsers } from '@/lib/auth/users';
import { COLLECTIONS, listAll } from '@/lib/db';
import type { DnsZone } from '@/lib/types';
import {
  SEARCH_MIN_LENGTH,
  searchRows,
  searchWords,
  type SearchGroup,
} from '@/lib/search';

/**
 * Die globale Suche (Strg K): Ziele und Gruppen des Reverse-Proxys, DNS-Zonen und Konten, soweit das
 * Konto sie sehen darf. Seiten und Einstellungen filtert die Palette selbst.
 *
 * Gelesen wird wie in `/api/haproxy/services` aus der Konfiguration von HAProxy
 * und nicht aus der Datenbank: dort steht kein Ziel. Jede Zeile wird auf Titel,
 * Nebenzeile und Adresse abgebildet. Kein Feld eines Eintrags geht ungefiltert
 * in die Antwort, die Passwortsperre trägt Hash und Cookie-Wert.
 */

/** Wohin ein Treffer führt: auf die Seite seiner Gruppe. Ein Eintrag ohne Gruppe hat keine. */
function scopeOf(scopes: HaproxyScopeInfo[], name: string | null): HaproxyScopeInfo | undefined {
  return name ? findScope(scopes, name) : undefined;
}

export async function GET(request: Request) {
  try {
    const { access } = await requireSession(request);
    const may = (path: string) => allows(access, needOf('GET', path));

    const query = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100);
    if (query.length < SEARCH_MIN_LENGTH) return ok({ groups: [] });
    const words = searchWords(query);

    // Eine Konfiguration, die sich nicht lesen lässt, ist keine Fehlermeldung der
    // Suche: die Seiten der Navigation bleiben trotzdem auffindbar.
    const [probe, zones, users, settings, { t }] = await Promise.all([
      probeProxy(localServer()).catch(() => null),
      may('/api/dns/zones') ? listAll<DnsZone>(COLLECTIONS.DNS_ZONES) : [],
      may('/api/users') ? listUsers() : [],
      getSettings(),
      getT(),
    ]);
    const readable = probe?.configReadable ? probe : null;
    const scopes = readable ? parseScopes(readable.raw) : [];
    const surface = readable && surfaceTarget(readable.services, { publicUrl: settings.publicUrl });

    const services = searchRows(
      readable?.services ?? [],
      words,
      (service) => [
        service.id,
        ...service.domains,
        ...service.servers.map((server) => server.target),
        ...service.routes.flatMap((route) => route.servers.map((server) => server.target)),
        service.redirect?.to,
      ],
      (service) => {
        const scope = scopeOf(scopes, service.scope);
        return {
          kind: 'target',
          title: service.domains[0] ?? service.id,
          subtitle: scope?.label ?? '',
          // Das Ziel, über das Strix selbst erreichbar ist, wird unter „Allgemein“ geändert.
          href: service.id === surface?.serviceId ? '/system' : scope ? targetHref(service.id) : '/reverse-proxy',
        };
      }
    );

    const streams = searchRows(
      readable?.streams ?? [],
      words,
      (stream) => [stream.id, stream.name, stream.port, ...stream.domains, ...stream.servers.map((server) => server.target)],
      (stream) => {
        const scope = scopeOf(scopes, stream.scope);
        return {
          kind: 'stream',
          title: streamLabel(stream) || stream.id,
          subtitle: [stream.id, scope?.label].filter(Boolean).join(' · '),
          href: scope ? targetHref(stream.id) : '/reverse-proxy',
        };
      }
    );

    const groups = searchRows(scopes, words, ({ label, name }) => [label, name], ({ label, slug }) => ({ kind: 'group', title: label, href: groupHref(slug) }));
    const dns = searchRows(zones, words, ({ name }) => [name], ({ name }) => ({ kind: 'zone', title: name, href: '/dns' }));
    const accounts = searchRows(
      users,
      words,
      ({ name, email }) => [name, email],
      ({ name, email }) => ({ kind: 'account', title: name || email, subtitle: name ? email : undefined, href: '/users', account: email })
    );

    const found: SearchGroup[] = [
      { label: t('Ziele'), items: services },
      { label: t('TCP-Weiterleitungen'), items: streams },
      { label: t('Gruppen'), items: groups },
      { label: t('DNS-Zonen'), items: dns },
      { label: t('Benutzer'), items: accounts },
    ];

    return ok({ groups: found.filter((group) => group.items.length > 0) });
  } catch (err) {
    return handleError(err);
  }
}
