/**
 * Was jemand am Captive Portal erreicht und wie seine Freischaltung beginnt. Die Anmeldung davor ist die
 * der Websites (`lib/auth/site-login.ts`), die Seite danach steht in `page.ts`.
 */

import fs from 'node:fs/promises';
import { getClientIP, logAudit } from '../audit';
import { ACCESS_SECONDS } from '../haproxy/user-lock';
import { belongsTo, EXTERNAL_SECONDS, standingOf } from '../auth/site-access';
import { HAPROXY_CFG, parseHaproxyConfig, type HaproxyService } from '../haproxy/config';
import { portalEntries } from '../haproxy/portal';
import { parseStreams } from '../haproxy/streams';
import { getSettings } from '../settings';
import { serverAddresses } from '../setup/address';
import { endGrant, grantOf, openGrant, portalAddress, portalCookie } from './grants';
import { syncPortal } from './sync';
import type { StaticRowIcon } from '@/ui/static/page';

const readConfig = () => fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');

/** Kopfzeilen, die ein Proxy davor setzt. Dahinter sähe Strix dessen Adresse, und die teilen sich fremde Besucher. */
const PROXY_HEADERS = ['cf-ray', 'cf-connecting-ip', 'cdn-loop', 'x-amz-cf-id', 'via', 'forwarded'];

/** Die Adresse, die HAProxy sieht, wie sie freigeschaltet wird. `null`: es ist nicht die des Besuchers. */
export function visitorAddress(request: Request): string | null {
  if (PROXY_HEADERS.some((name) => request.headers.has(name))) return null;
  const ip = getClientIP(request);
  // Die des Servers selbst: von dort kommt nur, was etwas auf ihm weiterreicht.
  return serverAddresses().includes(ip) ? null : portalAddress(ip);
}

/** Die Seite des Portals zu diesem Host, auch unter ihren Namen für IPv4 und IPv6. */
export async function portalSite(host: string): Promise<HaproxyService | null> {
  const name = host.toLowerCase().replace(/:\d+$/, '');
  return parseHaproxyConfig(await readConfig()).find((service) => service.portalPage && !service.paused && service.domains.includes(name)) ?? null;
}

export interface Reachable {
  name: string;
  /** Womit man sich verbindet, wenn der Name es nicht schon sagt. */
  note?: string;
  /** Eine Website lässt sich öffnen, ein Port nicht. */
  href: string | null;
  icon: StaticRowIcon;
}

/** Was dieses Konto über eine freigeschaltete Adresse erreicht. `portal` ist die Adresse der Portalseite. */
export async function reachableBy(userId: string, portal: string): Promise<Reachable[]> {
  const text = await readConfig();
  const standing = await standingOf(userId);
  if (!standing) return [];
  const ids = new Set(portalEntries(text).filter((entry) => belongsTo(entry, userId, standing.groups)).map((entry) => entry.id));
  if (ids.size === 0) return [];
  return [
    ...parseHaproxyConfig(text)
      .filter((service) => ids.has(service.id) && !service.paused)
      .flatMap((service) => service.lockedDomains.map((domain) => ({ name: domain, href: domain.startsWith('*.') ? null : `https://${domain}`, icon: 'website' as const }))),
    ...parseStreams(text)
      .filter((stream) => ids.has(stream.id) && stream.port !== null)
      .flatMap(({ name, port, domains }): Reachable[] => {
        // Durchgereichtes TLS hört auf seine eigenen Namen, nicht auf den der Portalseite. Ob dahinter eine Website steht, weiß Strix nicht: kein Link.
        if (domains.length > 0) return domains.map((domain) => ({ name: domain, href: null, icon: 'port' }));
        const address = `${portal}:${port}`;
        return [name ? { name, note: address, href: null, icon: 'port' } : { name: address, href: null, icon: 'port' }];
      }),
  ];
}

export type Entered = { cookie: string } | 'nothing' | 'address';

/** Nach einer gelungenen Anmeldung. `nothing`: für dieses Konto ist kein Eintrag freigegeben. */
export async function enterPortal(
  request: Request,
  portal: string,
  user: { id: string; email: string },
  provider: string | null
): Promise<Entered> {
  const [standing, reachable, settings] = await Promise.all([standingOf(user.id), reachableBy(user.id, portal), getSettings()]);
  if (!standing || reachable.length === 0) return 'nothing';
  const address = visitorAddress(request);
  if (!address) return 'address';
  // So lange gilt auch die Anmeldung vor einer Website: danach ist ein neues Passwort oder eine neue Zustimmung des Anbieters fällig.
  const seconds = provider ? EXTERNAL_SECONDS : ACCESS_SECONDS;
  const grant = await openGrant(
    { userId: user.id, email: user.email, provider, generation: standing.generation },
    address,
    { minutes: settings.portalMinutes, seconds }
  );
  // Wer sich im selben Browser noch einmal anmeldet, hat danach eine Freischaltung und nicht zwei.
  const before = grantOf(request);
  if (before) await endGrant(before);
  await syncPortal();
  await auditOpened(grant, address, getClientIP(request));
  return { cookie: portalCookie(grant.$id, seconds) };
}

export const auditOpened = (grant: { $id: string; userId: string; email: string; provider: string | null }, address: string, ip: string) =>
  logAudit({
    userId: grant.userId,
    userEmail: grant.email,
    action: 'portal_opened',
    resource: 'portal',
    resourceId: grant.$id,
    ip,
    details: `Freigeschaltet: ${address}${grant.provider ? `, ${grant.provider}` : ''}`,
  });
