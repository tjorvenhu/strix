/**
 * Freischaltungen: wer sich am Captive Portal angemeldet hat, von welchen Adressen, und bis wann.
 *
 * Eine Zeile je Anmeldung. Sie trägt den Stand des Kontos von damals (`lib/auth/site-access.ts`): mit
 * einem neuen Passwort, einer Sperre oder einem entfernten Konto passt er nicht mehr, und die
 * Freischaltung ist hinfällig. Was davon HAProxy erfährt, rechnet `sync.ts` aus.
 *
 * Jede Adresse hat ihr eigenes Ende. Verlängert wird nur eine, von der die Seite sich gerade wieder
 * gemeldet hat: wer das WLAN wechselt, hält das alte nicht mit offen.
 *
 * Die Zeilen gehören diesem Knoten. Der Abgleich überträgt sie nicht (docs/hochverfuegbarkeit.md).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { createDocument, deleteDocument, findDocument, listAll, updateDocument } from '../db';
import { exclusive } from '../exclusive';
import { ipToBytes } from '../ip-allow';
import { rateKey } from '../rate-limit';
import { secrets } from '../secrets';
import { COLLECTIONS, type PortalGrant } from '../types';

/** Mehr hat niemand zugleich: zwei Anschlüsse mit je IPv4 und IPv6. */
const ADDRESSES_MAX = 4;

/** Eine Freischaltung ändert sich nur hintereinander: die Seite meldet sich über IPv4 und IPv6 zugleich. */
const alone = <T>(id: string, task: () => Promise<T>) => exclusive(`portal-grant:${id}`, task);

/**
 * Was freigeschaltet wird, wenn jemand von `ip` kommt: IPv4 für sich, IPv6 als /64, weil Geräte ihre
 * Adresse darin wechseln. `null`: keine Adresse eines Besuchers. Die eigene des Servers hieße, dass
 * jeder durchkommt, den etwas anderes hierher weiterreicht.
 */
export function portalAddress(ip: string): string | null {
  const plain = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ipToBytes(plain.replace(/%.*$/, '')) || plain === '::1' || plain.startsWith('127.')) return null;
  return rateKey(plain);
}

export const familyOf = (address: string): 4 | 6 => (address.includes(':') ? 6 : 4);

export const activeAddresses = (grant: PortalGrant, now = Date.now()) =>
  grant.addresses.filter((entry) => Date.parse(entry.until) > now);

export const listGrants = () => listAll<PortalGrant>(COLLECTIONS.PORTAL_GRANTS);

export async function openGrant(
  who: Pick<PortalGrant, 'userId' | 'email' | 'provider' | 'generation'>,
  address: string,
  { minutes, seconds, now = Date.now() }: { minutes: number; seconds: number; now?: number }
): Promise<PortalGrant> {
  const since = new Date(now).toISOString();
  return createDocument<PortalGrant>(COLLECTIONS.PORTAL_GRANTS, {
    ...who,
    since,
    signedInUntil: new Date(now + seconds * 1000).toISOString(),
    addresses: [{ address, since, until: new Date(now + minutes * 60_000).toISOString() }],
  });
}

export interface Seen {
  grant: PortalGrant;
  /** `added`: diese Adresse war bisher nicht freigeschaltet. `null`: nichts zu tun, HAProxy weiß alles schon. */
  change: 'added' | 'extended' | null;
}

/**
 * Die Seite meldet sich von `address`. Verlängert wird erst, wenn ein Zehntel der Dauer vorbei ist:
 * jede Verlängerung schreibt die Listen von HAProxy neu. `null`: die Freischaltung gibt es nicht mehr.
 */
