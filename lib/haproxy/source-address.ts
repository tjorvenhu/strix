const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/;
const IPV6 = /^[0-9a-fA-F:]{2,}(\/(\d{1,3}))?$/;

/** Eine Adresse oder ein Netz, wie `src` sie vergleicht. */
export function isValidSourceAddress(value: string): boolean {
  const v4 = IPV4.exec(value);
  if (v4) {
    const octets = [v4[1], v4[2], v4[3], v4[4]].map(Number);
    if (octets.some((o) => o > 255)) return false;
    return v4[6] === undefined || Number(v4[6]) <= 32;
  }
  const v6 = IPV6.exec(value);
  if (v6 && value.includes(':')) {
    return v6[2] === undefined || Number(v6[2]) <= 128;
  }
  return false;
}
