/**
 * Die Seiten der Anmeldung vor einer Website und was sie prüfen. Sie erscheinen unter der
 * Domain der Website (`ACCESS_PATHS`), im Aussehen der übrigen Seiten für Besucher. Das Captive Portal
 * meldet genauso an, nur steht am Ende eine Freischaltung (`lib/portal/visitor.ts`).
 *
 * Kein JavaScript nötig, keine Sitzung: der einzige Zustand ist der Zettel zwischen Passwort
 * und Code (`issueTicket`) oder der auf dem Weg zu einem Anbieter (`oidc/flow.ts`), am Ende steht
 * der Cookie, den HAProxy prüft.
 */

import { both, staticAlternatives, staticButton, staticForm, type Said } from '@/ui/static/page';
import { getClientIP, logAudit } from '../audit';
import type { HaproxyService } from '../haproxy/config';
import { refreshSiteAccess, refreshSiteAccessSoon } from '../haproxy/site-access-refresh';
import { ACCESS_PATHS } from '../haproxy/user-lock';
import { msgid } from '../i18n/translate';
import { enterPortal } from '../portal/visitor';
import { getSettings } from '../settings';
import { clearFailures, failuresBlocked, rateKey, rateLimit, recordFailure } from '../rate-limit';
import { normaliseRecoveryCode } from '../recovery-codes';
import { consumeRecoveryCode, consumeTOTPCode, has2FAEnabled } from '../two-factor';
import { FAILURE_WINDOW_MS, failureKeyFor, loginLocked } from './login-guard';
import { LoginRefused } from './oidc/accounts';
import { auditNewIdentity } from './oidc/surface';
import { loginProviders } from './groups';
import { returnUrl } from './oidc/address';
import { beginLogin, dropSlip, finishLogin, isReturn, signedIn } from './oidc/flow';
import { LOGIN_PROBLEMS } from './oidc/rules';
import { roleOf } from './roles';
import { sameOrigin, startedHere } from './same-origin';
import { renderAccessPage as render, type AccessPage as Page } from './site-page';
import { issueAccess, issueTicket, readTicket, safeReturn } from './site-access';
import { checkCredentials, getUser, recordLogin } from './users';

const WINDOW_MS = 15 * 60 * 1000;
/** Mehr als an der Oberfläche: je Website eine eigene Anmeldung, und ein Büro teilt sich eine Adresse. */
const PER_IP = 30;
const PER_ACCOUNT = 20;
/** Wie am zweiten Schritt der Oberfläche (`/api/auth/2fa/validate`), derselbe Topf. */
const CODES = { burst: 5, burstMs: 5 * 60 * 1000, perDay: 15 } as const;

const label = (key: string): Said => both(key);

async function passwordPage(visitor: Pick<Visitor, 'service' | 'target'>, options: { status?: number; note?: Page['note']; email?: string } = {}): Promise<Response> {
  const providers = await loginProviders();
  const back = visitor.target === '/' ? '' : `&weiter=${encodeURIComponent(visitor.target)}`;
  return render(
    {
      title: msgid('Anmelden'),
      subtitle: visitor.service.portalPage
        ? msgid('Danach ist die Adresse Ihres Anschlusses für eine begrenzte Zeit freigeschaltet.')
        : msgid('Diese Seite ist nur für bestimmte Benutzer.'),
      note: options.note,
      body: staticForm({
        fields: [
          { name: 'email', label: label(msgid('E-Mail')), type: 'email', autocomplete: 'username', value: options.email },
          { name: 'password', label: label(msgid('Passwort')), type: 'password', autocomplete: 'current-password' },
        ],
        submit: label(msgid('Anmelden')),
      }) + staticAlternatives(
        both(msgid('oder')),
        providers.map(({ id, name }) => ({ label: both(msgid('Mit {name} anmelden'), { name }), href: `${ACCESS_PATHS.login}?anbieter=${id}${back}` }))
      ),
    },
    options.status ?? 200
  );
}

function codePage(ticket: string, note?: Page['note'], status = 200): Promise<Response> {
  return render(
    {
      title: msgid('Code eingeben'),
      subtitle: msgid('Der sechsstellige Code aus Ihrer App oder ein Wiederherstellungscode.'),
      note,
      body: staticForm({
        fields: [{ name: 'code', label: label(msgid('Code')), type: 'text', autocomplete: 'one-time-code' }],
        hidden: { ticket },
        submit: label(msgid('Bestätigen')),
      }),
    },
    status
  );
}

