/**
 * Die Sitzung, wie die Oberfläche sie braucht. `/api/auth/me` gibt sie aus, und das Layout der
 * App-Seiten liefert sie gleich mit der ersten Antwort mit: eine Runde weniger, bevor die Seite
 * ihre Daten holt.
 */

import { getUserLocale } from './auth/users';
import { enterpriseState } from './enterprise';
import { visibleFeatures } from './enterprise-features';
import { getSession } from './session';
import { getSettings, publicOrigin } from './settings';
import { isReplica } from './sync/role';
import type { SessionData } from './types';

export interface SessionView extends SessionData {
  /** Passwort stimmt, der Code fehlt noch: zurück zur Anmeldung. */
  twoFactorPending: boolean;
}

/** `null`: nicht angemeldet. */
export async function readSessionView(): Promise<SessionView | null> {
  const session = await getSession();
  if (!session.userId) return null;

  const [enterprise, settings, locale, replica] = await Promise.all([
    enterpriseState(),
    getSettings(),
    getUserLocale(session.userId),
    isReplica(),
  ]);
  return {
    ...session,
    twoFactorPending: !session.twoFactorVerified,
    locale,
    // Erst nach dem zweiten Faktor: vorher ist die Oberfläche noch zu.
    publicOrigin: session.twoFactorVerified ? publicOrigin(settings) : null,
    features: { replica, experimental: settings.experimental, ...visibleFeatures(enterprise) },
  };
}
