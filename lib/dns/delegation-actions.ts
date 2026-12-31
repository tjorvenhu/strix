/**
 * Delegationen anlegen, ansehen und entfernen: Oberfläche, Assistent, interne API und MCP rufen
 * dieselben Funktionen, und die schreibenden protokollieren selbst.
 *
 * Über API und MCP geht das auch, obwohl bei acme-dns ein Geheimnis entsteht: das vergibt der
 * Server an Strix, und der Aufrufer sieht es nie. Eine Delegation allein öffnet auch nichts. Erst
 * der CNAME, den ein Mensch beim Anbieter anlegt, gibt ihr eine Domain.
 */

import { ApiError } from '../api';
import { logAudit, type AuditActor } from '../audit';
import { encrypt } from '../crypto';
import { createDocument, deleteDocument, getDocument } from '../db';
import { msg, type Locale } from '../i18n';
import { assertDataWritable } from '../sync/role';
import { COLLECTIONS, type DnsDelegation, type DnsZone } from '../types';
import { registerAcmeDns } from './acme-dns';
import { listDelegationRows, viewDelegation } from './delegation';
import {
  challengeName,
  normalizeAcmeDnsServer,
  readDelegatedDomain,
  validateAcmeDnsServer,
  validateDelegatedDomain,
  zoneTarget,
  type DelegationView,
} from './delegation-rules';
import { findZoneRow } from './store';
import { zoneCovers } from './zones';

export async function listDelegations(locale: Locale): Promise<DelegationView[]> {
  return Promise.all((await listDelegationRows()).map((row) => viewDelegation(row, locale)));
}

async function rowOf(id: string): Promise<DnsDelegation> {
  const row = await getDocument<DnsDelegation>(COLLECTIONS.DNS_DELEGATIONS, id).catch(() => null);
  if (!row) throw new ApiError(msg('Diesen CNAME-Weg gibt es nicht (mehr).'), 404);
  return row;
}

export async function viewDelegationById(id: string, locale: Locale): Promise<DelegationView> {
  return viewDelegation(await rowOf(id), locale);
}

/** Was ein Formular oder ein Aufruf schickt: genau eins von `zone` und `server`. */
export interface DelegationInput {
  domain?: unknown;
  /** Der Name einer angebundenen Zone. */
  zone?: unknown;
  /** Die Adresse eines acme-dns-Servers. */
  server?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export async function createDelegation(
  input: DelegationInput,
  actor: AuditActor,
  locale: Locale
): Promise<DelegationView & { created: boolean }> {
  await assertDataWritable('dns');
  const domain = readDelegatedDomain(text(input.domain));
  const invalid = validateDelegatedDomain(domain);
  if (invalid) throw new ApiError(invalid);

  const zoneName = text(input.zone).trim();
  const server = normalizeAcmeDnsServer(text(input.server));
  if (Boolean(zoneName) === Boolean(server)) {
    throw new ApiError(msg('Bitte wählen Sie, wohin der CNAME zeigt: in eine angebundene Zone oder auf einen acme-dns-Server.'));
  }

  let zone: DnsZone | null = null;
  if (zoneName) {
    zone = await findZoneRow(zoneName);
    if (!zone) throw new ApiError(msg('Die Zone {zone} ist nicht unter DNS angebunden.', { zone: zoneName }), 404);
    if (zoneCovers(zone.name, domain)) {
      throw new ApiError(
        msg('{domain} liegt selbst in {zone}. Hinterlegen Sie den Zugang dazu unter Zertifikate, Ausstellung: ein CNAME ist nicht nötig.', { domain, zone: zone.name })
      );
    }
  } else {
    const wrong = validateAcmeDnsServer(server);
    if (wrong) throw new ApiError(wrong);
  }

  const existing = (await listDelegationRows()).find((row) => row.domain === domain);
  if (existing) {
    // Noch einmal dasselbe, etwa nach „Zurück“ im Assistenten: der Eintrag beim Anbieter gilt weiter.
    if (zone ? existing.target === zoneTarget(domain, zone.name) : existing.server === server) {
      return { ...(await viewDelegation(existing, locale)), created: false };
    }
    throw new ApiError(msg('Für {domain} gibt es schon einen CNAME-Weg. Entfernen Sie ihn zuerst.', { domain }), 409);
  }

  const target = zone ? zoneTarget(domain, zone.name) : null;
  if (target && target.length > 253) throw new ApiError(msg('Der Name des Ziels würde zu lang. Bitte wählen Sie eine Zone mit kürzerem Namen.'));
  const registered = target ? null : await registerAcmeDns(server);
  const row = await createDocument<DnsDelegation>(COLLECTIONS.DNS_DELEGATIONS, {
    domain,
    kind: target ? 'zone' : 'acme-dns',
    target: target ?? registered!.target,
    server: target ? null : server,
    access: registered ? encrypt(JSON.stringify(registered.access)) : null,
  });

  await logAudit({
    ...actor,
    action: 'dns_delegation_created',
    resource: 'dns_delegation',
    resourceId: row.$id,
    details: `${challengeName(domain)} → ${row.target}${row.server ? ` (${row.server})` : ''}`,
  });
  return { ...(await viewDelegation(row, locale)), created: true };
}

/** Beim Anbieter ändert sich nichts: der CNAME bleibt stehen, bis ihn dort jemand entfernt. */
export async function removeDelegation(id: string, actor: AuditActor): Promise<{ id: string; domain: string }> {
  await assertDataWritable('dns');
  const row = await rowOf(id);
  await deleteDocument(COLLECTIONS.DNS_DELEGATIONS, id);
  await logAudit({
    ...actor,
    action: 'dns_delegation_deleted',
    resource: 'dns_delegation',
    resourceId: id,
    details: `${challengeName(row.domain)} → ${row.target}`,
  });
  return { id, domain: row.domain };
}

/** Eine Zone, in die noch ein CNAME zeigt, darf nicht einfach gehen: die Erneuerung fiele erst Wochen später aus. */
export async function assertZoneUnused(zone: Pick<DnsZone, 'name'>): Promise<void> {
  const domains = (await listDelegationRows()).filter((row) => row.kind === 'zone' && zoneCovers(zone.name, row.target)).map((row) => row.domain);
  if (domains.length === 0) return;
  throw new ApiError(
    msg('Zertifikate für {domains} werden über diese Zone geprüft. Entfernen Sie zuerst den CNAME-Weg unter Zertifikate, Ausstellung.', {
      domains: domains.join(', '),
    }),
    409
  );
}