export function loggedOutPage(): Promise<Response> {
  return render(
    {
      title: msgid('Abgemeldet'),
      subtitle: msgid('Sie sind auf dieser Website abgemeldet.'),
      body: staticButton(both(msgid('Neu anmelden')), ACCESS_PATHS.login),
    },
    200
  );
}

function deniedPage(portal: boolean): Promise<Response> {
  return render(
    {
      title: msgid('Kein Zugriff'),
      subtitle: portal ? msgid('Für Ihr Konto ist hier nichts freigegeben.') : msgid('Ihr Konto ist für diese Website nicht freigegeben.'),
      body: staticButton(both(msgid('Anderes Konto verwenden')), ACCESS_PATHS.login),
    },
    403
  );
}

interface Visitor {
  request: Request;
  service: HaproxyService;
  host: string;
  ip: string;
  /** Wohin es danach geht, schon geprüft. */
  target: string;
}

/** Wo sich jemand anmeldet, für das Protokoll. */
const placeOf = ({ service, host }: Visitor) => (service.portalPage ? 'Captive Portal' : `Website ${host}`);

/** Bis hierhin war eben jemand noch nicht in der Datei: HAProxy ließe ihn nicht durch. */
function waitPage(target: string): Promise<Response> {
  return render(
    {
      title: msgid('Einen Augenblick'),
      subtitle: msgid('Ihr Zugang wird gerade eingerichtet. Versuchen Sie es in einer Minute noch einmal.'),
      body: staticButton(both(msgid('Erneut versuchen')), target),
    },
    503
  );
}

async function letIntoPortal(visitor: Visitor, user: { id: string; email: string }, provider: string | null): Promise<Response> {
  const entered = await enterPortal(visitor.request, visitor.host, user, provider);
  if (typeof entered === 'object') {
    await recordLogin(user.id);
    return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': entered.cookie, 'Cache-Control': 'no-store' } });
  }
  const audit = { userId: user.id, userEmail: user.email, ip: visitor.ip, action: 'login_failed' } as const;
  if (entered === 'nothing') {
    await logAudit({ ...audit, details: `${placeOf(visitor)}: nichts freigegeben` });
    return deniedPage(true);
  }
  await logAudit({ ...audit, details: `${placeOf(visitor)}: die Adresse ist nicht die des Besuchers` });
  return passwordPage(visitor, {
    status: 403,
    note: { text: msgid('Ihre Adresse ist hier nicht zu erkennen, weil ein weiterer Proxy davor steht. Bitte den Betreiber informieren.'), tone: 'error' },
  });
}

async function letIn(visitor: Visitor, userId: string, email: string, provider: string | null = null): Promise<Response> {
  if (visitor.service.portalPage) return letIntoPortal(visitor, { id: userId, email }, provider);
  let access = await issueAccess(visitor.service, userId, { external: provider !== null });
  if (access && !access.listed) {
    await refreshSiteAccess();
    access = await issueAccess(visitor.service, userId, { external: provider !== null });
  }
  // Der Anbieter hat eben vielleicht andere Gruppen genannt, und das Ziel bekommt sie als Kopfzeile.
  else if (provider !== null && visitor.service.userHeaders) refreshSiteAccessSoon();
  const audit = { userId, userEmail: email, ip: visitor.ip };
  if (!access) {
    await logAudit({ ...audit, action: 'login_failed', details: `${placeOf(visitor)}: nicht freigegeben` });
    return deniedPage(false);
  }
  await recordLogin(userId);
  await logAudit({ ...audit, action: 'login', details: `${placeOf(visitor)}${provider ? `, ${provider}` : ''}` });
  if (!access.listed) {
    const wait = await waitPage(visitor.target);
    wait.headers.append('Set-Cookie', access.cookie);
    return wait;
  }
  return new Response(null, {
    status: 303,
    headers: { Location: visitor.target, 'Set-Cookie': access.cookie, 'Cache-Control': 'no-store' },
  });
}

const TOO_MANY = { text: msgid('Zu viele Versuche. Bitte warten Sie 15 Minuten.'), tone: 'warning' } as const;

