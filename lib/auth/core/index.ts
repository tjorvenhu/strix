/**
 * Der Kern der Anmeldung: Better-Auth mit den Vorgaben von Strix.
 *
 * **Keine eigene Authentifizierung.** Session-Fixation, Timing bei der
 * Passwortprüfung, E-Mail-Enumeration, einmal gültige Links: jeder Punkt ist
 * bekannt und wird trotzdem regelmäßig falsch gemacht, und der Fehler fällt
 * nicht auf, bis er auffällt. Better-Auth läuft auf dem Postgres aus dem
 * eigenen Stack, ohne Vendor, ohne Hosting.
 *
 * **Was dieser Ordner tut**: er hält die Entscheidungen an einer Stelle fest
 * (wie lange ein Link gilt, wann Sitzungen enden, wie die Mail klingt) und ist
 * die Fassade, hinter der Better-Auth austauschbar bleibt: der Rest von Strix
 * importiert `createAuth`, nicht `betterAuth`. Was von der Installation abhängt
 * (Adresse, Versand, Passkeys), steht in `lib/auth/config.ts`.
 */

import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';
import { passkey } from '@better-auth/passkey';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { externalToken } from '../external-session';
import { authSchemaMap } from './schema';
import { resetPasswordMail, type MailContent } from './mail';

/** Eine Stunde. Siehe `resetPasswordTokenExpiresIn` unten. */
const RESET_TOKEN_TTL_SECONDS = 60 * 60;

/** Eine Woche. Siehe `session` unten. */
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24;

/**
 * Zehn Zeichen. Länge ist der einzige Faktor, den der Betreiber vorgeben kann.
 * Nicht mehr, weil eine höhere Mindestlänge erfahrungsgemäß zu Zetteln am
 * Monitor führt statt zu besseren Passwörtern.
 */
const MIN_PASSWORD_LENGTH = 10;

/**
 * Anmelden mit Passkey (WebAuthn).
 *
 * ── Was ein Passkey hier ist ──
 *
 * Ein zusätzlicher Weg neben Passwort und zweitem Faktor, kein Ersatz für das
 * Konto: Passwort und TOTP bleiben bestehen, und wer sein Gerät verliert,
 * meldet sich darüber an und entfernt den Passkey. So halten es die großen
 * Anbieter, und so erwartet es, wer von dort kommt.
 *
 * ── Warum die Bestätigung der Person Pflicht ist ──
 *
 * Eine Anmeldung per Passkey gilt hier als beide Faktoren zugleich: das Gerät
 * (Besitz) und Fingerabdruck, Gesicht oder PIN (Person). Das stimmt nur, wenn
 * das Gerät die Person wirklich geprüft hat. WebAuthn überlässt das dem
 * Aufrufer: ohne Vorgabe genügt es, einen Sicherheitsschlüssel zu berühren,
 * und das ist ein Faktor, nicht zwei. Das Plugin fragt nur „bevorzugt" danach
 * und prüft es nicht. Strix verlangt es beim Hinterlegen und lehnt jede
 * Anmeldung ab, bei der das Gerät die Prüfung nicht bestätigt.
 */
export interface PasskeySupport {
  /**
   * Die Domain, an die jeder Passkey gebunden wird, ohne Protokoll und Port:
   * `example.org`, lokal `localhost`.
   *
   * **Lässt sich nachträglich nicht ändern.** Ein Passkey gilt nur für die
   * Domain, für die er angelegt wurde. Wer sie wechselt, entwertet alle
   * hinterlegten Passkeys, und die Benutzer merken es erst beim Anmelden.
   * Eine Unterdomäne der Anwendung ist erlaubt (`example.org` für
   * `portal.example.org`), eine fremde Domain nicht.
   */
  rpID: string;
  /** Name, den das Gerät beim Anlegen zeigt. Ohne Angabe `appName`. */
  rpName?: string;
  /**
   * Erlaubte Herkunft der Anfragen, mit Protokoll und ohne Schrägstrich am
   * Ende: `https://example.org`. Ohne Angabe die Herkunft aus `baseURL`.
   */
  origin?: string | string[];
}

/** Die Meldung, wenn ein Gerät die Person nicht geprüft hat. */
export const PASSKEY_NEEDS_USER_VERIFICATION =
  'Dieser Passkey bestätigt die Person nicht (kein Fingerabdruck, Gesicht oder PIN). ' +
  'Er ersetzt deshalb keinen zweiten Faktor und wird nicht angenommen.';

export interface AuthOptions {
  /** Die Drizzle-Instanz, über die Better-Auth liest und schreibt. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;

  /** Anzeigename in Mails, z. B. "Strix". */
  appName: string;
  /** Signaturgeheimnis. Rotieren loggt alle aus, mehr nicht. */
  secret: string;
  /** Basis-URL, aus der Better-Auth seine Endpunkte baut. */
  baseURL: string;

