/**
 * Die Regeln der Anmeldung über einen fremden Anbieter (OIDC): welche Anbieter Strix kennt, was in
 * einem Eintrag stehen darf, was die Gruppen eines Kontos heißen und wer hereinkommt.
 *
 * Rein, ohne Datenbank und ohne Netz: Oberfläche und Server nehmen dieselben Regeln.
 * Der Ablauf einer Anmeldung steht in `flow.ts`, das Konto dazu in `accounts.ts`.
 */

import { ACCESS_LEVELS, type AccessLevel, type UserRole } from '../../access';
import { msg, msgid, type Message } from '../../i18n/translate';

/** Die eine Adresse, die beim Anbieter steht, gleich für welche Website die Anmeldung gilt. */
export const RETURN_PATH = '/.strix/rueckkehr';

export const PROVIDER_KINDS = ['entra', 'google', 'authentik', 'keycloak', 'other'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export interface ProviderKindInfo {
  label: string;
  /** Wie die Adresse aussieht. Bei Google steht sie fest. */
  issuer: string;
  /** Unter welchem Namen der Anbieter die Gruppen schickt. `null`: er schickt keine. */
  groupsClaim: string | null;
  /** Was beim Anbieter zu tun ist, je Eintrag ein Schritt. */
  steps: string[];
}

export const PROVIDER_KIND_INFO: Record<ProviderKind, ProviderKindInfo> = {
  entra: {
    label: 'Microsoft Entra ID',
    issuer: 'https://login.microsoftonline.com/<tenant-id>/v2.0',
    groupsClaim: 'groups',
    steps: [
      msgid('Im Entra Admin Center unter „App-Registrierungen“ eine neue Registrierung anlegen, nur für Konten in diesem Verzeichnis.'),
      msgid('Als Umleitungs-URI „Web“ wählen und die Adresse von hier eintragen.'),
      msgid('Unter „Zertifikate und Geheimnisse“ einen geheimen Clientschlüssel anlegen und seinen Wert kopieren.'),
      msgid('Für Gruppen: unter „Tokenkonfiguration“ den Gruppenanspruch hinzufügen, am besten nur für zugewiesene Gruppen. Entra schickt Gruppen als Objekt-ID.'),
    ],
  },
  google: {
    label: 'Google',
    issuer: 'https://accounts.google.com',
    groupsClaim: null,
    steps: [
      msgid('In der Google Cloud Console unter „APIs und Dienste“ eine OAuth-Client-ID vom Typ „Webanwendung“ anlegen.'),
      msgid('Die Adresse von hier als autorisierte Weiterleitungs-URI eintragen.'),
      msgid('Google schickt keine Gruppen. Begrenzen Sie neue Konten auf Ihre Mail-Domain.'),
    ],
  },
  authentik: {
    label: 'Authentik',
    issuer: 'https://auth.example.org/application/o/strix/',
    groupsClaim: 'groups',
    steps: [
      msgid('Unter „Anwendungen“ eine Anwendung mit einem Anbieter vom Typ OAuth2/OpenID anlegen, Client-Typ „Vertraulich“.'),
      msgid('Die Adresse von hier als Weiterleitungs-URI eintragen, genauer Vergleich.'),
      msgid('Einen Signaturschlüssel auswählen. Gruppen schickt Authentik mit dem Bereich „profile“ von selbst.'),
    ],
  },
  keycloak: {
    label: 'Keycloak',
    issuer: 'https://sso.example.org/realms/<realm>',
    groupsClaim: 'groups',
    steps: [
      msgid('Im Realm einen Client vom Typ OpenID Connect anlegen und „Client authentication“ einschalten.'),
      msgid('Die Adresse von hier unter „Valid redirect URIs“ eintragen.'),
      msgid('Für Gruppen: am Client einen Mapper „Group Membership“ mit dem Namen groups anlegen, „Full group path“ aus.'),
    ],
  },
  other: {
    label: msgid('Anderer Anbieter'),
    issuer: 'https://login.example.org',
    groupsClaim: 'groups',
    steps: [
      msgid('Beim Anbieter eine Anwendung für OpenID Connect mit Client-Secret anlegen (Authorization Code).'),
      msgid('Die Adresse von hier als Weiterleitungs-URI eintragen.'),
    ],
  },
};

export const PROVIDER_NAME_MAX = 60;
export const MAX_PROVIDERS = 20;
export const GROUP_NAME_MAX = 60;
export const MAX_GROUPS = 200;
const MAX_LIST = 100;
const MAX_VALUE = 200;

/** Ein Eintrag ohne sein Secret: so sieht ihn die Oberfläche, und so prüfen ihn diese Regeln. */
export interface ProviderSettings {
  name: string;
  kind: ProviderKind;
  /** Der Aussteller, wie er im Token steht. Darunter liegt `/.well-known/openid-configuration`. */
  issuer: string;
  clientId: string;
  enabled: boolean;
  /** Wer sich zum ersten Mal anmeldet, bekommt ein Konto. */
  autoCreate: boolean;
  /** Nur Adressen dieser Mail-Domains. Leer: alle. */
  allowedDomains: string[];
  /** Nur, wer eine dieser Gruppen mitbringt (Wert aus dem Token). Leer: alle. */
  allowedGroups: string[];
  /** Der Name der Angabe im Token, auch mit Punkten (`realm_access.roles`). Leer: keine Gruppen. */
  groupsClaim: string;
}

const lines = (values: readonly unknown[]) => [...new Set(values.map((value) => String(value).trim()).filter(Boolean))];
const oneLine = (value: string, max: number) => value.length <= max && !/\p{Cc}/u.test(value);

/** Die Adresse, wie jemand sie kopiert: mit oder ohne `/.well-known/openid-configuration`. */
export function normalizeIssuer(value: string): string {
  return value.trim().replace(/\/?\.well-known\/openid-configuration\/?$/, '');
}

/** Form einer Eingabe. Geprüft wird danach, `validateProvider`. */
export function readProviderSettings(body: Record<string, unknown>, before: ProviderSettings | null): ProviderSettings {
  const text = (key: 'name' | 'clientId' | 'groupsClaim', fallback: string) => (typeof body[key] === 'string' ? body[key].trim() : fallback);
  const flag = (key: 'enabled' | 'autoCreate', fallback: boolean) => (typeof body[key] === 'boolean' ? body[key] : fallback);
  const list = (key: 'allowedDomains' | 'allowedGroups') => (Array.isArray(body[key]) ? lines(body[key]) : (before?.[key] ?? []));
  const kind = (PROVIDER_KINDS as readonly unknown[]).includes(body.kind) ? (body.kind as ProviderKind) : (before?.kind ?? 'other');
  return {
    name: text('name', before?.name ?? ''),
    kind,
    issuer: typeof body.issuer === 'string' ? normalizeIssuer(body.issuer) : (before?.issuer ?? ''),
    clientId: text('clientId', before?.clientId ?? ''),
    enabled: flag('enabled', before?.enabled ?? true),
    autoCreate: flag('autoCreate', before?.autoCreate ?? false),
    allowedDomains: lines(list('allowedDomains').map((domain) => domain.toLowerCase().replace(/^@/, ''))),
    allowedGroups: list('allowedGroups'),
    groupsClaim: text('groupsClaim', before?.groupsClaim ?? PROVIDER_KIND_INFO[kind].groupsClaim ?? ''),
  };
}

export function validateIssuer(issuer: string): Message | null {
  if (/[<>{}]/.test(issuer)) return msg('In der Adresse steht noch ein Platzhalter. Setzen Sie Ihren eigenen Wert ein.');
  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    return msg('Die Adresse des Anbieters ist keine gültige Adresse.');
  }
  if (url.protocol !== 'https:') return msg('Die Adresse des Anbieters beginnt mit https://.');
  if (url.username || url.password || url.search || url.hash) return msg('Die Adresse des Anbieters besteht nur aus Domain und Pfad.');
  // Dort steht im Token ein anderer Aussteller als in der Adresse, und jedes fremde Verzeichnis käme herein.
  if (url.hostname === 'login.microsoftonline.com' && /^\/(common|organizations|consumers)\b/.test(url.pathname)) {
    return msg('Tragen Sie die Kennung Ihres Verzeichnisses (Tenant-ID) ein. Mit „common“ käme jedes Microsoft-Konto herein.');
  }
  return null;
}