async function passwordStep(visitor: Visitor, email: string, password: string): Promise<Response> {
  const account = email.trim().toLowerCase().slice(0, 254);
  const failureKey = failureKeyFor(account);
  const blocked =
    (visitor.ip !== 'unknown' && !rateLimit(`site-login:${rateKey(visitor.ip)}`, PER_IP, WINDOW_MS).success) ||
    (await loginLocked(account)) ||
    !rateLimit(`site-login-account:${account}`, PER_ACCOUNT, WINDOW_MS).success;
  if (blocked) return passwordPage(visitor, { status: 429, note: TOO_MANY, email: account });

  const user = account && password ? await checkCredentials(account, password) : null;
  if (!user) {
    recordFailure(failureKey);
    await logAudit({ userId: '', userEmail: account, action: 'login_failed', ip: visitor.ip, details: `${placeOf(visitor)}: ungültige Anmeldedaten` });
    return passwordPage(visitor, {
      status: 401,
      note: { text: msgid('E-Mail oder Passwort stimmt nicht.'), tone: 'error' },
      email: account,
    });
  }
  clearFailures(failureKey);
  if ((await roleOf(user.$id)) === 'blocked') return refusedPage(visitor, new LoginRefused('gesperrt', 'Konto gesperrt'), user);
  if (await has2FAEnabled(user.$id)) return codePage(issueTicket(user.$id, visitor.service.id));
  return letIn(visitor, user.$id, user.email);
}

async function codeStep(visitor: Visitor, ticket: string, given: string): Promise<Response> {
  const userId = readTicket(ticket, visitor.service.id);
  const user = userId ? await getUser(userId) : null;
  if (!user) {
    return passwordPage(visitor, { status: 401, note: { text: msgid('Die Anmeldung ist abgelaufen. Bitte noch einmal.'), tone: 'warning' } });
  }
  const failureKey = `2fa-failures:${user.$id}`;
  if (
    !rateLimit(`2fa:${user.$id}`, CODES.burst, CODES.burstMs).success ||
    failuresBlocked(failureKey, CODES.perDay, FAILURE_WINDOW_MS).blocked
  ) {
    return codePage(ticket, TOO_MANY, 429);
  }

  const code = given.replace(/\s+/g, '');
  const recovery = !/^\d{6}$/.test(code) && Boolean(normaliseRecoveryCode(code));
  const outcome = recovery
    ? (await consumeRecoveryCode(user.$id, code)) ? 'ok' : 'wrong'
    : await consumeTOTPCode(user.$id, code);
  if (outcome === 'used') {
    return codePage(ticket, { text: msgid('Dieser Code wurde schon benutzt. Bitte warten Sie auf den nächsten.'), tone: 'warning' }, 401);
  }
  if (outcome !== 'ok') {
    recordFailure(failureKey);
    await logAudit({ userId: user.$id, userEmail: user.email, action: '2fa_failed', ip: visitor.ip, details: placeOf(visitor) });
    return codePage(ticket, { text: msgid('Der Code stimmt nicht.'), tone: 'error' }, 401);
  }
  clearFailures(failureKey);
  if (recovery) {
    await logAudit({ userId: user.$id, userEmail: user.email, action: '2fa_recovery_code_used', ip: visitor.ip, details: placeOf(visitor) });
  }
  return letIn(visitor, user.$id, user.email);
}

async function refusedPage(visitor: Visitor, { problem, detail }: LoginRefused, user?: { $id: string; email: string }): Promise<Response> {
  await logAudit({ userId: user?.$id ?? '', userEmail: user?.email ?? 'unbekannt', action: 'login_failed', ip: visitor.ip, details: `${placeOf(visitor)}: ${detail}` });
  return passwordPage(visitor, { status: 403, note: { text: LOGIN_PROBLEMS[problem], tone: problem === 'abgebrochen' || problem === 'abgelaufen' ? 'warning' : 'error' } });
}

/**
 * Hin zum Anbieter und zurück. Gezählt wird je Adresse wie beim Passwort: jeder Versuch kostet einen
 * Abruf beim Anbieter, und die Seite steht offen im Netz.
 */
