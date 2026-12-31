/** Den Token aus der Kopfzeile gegen den der Sitzung prüfen, in gleichbleibender Zeit. */
export function validateCsrfToken(headerToken: string | null, sessionToken: string): boolean {
  if (!headerToken || !sessionToken || headerToken.length !== sessionToken.length) return false;
  let result = 0;
  for (let i = 0; i < headerToken.length; i++) result |= headerToken.charCodeAt(i) ^ sessionToken.charCodeAt(i);
  return result === 0;
}