export function validateProvider(input: ProviderSettings): Message | null {
  if (!input.name || !oneLine(input.name, PROVIDER_NAME_MAX)) return msg('Der Name des Anbieters fehlt oder ist zu lang.');
  const issuer = validateIssuer(input.issuer);
  if (issuer) return issuer;
  if (!input.clientId || !oneLine(input.clientId, 500)) return msg('Die Client-ID fehlt.');
  if (input.allowedDomains.length > MAX_LIST || input.allowedGroups.length > MAX_LIST) {
    return msg('Mehr als {max} Einträge gehen nicht.', { max: MAX_LIST });
  }
  const domain = input.allowedDomains.find((entry) => !/^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(entry));
  if (domain) return msg('„{domain}“ ist keine Mail-Domain. Erwartet wird zum Beispiel example.org.', { domain });
  if (!oneLine(input.groupsClaim, MAX_VALUE) || input.allowedGroups.some((group) => !oneLine(group, MAX_VALUE))) {
    return msg('Der Name einer Gruppe ist zu lang.');
  }
  if (input.allowedGroups.length > 0 && !input.groupsClaim) return msg('Ohne die Angabe mit den Gruppen lässt sich nicht nach Gruppen begrenzen.');
  // Google meldet jeden an, der ein Google-Konto hat.
  if (input.autoCreate && input.kind === 'google' && input.allowedDomains.length === 0) {
    return msg('Bei Google bekäme jeder mit einem Google-Konto ein Konto in Strix. Tragen Sie Ihre Mail-Domain ein.');
  }
  return null;
}