async function externalLogin(request: Request, visitor: Visitor, provider: string | null): Promise<Response> {
  if (visitor.ip !== 'unknown' && !rateLimit(`site-oidc:${rateKey(visitor.ip)}`, PER_IP * 2, WINDOW_MS).success) {
    return passwordPage(visitor, { status: 429, note: TOO_MANY });
  }
  const settings = await getSettings();
  const redirectUri = returnUrl(settings, settings.oidcReturnHost);
  const url = new URL(request.url);
  let response: Response;
  try {
    if (!redirectUri) throw new LoginRefused('anbieter', 'Strix hat keine Adresse, zu der ein Anbieter zurückschicken kann');
    if (provider !== null) {
      const { location, cookie } = await beginLogin({ provider, purpose: 'site', host: visitor.host, target: visitor.target }, redirectUri).catch((err: unknown) => {
        throw err instanceof LoginRefused ? err : new LoginRefused('anbieter', err instanceof Error ? err.message : String(err));
      });
      return new Response(null, { status: 303, headers: { Location: location, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
    }
    const finished = await finishLogin(request, visitor.host, redirectUri);
    const { user, outcome } = await signedIn(finished);
    const returned = { ...visitor, target: finished.attempt.target };
    if (outcome !== 'known') await auditNewIdentity(user, finished.provider.name, outcome, visitor.ip);
    // Den zweiten Faktor verlangt der Anbieter, nicht Strix.
    response =
      (await roleOf(user.$id)) === 'blocked'
        ? await refusedPage(returned, new LoginRefused('gesperrt', 'Konto gesperrt'), user)
        : await letIn(returned, user.$id, user.email, finished.provider.name);
  } catch (err) {
    if (!(err instanceof LoginRefused)) throw err;
    response = await refusedPage(visitor, err);
  }
  const drop = dropSlip(url);
  if (drop) response.headers.append('Set-Cookie', drop);
  return response;
}

const visitorOf = (request: Request, service: HaproxyService, host: string): Visitor => ({
  request,
  service,
  host: host.toLowerCase(),
  ip: getClientIP(request),
  target: safeReturn(new URL(request.url).searchParams.get('weiter')),
});

/** Die Seite unter `ACCESS_PATHS.login`, gelesen: das Formular, oder ein Schritt der Anmeldung über einen Anbieter. */
export async function showSiteLogin(request: Request, service: HaproxyService, host: string): Promise<Response> {
  const url = new URL(request.url);
  const visitor = visitorOf(request, service, host);
  const provider = url.searchParams.get('anbieter');
  // Eine fremde Seite könnte sonst den Anschluss freischalten: wer beim Anbieter noch angemeldet ist, sieht dabei nichts.
  if (provider !== null && service.portalPage && !startedHere(request)) return passwordPage(visitor);
  if (provider !== null || isReturn(url)) return externalLogin(request, visitor, provider);
  return passwordPage(visitor);
}

/** E-Mail, Passwort, Code und Zettel zusammen brauchen einen Bruchteil davon. */
const MAX_FORM_BYTES = 16 * 1024;

/**
 * Das Formular lesen, höchstens `MAX_FORM_BYTES`. `null`: zu groß oder keins. Den Pfad erreicht jeder
 * ohne Anmeldung, und `request.formData()` nähme beliebig viel in den Speicher. Die Kopfzeile allein
 * reicht nicht: sie darf fehlen.
 */
async function readForm(request: Request): Promise<FormData | null> {
  if (!request.body || Number(request.headers.get('content-length') ?? 0) > MAX_FORM_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FORM_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const type = request.headers.get('content-type') ?? '';
  return new Response(Buffer.concat(chunks), { headers: { 'Content-Type': type } }).formData();
}

/** Das abgeschickte Formular, für beide Schritte. */
export async function submitSiteLogin(request: Request, service: HaproxyService, host: string): Promise<Response> {
  const visitor = visitorOf(request, service, host);
  if (!sameOrigin(request, host)) return passwordPage(visitor, { status: 403 });
  const form = await readForm(request).catch(() => null);
  if (!form) return passwordPage(visitor, { status: 400 });
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.slice(0, 2000) : '';
  };
  const ticket = field('ticket');
  return ticket ? codeStep(visitor, ticket, field('code')) : passwordStep(visitor, field('email'), field('password'));
}
