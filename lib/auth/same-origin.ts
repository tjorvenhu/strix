/**
 * Ob ein Formular von dieser Website selbst kommt, dort, wo es keine Sitzung und damit kein CSRF-Token
 * gibt. Ohne die Prüfung könnte eine fremde Seite jemanden unter einem Konto anmelden, das ihr gehört.
 */
export function sameOrigin(request: Request, host: string): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}