  /**
   * Wohin der Reset-Link zeigt: auf die Weboberfläche, nicht auf den Endpunkt von
   * Better-Auth, der nur weiterleitet. Die Adresse in der Mail soll aussehen wie
   * die Seite, die man kennt.
   */
  resetPasswordUrl: (token: string) => string;

  /** Versand. Der Kern bringt keinen mit: Strix verschickt über `lib/mail`. */
  sendMail: (mail: MailContent & { to: string }) => Promise<unknown>;

  /** Ohne HTTPS nähme der Browser einen `secure`-Cookie nicht an. */
  useSecureCookies?: boolean;

  /** Anmelden mit Passkey. Ohne Angabe gibt es die Endpunkte nicht. */
  passkey?: PasskeySupport;
}

/**
 * Das Plugin mit den Vorgaben von Strix.
 *
 * `residentKey: 'required'` macht den Passkey auffindbar: die Anmeldung fragt
 * dann nicht nach der E-Mail-Adresse, das Gerät bietet die passenden Konten
 * selbst an. Die beiden `afterVerification` setzen durch, was
 * `userVerification: 'required'` nur erbittet (siehe `PasskeySupport`).
 */
function passkeyPlugin(options: AuthOptions, support: PasskeySupport) {
  const origin = support.origin ?? new URL(options.baseURL).origin;
  return passkey({
    rpID: support.rpID,
    rpName: support.rpName ?? options.appName,
    origin,
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    registration: {
      afterVerification: ({ verification }) => {
        if (!verification.registrationInfo?.userVerified) {
          throw new APIError('FORBIDDEN', { message: PASSKEY_NEEDS_USER_VERIFICATION });
        }
      },
    },
    authentication: {
      afterVerification: ({ verification }) => {
        if (!verification.authenticationInfo.userVerified) {
          throw new APIError('FORBIDDEN', { message: PASSKEY_NEEDS_USER_VERIFICATION });
        }
      },
    },
  });
}

/**
 * Eine Sitzung für jemanden, den Strix selbst geprüft hat: die Anmeldung über einen fremden Anbieter
 * (`lib/auth/oidc`). Nur serverseitig aufrufbar, und einen HTTP-Handler hängt Strix nirgends ein.
 *
 * Sie gilt einen Tag und nicht eine Woche: wer beim Anbieter gesperrt wird, soll nicht so lange
 * weiterarbeiten. Beim Anbieter noch angemeldet, kostet die nächste Anmeldung einen Klick. Better-Auth
 * verlängert sie trotzdem, sobald sein Cookie dafür fehlt. Das Ende prüft deshalb `lib/session.ts`.
 */
function externalSignIn() {
  return {
    id: 'strix-external-sign-in',
    endpoints: {
      signInExternal: createAuthEndpoint({ method: 'POST', body: z.object({ userId: z.string(), fresh: z.boolean(), provider: z.string() }) }, async (ctx) => {
        const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
        if (!user) throw new APIError('UNAUTHORIZED');
        const session = await ctx.context.internalAdapter.createSession(user.id, true, { token: externalToken(ctx.body.fresh, ctx.body.provider) }, true);
        await setSessionCookie(ctx, { session, user }, true);
        return { token: session.token };
      }),
    },
  } satisfies BetterAuthPlugin;
}