export function seenFrom(id: string, address: string, minutes: number, now = Date.now()): Promise<Seen | null> {
  return alone(id, async () => {
    const grant = await findDocument<PortalGrant>(COLLECTIONS.PORTAL_GRANTS, id);
    if (!grant || Date.parse(grant.signedInUntil) <= now) return null;
    const active = activeAddresses(grant, now);
    if (active.length === 0) return null;

    const full = minutes * 60_000;
    const end = Math.min(now + full, Date.parse(grant.signedInUntil));
    const known = active.find((entry) => entry.address === address);
    if (known && end - Date.parse(known.until) < full / 10) return { grant: { ...grant, addresses: active }, change: null };
    const until = new Date(end).toISOString();
    const addresses = known
      ? active.map((entry) => (entry === known ? { ...entry, until } : entry))
      : [...active, { address, since: new Date(now).toISOString(), until }].slice(-ADDRESSES_MAX);
    const next = await updateDocument<PortalGrant>(COLLECTIONS.PORTAL_GRANTS, id, { addresses });
    return { grant: next, change: known ? 'extended' : 'added' };
  });
}

/** Keine Adresse ist länger frei, als eine Freischaltung heute dauert: eine kürzere Dauer gilt auch für offene. */
export async function capGrants(minutes: number, now = Date.now()): Promise<void> {
  const latest = now + minutes * 60_000;
  const tooLong = (grant: PortalGrant) => grant.addresses.some((entry) => Date.parse(entry.until) > latest);
  for (const { $id } of (await listGrants()).filter(tooLong)) {
    await alone($id, async () => {
      const grant = await findDocument<PortalGrant>(COLLECTIONS.PORTAL_GRANTS, $id);
      if (!grant || !tooLong(grant)) return;
      const until = new Date(latest).toISOString();
      await updateDocument<PortalGrant>(COLLECTIONS.PORTAL_GRANTS, $id, {
        addresses: grant.addresses.map((entry) => (Date.parse(entry.until) > latest ? { ...entry, until } : entry)),
      });
    });
  }
}

/** Wirft nicht, wenn es sie schon nicht mehr gibt: am Ende ist dasselbe erreicht. */
export function endGrant(id: string): Promise<PortalGrant | null> {
  return alone(id, async () => {
    const grant = await findDocument<PortalGrant>(COLLECTIONS.PORTAL_GRANTS, id);
    if (grant) await deleteDocument(COLLECTIONS.PORTAL_GRANTS, id);
    return grant;
  });
}

/* ── Womit sich der Browser ausweist ──
 *
 * Der Cookie nennt die Freischaltung, der Nachweis erlaubt einer zweiten Adresse, dazuzukommen: ihn
 * nimmt die Seite mit, wenn sie sich über IPv4 oder IPv6 meldet, wo es den Cookie nicht gibt. Beide
 * sind von Strix unterschrieben. Die Adresse steht nie darin, sie kommt aus der Verbindung. */

const PROOF_MS = 60_000;
export const PORTAL_COOKIE = 'strix_portal';

const seal = (use: string, body: string) =>
  createHmac('sha256', secrets().sessionSecret).update(`strix-portal-${use}:${body}`).digest('base64url');

function open(use: string, text: string): string | null {
  const cut = text.lastIndexOf('.');
  const [body, given] = [text.slice(0, cut), Buffer.from(text.slice(cut + 1))];
  const wanted = Buffer.from(seal(use, body));
  return cut > 0 && wanted.length === given.length && timingSafeEqual(wanted, given) ? body : null;
}

const cookieLine = (value: string, seconds: number) =>
  `${PORTAL_COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

export const portalCookie = (id: string, seconds: number): string => cookieLine(`${id}.${seal('cookie', id)}`, seconds);
export const CLEAR_PORTAL_COOKIE = cookieLine('', 0);

/** Die Freischaltung, die dieser Browser hat, oder `null`. Ob es sie noch gibt, weiß die Datenbank. */
export function grantOf(request: Request): string | null {
  const line = (request.headers.get('cookie') ?? '').split(/;\s*/).find((entry) => entry.startsWith(`${PORTAL_COOKIE}=`));
  return line ? open('cookie', line.slice(PORTAL_COOKIE.length + 1)) : null;
}

export function issueProof(id: string, now = Date.now()): string {
  const body = `${id}.${now + PROOF_MS}`;
  return `${body}.${seal('proof', body)}`;
}

export function readProof(proof: string, now = Date.now()): string | null {
  const body = open('proof', proof);
  if (!body) return null;
  const cut = body.lastIndexOf('.');
  return Number(body.slice(cut + 1)) > now ? body.slice(0, cut) : null;
}
