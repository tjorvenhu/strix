/**
 * Die Anmeldung vor einer Website, die nur bestimmte Benutzer erreichen
 * (`lib/haproxy/user-lock.ts` sagt, wie HAProxy sie prüft).
 *
 * Hier entsteht der Cookie, und hier steht, welcher Stand eines Kontos gerade gilt. Der Stand
 * hängt am Hash des Passworts: ein neues Passwort ändert ihn, und nach dem nächsten Vorgang
 * am Proxy gilt kein alter Cookie mehr. Den Vorgang stößt `refreshSiteAccess` an.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import { readAccountRows, readPasswordHash } from '../db/account-rows';
import { HAPROXY_CFG, ownsDomain, parseHaproxyConfig, type HaproxyService } from '../haproxy/config';
import {
  ACCESS_COOKIE,
  ACCESS_SECONDS,
  sealedText,
  syncAccess,
  usesUserLock,
  type AccessContext,
} from '../haproxy/user-lock';
import { secrets } from '../secrets';
import { listenPort } from '../setup/rules';

function generationOf(passwordHash: string): string {
  return createHash('sha256').update(`strix-access:${passwordHash}`).digest('hex').slice(0, 10);
}

/** Der Stand jedes Kontos mit Passwort. Ein Konto ohne kommt nirgends durch. */
async function generations(): Promise<Map<string, string>> {
  const { accounts } = await readAccountRows();
  return new Map(accounts.flatMap((row) => (row.password ? [[row.userId, generationOf(row.password)] as const] : [])));
}

export async function accessContext(): Promise<AccessContext> {
  return { port: listenPort(process.env.PORT), generations: await generations() };
}

/** Das gesperrte Ziel hinter einem Host. `null`: dort braucht niemand eine Anmeldung. */
export async function lockedSite(host: string): Promise<HaproxyService | null> {
  const name = host.toLowerCase().replace(/:\d+$/, '');
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');
  if (!name || !usesUserLock(text)) return null;
  return (
    parseHaproxyConfig(text).find(
      (service) => service.userLock !== null && ownsDomain(service.lockedDomains, name)
    ) ?? null
  );
}

function seal(key: string, subject: string, until: number, serviceId: string): string {
  // HAProxy liest den Schlüssel von `hmac()` als Base64.
  return createHmac('sha256', Buffer.from(key, 'base64')).update(sealedText(subject, until, serviceId)).digest('hex');
}

/** Der Cookie, mit dem HAProxy dieses Konto zu diesem Ziel durchlässt. `null`: es darf nicht. */
export async function issueAccess(service: HaproxyService, userId: string, now = Date.now()): Promise<string | null> {
  const lock = service.userLock;
  if (!lock || !lock.users.includes(userId)) return null;
  const hash = await readPasswordHash(userId);
  if (!hash) return null;
  const subject = `${userId}.${generationOf(hash)}`;
  const until = Math.floor(now / 1000) + ACCESS_SECONDS;
  const value = `${subject}|${until}|${seal(lock.key, subject, until, service.id)}`;
  return `${ACCESS_COOKIE}=${value}; Path=/; Max-Age=${ACCESS_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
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
  return usesUserLock(text) && syncAccess(text, await accessContext()) !== text;
}
