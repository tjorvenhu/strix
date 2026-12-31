/** Abmelden und ganz neu laden, damit nichts von dieser Sitzung im Speicher des Browsers bleibt. */
export async function signOut(apiFetch: (url: string, init?: RequestInit) => Promise<Response>): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign('/login');
}
