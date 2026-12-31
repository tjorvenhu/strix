/**
 * Die Anmeldung vor einer Website, die nur bestimmte Benutzer erreichen
 * (`lib/haproxy/user-lock.ts` sagt, wie HAProxy sie prüft).
 *
 * Hier entsteht der Cookie, und hier steht, welcher Stand eines Kontos gerade gilt. Der Stand
 * hängt am Hash des Passworts, an den verbundenen Anbietern und an der letzten Sperre: ein neues Passwort,
 * eine getrennte Verbindung, ein ausgeschalteter Anbieter oder eine Sperre ändert ihn, und nach dem nächsten Vorgang am Proxy
 * gilt kein alter Cookie mehr. Den Vorgang stößt `refreshSiteAccess` an. Ein gesperrtes Konto hat
 * keinen Stand.
 *
 * Was sich beim Anbieter ändert, erfährt Strix erst bei der nächsten Anmeldung. Deshalb gilt ein
 * Cookie nach einer Anmeldung über einen Anbieter nur einen Tag (`EXTERNAL_SECONDS`).
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import { readAccountRows, readPasswordHash } from '../db/account-rows';
import { HAPROXY_CFG, ownsDomain, parseHaproxyConfig, type HaproxyService } from '../haproxy/config';
import {
  ACCESS_COOKIE,
  ACCESS_SECONDS,
  isListed,
  sealedText,
  hasLogins,
  syncAccess,
  type AccessContext,
} from '../haproxy/user-lock';
import type { Subjects } from '../haproxy/subjects';
import type { Person } from '../haproxy/user-headers';
import { secrets } from '../secrets';
import { getSettings } from '../settings';
import { listenPort } from '../setup/rules';
import { byUser, listGroups, listIdentities, loginProviders } from './groups';
import { surfaceHost } from './oidc/address';
import { groupsOf } from './oidc/rules';
import { storedRole, storedRoles } from './roles';

/** So lange gilt eine Anmeldung über einen Anbieter, an der Website wie an der Oberfläche (`lib/auth/core`). */
export const EXTERNAL_SECONDS = 24 * 60 * 60;

/** `null`: kein Passwort und kein Anbieter, also kommt das Konto nirgends durch. */
function generationOf(passwordHash: string | null, identities: readonly { $id: string }[], blockMark: string | null): string | null {
  if (!passwordHash && identities.length === 0) return null;
  const seed = [passwordHash ?? '', ...identities.map((row) => row.$id).sort(), ...(blockMark ? [`sperre:${blockMark}`] : [])].join('|');
  return createHash('sha256').update(`strix-access:${seed}`).digest('hex').slice(0, 10);
}

/** `people`: Name, E-Mail und Gruppen je Konto, für die Ziele, die sie als Kopfzeilen bekommen. */
export async function accessContext(): Promise<AccessContext & { people: ReadonlyMap<string, Person> }> {
  const [{ users, accounts }, roles, identities, groups, providers, settings] = await Promise.all([
    readAccountRows(),
    storedRoles(),
    listIdentities(),
    listGroups(),
    loginProviders(),
    getSettings(),
  ]);
  const passwords = new Map(accounts.map((row) => [row.userId, row.password]));
  const generations = new Map<string, string>();
  const members = new Map<string, string[]>(groups.map((group) => [group.$id, []]));
  const people = new Map<string, Person>();
  const identitiesOf = byUser(identities);
  for (const { id, name, email } of users) {
    if (roles.get(id)?.blocked) continue;
    const own = identitiesOf(id);
    const generation = generationOf(passwords.get(id) ?? null, own, roles.get(id)?.mark ?? null);
    if (!generation) continue;
    generations.set(id, generation);
    const ownGroups = groupsOf(id, groups, own);
    for (const group of ownGroups) members.get(group.$id)!.push(id);
    people.set(id, { name, email, groups: ownGroups.map((group) => group.name) });
  }
  const host = settings.oidcReturnHost ?? surfaceHost(settings);
  return {
    port: listenPort(process.env.PORT),
    generations,
    groups: members,
    people,
    returnTo: host && providers.length > 0 ? { host: host.replace(/:\d+$/, ''), needed: settings.oidcReturnHost !== null } : null,
  };
}

/** Dieser Host kommt in Adressen, auch in die Rückkehr vom Anbieter: `evil.example/.kunde.example` endet wie eine Wildcard. */
export const HOST = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;

/**
 * Das Ziel hinter einem Host, an dem man sich anmeldet: eine Website mit Sperre auf Benutzer oder die
 * Seite des Captive Portals unter ihrer ersten Domain. `null`: dort braucht niemand eine Anmeldung.
 */