/* ── Was der Anbieter über jemanden sagt ── */

export interface Identity {
  /** `sub`: ändert sich nie, anders als Name und Adresse. */
  subject: string;
  email: string;
  /** Ob der Anbieter sagt, dass die Adresse der Person gehört. Entra sagt es nicht. */
  emailVerified: boolean;
  name: string;
  /** `null`: der Anbieter hat keine Auskunft gegeben. Das ist nicht „keine Gruppe“. */
  groups: string[] | null;
}

type Claims = Record<string, unknown>;

/** Erst der Name, wie er dasteht: manche Anbieter schicken eine Adresse mit Punkten als Namen. */
function claimAt(claims: Claims, name: string): unknown {
  if (name in claims) return claims[name];
  return name.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Claims)[key] : undefined), claims);
}

export function groupsFrom(claims: Claims, name: string): string[] | null {
  if (!name) return null;
  const value = claimAt(claims, name);
  // Zu viele Gruppen schickt Entra nicht mit, sondern nennt nur, wo sie stehen.
  if (value === undefined) return claims._claim_names || claims.hasgroups === true ? null : [];
  const list = Array.isArray(value) ? value : [value];
  return lines(list.filter((entry) => typeof entry === 'string' || typeof entry === 'number')).slice(0, 2000);
}

export function identityFrom(claims: Claims, groupsClaim: string): Identity {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  // Entra schickt `email` nur mit gepflegtem Postfach, den Anmeldenamen immer.
  const login = text(claims.preferred_username);
  const email = (text(claims.email) || (login.includes('@') ? login : '')).toLowerCase();
  const name = text(claims.name) || [text(claims.given_name), text(claims.family_name)].filter(Boolean).join(' ') || login;
  return {
    subject: text(claims.sub),
    email,
    emailVerified: Boolean(claims.email) && (claims.email_verified === true || claims.email_verified === 'true'),
    name: (name || email).slice(0, 100),
    groups: groupsFrom(claims, groupsClaim),
  };
}

