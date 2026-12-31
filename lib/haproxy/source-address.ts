import { parseAddress } from '../geoip/format';

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/;
const IPV6 = /^([0-9a-fA-F:]{2,})(\/(\d{1,3}))?$/;

/** Eine Adresse oder ein Netz, wie `src` sie vergleicht. */
export function isValidSourceAddress(value: string): boolean {
  const v4 = IPV4.exec(value);
  if (v4) {
    const octets = [v4[1], v4[2], v4[3], v4[4]].map(Number);
    if (octets.some((o) => o > 255)) return false;
    return v4[6] === undefined || Number(v4[6]) <= 32;
  }
  const v6 = IPV6.exec(value);
  if (!v6 || !v6[1].includes(':') || !parseAddress(v6[1])) return false;
  return v6[3] === undefined || Number(v6[3]) <= 128;
}

/** Ob ein Netz oder eine Adresse in IPv6 auch `::ffff:0:0/96` trifft. Darin liegt jede IPv4-Adresse, und HAProxy vergleicht sie so. */
export function touchesMappedIpv4(value: string): boolean {
  const v6 = IPV6.exec(value);
  if (!v6 || !v6[1].includes(':')) return false;
  const start = parseAddress(v6[1]);
  if (start?.family === 4) return true;
  const rest = 128n - BigInt(v6[3] ?? 128);
  return start !== null && start.key >> rest === (0xffffn << 32n) >> rest;
}
