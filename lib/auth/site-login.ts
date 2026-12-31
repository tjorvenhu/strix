/**
 * Die Seiten der Anmeldung vor einer Website und was sie prüfen. Sie erscheinen unter der
 * Domain der Website (`ACCESS_PATHS`), im Aussehen der übrigen Seiten für Besucher.
 *
 * Kein JavaScript nötig, keine Sitzung: der einzige Zustand ist der Zettel zwischen Passwort
 * und Code (`issueTicket`), am Ende steht der Cookie, den HAProxy prüft.
 */

import { both, renderStaticPage, staticButton, staticForm, staticNote, type Said } from '@/ui/static/page';
import { getClientIP, logAudit } from '../audit';
import { activeBrand } from '../haproxy/page-brand';
import { loadPageDesign } from '../haproxy/page-design-store';
import { builtInDesign } from '../haproxy/page-design';
import { pageTheme } from '../haproxy/page-theme';
import type { HaproxyService } from '../haproxy/config';
import { ACCESS_PATHS } from '../haproxy/user-lock';
import { msgid } from '../i18n/translate';
import { clearFailures, failuresBlocked, rateKey, rateLimit, recordFailure } from '../rate-limit';
import { normaliseRecoveryCode } from '../recovery-codes';
import { consumeRecoveryCode, consumeTOTPCode, has2FAEnabled } from '../two-factor';
import { FAILURE_WINDOW_MS, failureKeyFor, loginLocked } from './login-guard';
import { issueAccess, issueTicket, readTicket, safeReturn } from './site-access';
import { checkCredentials, getUser, recordLogin } from './users';

const WINDOW_MS = 15 * 60 * 1000;
/** Mehr als an der Oberfläche: je Website eine eigene Anmeldung, und ein Büro teilt sich eine Adresse. */
const PER_IP = 30;
const PER_ACCOUNT = 20;
/** Wie am zweiten Schritt der Oberfläche (`/api/auth/2fa/validate`), derselbe Topf. */
const CODES = { burst: 5, burstMs: 5 * 60 * 1000, perDay: 15 } as const;

const PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } as const;

type Tone = 'error' | 'warning' | 'info';

interface Page {
  title: string;
  subtitle: string;
  note?: { text: string; tone: Tone };
  body: string;
}

async function render(page: Page, status: number): Promise<Response> {
  const stored = await loadPageDesign();
  const html = renderStaticPage(
    {
      locale: builtInDesign(stored).locale,
      title: both(page.title),
      subtitle: both(page.subtitle),
      body: (page.note ? staticNote(both(page.note.text), page.note.tone) : '') + page.body,
    },
    pageTheme(stored, activeBrand())
  );
  return new Response(html, { status, headers: PAGE_HEADERS });
}

const label = (key: string): Said => both(key);

export function passwordPage(options: { status?: number; note?: Page['note']; email?: string } = {}): Promise<Response> {
  return render(
    {
      title: msgid('Anmelden'),
      subtitle: msgid('Diese Seite ist nur für bestimmte Benutzer.'),
      note: options.note,
      body: staticForm({
        fields: [
          { name: 'email', label: label(msgid('E-Mail')), type: 'email', autocomplete: 'username', value: options.email },
          { name: 'password', label: label(msgid('Passwort')), type: 'password', autocomplete: 'current-password' },
        ],
        submit: label(msgid('Anmelden')),
      }),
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

function deniedPage(): Promise<Response> {
  return render(
    {
      title: msgid('Kein Zugriff'),
      subtitle: msgid('Ihr Konto ist für diese Website nicht freigegeben.'),
      body: staticButton(both(msgid('Anderes Konto verwenden')), ACCESS_PATHS.login),
    },
    403
  );
}

/**
 * Ob das Formular von dieser Website selbst kommt. Ohne die Prüfung könnte eine fremde Seite
 * jemanden unter einem Konto anmelden, das ihr gehört.
 */
function sameOrigin(request: Request, host: string): boolean {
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

interface Visitor {
  service: HaproxyService;
  host: string;
  ip: string;
  /** Wohin es danach geht, schon geprüft. */
  target: string;
}

async function letIn(visitor: Visitor, userId: string, email: string): Promise<Response> {
  const cookie = await issueAccess(visitor.service, userId);
  const audit = { userId, userEmail: email, ip: visitor.ip };
  if (!cookie) {
    await logAudit({ ...audit, action: 'login_failed', details: `Website ${visitor.host}: nicht freigegeben` });
    return deniedPage();
  }
  await recordLogin(userId);
  await logAudit({ ...audit, action: 'login', details: `Website ${visitor.host}` });
  return new Response(null, {
    status: 303,
    headers: { Location: visitor.target, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' },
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
  if (blocked) return passwordPage({ status: 429, note: TOO_MANY, email: account });

  const user = account && password ? await checkCredentials(account, password) : null;
  if (!user) {
    recordFailure(failureKey);
    await logAudit({ userId: '', userEmail: account, action: 'login_failed', ip: visitor.ip, details: `Website ${visitor.host}: ungültige Anmeldedaten` });
    return passwordPage({
      status: 401,
      note: { text: msgid('E-Mail oder Passwort stimmt nicht.'), tone: 'error' },
      email: account,
    });
  }
  clearFailures(failureKey);
  if (await has2FAEnabled(user.$id)) return codePage(issueTicket(user.$id, visitor.service.id));
  return letIn(visitor, user.$id, user.email);
}

async function codeStep(visitor: Visitor, ticket: string, given: string): Promise<Response> {
  const userId = readTicket(ticket, visitor.service.id);
  const user = userId ? await getUser(userId) : null;
  if (!user) {
    return passwordPage({ status: 401, note: { text: msgid('Die Anmeldung ist abgelaufen. Bitte noch einmal.'), tone: 'warning' } });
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
    await logAudit({ userId: user.$id, userEmail: user.email, action: '2fa_failed', ip: visitor.ip, details: `Website ${visitor.host}` });
    return codePage(ticket, { text: msgid('Der Code stimmt nicht.'), tone: 'error' }, 401);
  }
  clearFailures(failureKey);
  if (recovery) {
    await logAudit({ userId: user.$id, userEmail: user.email, action: '2fa_recovery_code_used', ip: visitor.ip, details: `Website ${visitor.host}` });
  }
  return letIn(visitor, user.$id, user.email);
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
  if (!sameOrigin(request, host)) return passwordPage({ status: 403 });
  const form = await readForm(request).catch(() => null);
  if (!form) return passwordPage({ status: 400 });
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.slice(0, 2000) : '';
  };
  const visitor: Visitor = {
    service,
    host,
    ip: getClientIP(request),
    target: safeReturn(new URL(request.url).searchParams.get('weiter')),
  };
  const ticket = field('ticket');
  return ticket ? codeStep(visitor, ticket, field('code')) : passwordStep(visitor, field('email'), field('password'));
}