/** Ob die Adresse dieser Person gehört. Bei Entra vergibt sie das eigene Verzeichnis und sagt es nicht dazu. */
export const ownsAddress = (kind: ProviderSettings['kind'], identity: Pick<Identity, 'emailVerified'>): boolean => identity.emailVerified || kind === 'entra';

/**
 * Warum sich jemand nicht anmelden darf, `null`: er darf. Gilt bei jeder Anmeldung und nicht nur der
 * ersten: wer beim Anbieter aus der Gruppe fliegt, kommt beim nächsten Mal nicht mehr herein.
 *
 * Eine Mail-Domain zählt nur, wenn der Anbieter die Adresse bestätigt: wo sich jeder selbst anmelden
 * kann, trüge sonst jeder die passende ein.
 */
export function refusedBy(provider: Pick<ProviderSettings, 'kind' | 'allowedDomains' | 'allowedGroups'>, identity: Identity): 'domain' | 'unverified' | 'group' | 'groups_unknown' | null {
  if (provider.allowedDomains.length > 0) {
    if (!provider.allowedDomains.includes(identity.email.split('@')[1] ?? '')) return 'domain';
    if (!ownsAddress(provider.kind, identity)) return 'unverified';
  }
  if (provider.allowedGroups.length > 0) {
    if (identity.groups === null) return 'groups_unknown';
    if (!identity.groups.some((group) => provider.allowedGroups.includes(group))) return 'group';
  }
  return null;
}

/* ── Benutzergruppen ── */

/** Eine Gruppe beim Anbieter, deren Mitglieder zur Benutzergruppe gehören. */
export interface GroupClaim {
  provider: string;
  value: string;
}

export interface UserGroupData {
  name: string;
  /** Was die Mitglieder in Strix dürfen, zusätzlich zu ihrer eigenen Rolle. `null`: nichts weiter. */
  role: AccessLevel | null;
  /** Von Hand zugeordnete Konten. */
  members: string[];
  claims: GroupClaim[];
}

export function readGroup(body: Record<string, unknown>, before: UserGroupData | null): UserGroupData {
  const claims = Array.isArray(body.claims)
    ? body.claims.flatMap((entry) => {
        const { provider, value } = (entry ?? {}) as Partial<Record<keyof GroupClaim, unknown>>;
        return typeof provider === 'string' && typeof value === 'string' && value.trim() ? [{ provider, value: value.trim() }] : [];
      })
    : (before?.claims ?? []);
  return {
    name: typeof body.name === 'string' ? body.name.trim() : (before?.name ?? ''),
    role: body.role === undefined ? (before?.role ?? null) : (ACCESS_LEVELS as readonly unknown[]).includes(body.role) ? (body.role as AccessLevel) : null,
    members: Array.isArray(body.members) ? lines(body.members) : (before?.members ?? []),
    claims: claims.filter((claim, index) => claims.findIndex((other) => other.provider === claim.provider && other.value === claim.value) === index),
  };
}

export function validateGroup(group: UserGroupData): Message | null {
  if (!group.name || !oneLine(group.name, GROUP_NAME_MAX)) return msg('Der Name der Benutzergruppe fehlt oder ist zu lang.');
  // Er geht als Kopfzeile an Ziele, dort trennt das Komma die Gruppen.
  if (group.name.includes(',')) return msg('Der Name einer Benutzergruppe darf kein Komma enthalten.');
  if (group.claims.length > MAX_LIST || group.claims.some((claim) => !oneLine(claim.value, MAX_VALUE))) {
    return msg('Mehr als {max} Einträge gehen nicht.', { max: MAX_LIST });
  }
  return null;
}