export async function loginSite(host: string): Promise<HaproxyService | null> {
  const name = host.toLowerCase().replace(/:\d+$/, '');
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');
  if (!HOST.test(name) || !hasLogins(text)) return null;
  return (
    parseHaproxyConfig(text).find((service) =>
      service.portalPage ? !service.paused && service.domains[0] === name : service.userLock !== null && ownsDomain(service.lockedDomains, name)
    ) ?? null
  );
}

/** Der Stand eines Kontos und seine Gruppen. `null`: es kommt nirgends durch. */
export async function standingOf(userId: string): Promise<{ generation: string; groups: string[] } | null> {
  const [own, identities, passwordHash, groups] = await Promise.all([storedRole(userId), listIdentities(userId), readPasswordHash(userId), listGroups()]);
  const generation = own.blocked ? null : generationOf(passwordHash, identities, own.mark);
  return generation ? { generation, groups: groupsOf(userId, groups, identities).map((group) => group.$id) } : null;
}

/** Ob ein Konto zu einer Auswahl gehört, selbst oder über eine seiner Gruppen. */
export const belongsTo = (subjects: Subjects, userId: string, groups: readonly string[]): boolean =>
  subjects.users.includes(userId) || subjects.groups.some((group) => groups.includes(group));

function seal(key: string, subject: string, until: number, serviceId: string): string {
  // HAProxy liest den Schlüssel von `hmac()` als Base64.
  return createHmac('sha256', Buffer.from(key, 'base64')).update(sealedText(subject, until, serviceId)).digest('hex');
}

export interface SiteAccess {
  cookie: string;
  /** Ob HAProxy ihn schon annimmt. Wer eben erst in eine Benutzergruppe kam, steht noch nicht in der Datei. */
  listed: boolean;
}

/** Der Cookie, mit dem HAProxy dieses Konto zu diesem Ziel durchlässt. `null`: es darf nicht. */
export async function issueAccess(
  service: HaproxyService,
  userId: string,
  { external = false, now = Date.now() }: { external?: boolean; now?: number } = {}
): Promise<SiteAccess | null> {
  const lock = service.userLock;
  const standing = lock && (await standingOf(userId));
  if (!standing || !belongsTo(lock, userId, standing.groups)) return null;
  const subject = `${userId}.${standing.generation}`;
  const seconds = external ? EXTERNAL_SECONDS : ACCESS_SECONDS;
  const until = Math.floor(now / 1000) + seconds;
  const value = `${subject}|${until}|${seal(lock.key, subject, until, service.id)}`;
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => null);
  return {
    cookie: `${ACCESS_COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`,
    // Ohne lesbare Datei weiß es niemand. Dann entscheidet HAProxy, wie bei jeder Anfrage.
    listed: text === null || isListed(text, service.id, subject),
  };
}

export const CLEAR_ACCESS = `${ACCESS_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

/**
 * Wohin es nach der Anmeldung geht: nur ein Pfad auf derselben Website. `//fremd.example` und
 * `/\fremd.example` wären eine andere, und die Anmeldeseite selbst eine Schleife.
 */
export function safeReturn(value: string | null | undefined): string {
  const path = value ?? '';
  if (!/^\/(?![/\\])/.test(path) || /[\u0000-\u001f\\]/.test(path) || path.length > 4000 || path.startsWith('/.strix/')) return '/';
  return path;
}

/* ── Zwischen Passwort und zweitem Faktor ──
 *
 * Eine Sitzung gibt es auf einer fremden Domain nicht. Was die erste Seite geprüft hat, trägt
 * die zweite als versiegelten Zettel mit: wer, bis wann, für welche Website. */

const TICKET_MS = 5 * 60 * 1000;

function ticketSeal(body: string): string {
  return createHmac('sha256', secrets().sessionSecret).update(`strix-access-ticket:${body}`).digest('base64url');
}

export function issueTicket(userId: string, serviceId: string, now = Date.now()): string {
  const body = `${userId}|${serviceId}|${now + TICKET_MS}`;
  return `${Buffer.from(body).toString('base64url')}.${ticketSeal(body)}`;
}

/** Das Konto hinter einem Zettel, oder `null`. */
export function readTicket(ticket: string, serviceId: string, now = Date.now()): string | null {
  const [encoded = '', given = ''] = ticket.split('.');
  const body = Buffer.from(encoded, 'base64url').toString('utf8');
  const wanted = Buffer.from(ticketSeal(body));
  const actual = Buffer.from(given);
  if (wanted.length !== actual.length || !timingSafeEqual(wanted, actual)) return null;
  const [userId, service, until] = body.split('|');
  return service === serviceId && Number(until) > now ? userId : null;
}

/** Ob die Datei andere Konten oder Stände nennt als die Datenbank. */
export async function siteAccessOutdated(): Promise<boolean> {
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');
  return text !== '' && syncAccess(text, await accessContext()) !== text;
}
