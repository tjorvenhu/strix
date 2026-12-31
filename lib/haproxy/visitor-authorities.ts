/**
 * Bis wann gilt, wogegen HAProxy die Client-Zertifikate der Besucher prüft: die Zertifizierungsstelle und ihre
 * Sperrliste. Läuft eines davon ab, kommt an diesen Zielen niemand mehr hinein. Für Meldungen, Überwachung und Metriken.
 */

import { localServer } from '../helpers';
import { CA_WARN_DAYS, caDaysLeft, type BackendCa } from './backend-ca';
import type { HaproxyService } from './config';
import { crlDaysLeft, crlEnding } from './crl';
import { probeProxy, readBackendCas } from './provision';

export interface VisitorAuthority {
  name: string;
  kind: 'ca' | 'crl';
  expiresAt: string;
  /** Ganze Tage bis zum Ablauf, abgerundet. Negativ heißt abgelaufen. */
  daysLeft: number;
  /** Zeit, daran zu erinnern, oder schon abgelaufen. */
  due: boolean;
  /** Die Ziele, die Besucher danach prüfen. */
  usedBy: string[];
}

export function visitorAuthorities(authorities: readonly BackendCa[], services: readonly HaproxyService[], now: number): VisitorAuthority[] {
  return authorities.flatMap((ca) => {
    const usedBy = services.filter((service) => service.clientCert?.ca === ca.name).map((service) => service.id);
    if (usedBy.length === 0) return [];
    const list: VisitorAuthority[] = [];
    const left = caDaysLeft(ca, now);
    if (ca.notAfter && left !== null) list.push({ name: ca.name, kind: 'ca', expiresAt: ca.notAfter, daysLeft: left, due: left < CA_WARN_DAYS, usedBy });
    const crl = ca.crl?.info;
    const listLeft = crl ? crlDaysLeft(crl, now) : null;
    if (crl?.nextUpdate && listLeft !== null) {
      list.push({ name: ca.name, kind: 'crl', expiresAt: crl.nextUpdate, daysLeft: listLeft, due: crlEnding(crl, now), usedBy });
    }
    return list;
  });
}

/** `null`: nicht zu lesen. */
export async function readVisitorAuthorities(now = Date.now()): Promise<VisitorAuthority[] | null> {
  try {
    const server = localServer();
    const authorities = await readBackendCas(server);
    if (!authorities) return null;
    if (authorities.length === 0) return [];
    const probe = await probeProxy(server);
    return probe.configReadable ? visitorAuthorities(authorities, probe.services, now) : null;
  } catch {
    return null;
  }
}