/** Ob danach jemand alles darf, der es vorher durch diese Gruppe nicht durfte. */
export function widensToAll(before: UserGroupData, next: UserGroupData): boolean {
  if (next.role !== 'all') return false;
  if (before.role !== 'all') return true;
  return (
    next.members.some((id) => !before.members.includes(id)) ||
    next.claims.some((claim) => !before.claims.some((old) => old.provider === claim.provider && old.value === claim.value))
  );
}

/** Was von einem Konto bei einem Anbieter bekannt ist: die Gruppen seiner letzten Anmeldung. */
export interface KnownIdentity {
  provider: string;
  userId: string;
  groups: string[] | null;
}

/** Die Benutzergruppen, zu denen ein Konto gehört. `identities`: nur die dieses Kontos, bei eingeschalteten Anbietern. */
export function groupsOf<T extends Pick<UserGroupData, 'members' | 'claims'>>(userId: string, groups: readonly T[], identities: readonly KnownIdentity[]): T[] {
  return groups.filter(
    (group) =>
      group.members.includes(userId) ||
      group.claims.some((claim) => identities.some((identity) => identity.provider === claim.provider && identity.groups?.includes(claim.value)))
  );
}

const STRENGTH: readonly UserRole[] = ['website', ...ACCESS_LEVELS];

/** Die eigene Rolle oder die einer Benutzergruppe: es gilt, was mehr erlaubt. */
export function strongestRole(own: UserRole, groups: readonly Pick<UserGroupData, 'role'>[]): UserRole {
  return groups.reduce<UserRole>((best, { role }) => (role && STRENGTH.indexOf(role) > STRENGTH.indexOf(best) ? role : best), own);
}

/* ── Warum eine Anmeldung nicht geklappt hat ── */

/**
 * Als Kennung in der Adresse, nicht als Text: sonst ließe sich jemandem ein beliebiger Satz auf die
 * Anmeldeseite legen.
 */
export const LOGIN_PROBLEMS = {
  abgebrochen: msgid('Die Anmeldung wurde beim Anbieter abgebrochen.'),
  abgelaufen: msgid('Die Anmeldung ist abgelaufen. Bitte noch einmal.'),
  anbieter: msgid('Der Anbieter antwortet nicht oder hat die Anmeldung abgelehnt. Mit Passwort geht es weiter.'),
  kein_konto: msgid('Für Sie gibt es in Strix noch kein Konto. Wer Strix verwaltet, kann eines anlegen.'),
  nicht_zugelassen: msgid('Ihr Konto beim Anbieter ist für diese Anmeldung nicht zugelassen.'),
  konto_vorhanden: msgid('Für Ihre Adresse gibt es schon ein Konto. Melden Sie sich mit Passwort an und verbinden Sie den Anbieter unter „Konto“.'),
  gesperrt: msgid('Dieses Konto ist gesperrt.'),
  nur_websites: msgid('Dieses Konto ist nur für Websites da. Melden Sie sich direkt auf der Website an.'),
  ohne_adresse: msgid('Der Anbieter hat keine E-Mail-Adresse mitgeschickt. Ohne sie gibt es kein Konto.'),
  unbestaetigt: msgid('Der Anbieter bestätigt Ihre E-Mail-Adresse nicht. Bestätigen Sie sie dort oder lassen Sie sich ein Konto anlegen.'),
  folgeknoten: msgid('Neue Konten entstehen am Hauptknoten. Melden Sie sich dort einmal an.'),
  schon_verbunden: msgid('Dieses Konto beim Anbieter ist schon mit einem anderen Benutzer verbunden.'),
} as const;

export type LoginProblem = keyof typeof LOGIN_PROBLEMS;

export function isLoginProblem(value: unknown): value is LoginProblem {
  return typeof value === 'string' && Object.hasOwn(LOGIN_PROBLEMS, value);
}