export function createAuth(options: AuthOptions) {
  return betterAuth({
    // Die Zuordnung steht ausdrücklich da: Better-Auth sucht `user`, `session`,
    // `account`, `verification`, die Exporte aus `schema.ts` heißen anders. Ohne
    // die Karte fände der Adapter nichts, und zwar erst beim ersten Anmeldeversuch.
    database: drizzleAdapter(options.db, { provider: 'pg', schema: authSchemaMap() }),

    secret: options.secret,
    baseURL: options.baseURL,

    emailAndPassword: {
      enabled: true,
      // Konten legt an, wer schon eines hat (`lib/auth/users.ts`).
      requireEmailVerification: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,

      sendResetPassword: async ({ user, token }: { user: { email: string; name: string }; token: string }) => {
        const mail = resetPasswordMail({
          appName: options.appName,
          userName: user.name,
          url: options.resetPasswordUrl(token),
          expiresInSeconds: RESET_TOKEN_TTL_SECONDS,
        });
        await options.sendMail({ ...mail, to: user.email });
      },

      /**
       * Ein Link, der ein fremdes Konto öffnet, soll nicht bis zum nächsten Morgen
       * im Postfach liegen, und wer ihn anfordert, benutzt ihn in den nächsten Minuten.
       */
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,

      /**
       * Better-Auth lässt sie standardmäßig laufen. Wer sein Passwort zurücksetzt, tut
       * das aber genau dann, wenn er annimmt, dass jemand anderes Zugang hat, und
       * dessen Sitzung gälte danach eine Woche weiter.
       */
      revokeSessionsOnPasswordReset: true,
    },

    /**
     * Ein Arbeitsplatz soll sich nicht täglich neu anmelden müssen, ein vergessenes
     * Gerät verfällt trotzdem. Warum die Sitzung nach einer Woche endet, obwohl
     * `updateAge` ihre Zeile verlängert, steht im Kopf von `lib/session.ts`.
     */
    session: {
      expiresIn: SESSION_TTL_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
    },

    /**
     * Als `BetterAuthPlugin` und nicht mit dem eigenen Typ des Plugins: der zeigt auf
     * `@simplewebauthn/server` und `zod`, beides Abhängigkeiten des Plugins. Der
     * abgeleitete Rückgabetyp verwiese damit auf Pfade unter `.pnpm/`, und TypeScript
     * kann einen solchen Typ nicht benennen (TS2742). Die Endpunkte sind deshalb über
     * `passkeyApi()` typisiert und nicht über `auth.api`.
     */
    plugins: [
      externalSignIn(),
      ...(options.passkey ? [passkeyPlugin(options, options.passkey) as BetterAuthPlugin] : []),
    ],

    advanced: {
      useSecureCookies: options.useSecureCookies ?? true,
      defaultCookieAttributes: { sameSite: 'lax' },
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;

/** Ein hinterlegter Passkey, so wie ihn die Verwaltung im Profil zeigt. */
interface PasskeyRecord {
  id: string;
  name?: string | null;
  userId: string;
  credentialID: string;
  /** `singleDevice` oder `multiDevice`. */
  deviceType: string;
  /** Mit der Cloud des Herstellers abgeglichen, also auf mehreren Geräten vorhanden. */
  backedUp: boolean;
  createdAt?: Date | string | null;
  aaguid?: string | null;
}

/** Antwort eines Aufrufs mit `returnHeaders: true`: die Cookies stehen in `headers`. */
interface WithHeaders<T> {
  headers: Headers;
  response: T;
}

/**
 * Die Passkey-Endpunkte, serverseitig aufrufbar.
 *
 * Eigene Typen statt der des Plugins, aus dem Grund, der bei `plugins` steht.
 * Sie beschreiben, was die Routen von Strix benutzen: wechselt das Plugin,
 * bleibt diese Fläche stehen.
 *
 * Die beiden `generate…`-Aufrufe setzen ein signiertes Cookie mit der
 * Aufgabe (`challenge`). Wer sie aus einer Server-Action ruft, muss die
 * `Set-Cookie`-Zeilen aus `headers` an den Browser weiterreichen, sonst findet
 * der zweite Schritt die Aufgabe nicht.
 */
export interface PasskeyApi {
  /** Braucht eine Sitzung. Liefert die Optionen für `navigator.credentials.create()`. */
  generatePasskeyRegistrationOptions(args: {
    headers: Headers;
    query?: { name?: string; authenticatorAttachment?: 'platform' | 'cross-platform' };
    returnHeaders: true;
  }): Promise<WithHeaders<Record<string, unknown>>>;
  /** Braucht eine Sitzung. Prüft die Antwort des Geräts und speichert den Passkey. */
  verifyPasskeyRegistration(args: {
    headers: Headers;
    body: { response: unknown; name?: string };
  }): Promise<PasskeyRecord | null>;
  /** Ohne Sitzung. Liefert die Optionen für `navigator.credentials.get()`. */
  generatePasskeyAuthenticationOptions(args: {
    headers: Headers;
    returnHeaders: true;
  }): Promise<WithHeaders<Record<string, unknown>>>;
  /** Prüft die Antwort des Geräts und legt die Sitzung an (Cookie in `headers`). */
  verifyPasskeyAuthentication(args: {
    headers: Headers;
    body: { response: Record<string, unknown> };
    returnHeaders: true;
  }): Promise<WithHeaders<{ session: { id: string; userId: string }; user: { id: string; email: string; name: string } }>>;
  listPasskeys(args: { headers: Headers }): Promise<PasskeyRecord[]>;
  deletePasskey(args: { headers: Headers; body: { id: string } }): Promise<unknown>;
  updatePasskey(args: { headers: Headers; body: { id: string; name: string } }): Promise<unknown>;
}

/**
 * Die Passkey-Endpunkte einer Instanz, die mit `passkey` gebaut wurde.
 *
 * Wirft, wenn die Instanz keine hat: ein Aufruf ins Leere wäre sonst ein
 * `undefined is not a function` an der Stelle, an der sich jemand anmelden will.
 */
export function passkeyApi(auth: { api: unknown }): PasskeyApi {
  const api = auth.api as Partial<PasskeyApi>;
  if (typeof api.verifyPasskeyAuthentication !== 'function') {
    throw new Error('Diese Auth-Instanz hat keine Passkeys. `passkey` in createAuth setzen.');
  }
  return api as PasskeyApi;
}
