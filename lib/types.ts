import type { StatRates } from './haproxy/stats-parse';
import type { AccessLevel, UserRole } from './access';
import type { DnsProviderId } from './dns/zones';
import type { KnownIdentity, ProviderSettings, UserGroupData } from './auth/oidc/rules';
import type { EnterpriseFeature } from './enterprise-features';
import type { ExperimentalFeature } from './haproxy/experimental-features';
import type { BundleRelation } from './updates/bundle';

export interface DbDoc {
  $id: string;
  $createdAt: string;
  $updatedAt: string;
}

/* ── Sitzung ── */
export interface SessionData {
  userId: string;
  email: string;
  name: string;
  /** `false` nur, solange ein eingerichteter zweiter Faktor noch nicht gezeigt wurde. */
  twoFactorVerified: boolean;
  csrfToken: string;
  /** Was das Konto in der Oberfläche darf. */
  access: AccessLevel;
  /**
   * Gesetzt heißt: das Konto hat kein Passwort und meldet sich über diesen Anbieter an. Wo sonst das eigene
   * Passwort gefragt wird, zählt eine frische Anmeldung. Nur in `/api/auth/me`.
   */
  signsInWith?: string | null;
  /** Die gewählte Sprache der Oberfläche, `null` ohne Wahl. Nur in `/api/auth/me`. */
  locale?: 'de' | 'en' | null;
  /** Die eingetragene Adresse von Strix (Protokoll und Host), `null` ohne. Nur in `/api/auth/me`. */
  publicOrigin?: string | null;
  /** Was diese Installation mitbringt. Nur in `/api/auth/me`. */
  /** `replica`: dieser Knoten ist ein Folgeknoten, der Proxy wird am Hauptknoten geändert (`lib/sync/`). */
  /** Aus „Enterprise-Funktionen“: eingeschaltet oder schon eingerichtet (`lib/enterprise.ts`). `experimental`: mindestens eine davon. */
  features?: { replica?: boolean; experimental?: boolean } & Partial<Record<EnterpriseFeature | ExperimentalFeature, boolean>>;
}

/* ── Konten ──
 *
 * Konten, Passwörter, Sitzungen und Passkeys gehören dem Anmeldedienst
 * (`lib/auth`) und liegen in dessen Tabellen (`auth_*`, siehe `lib/db/auth-tables.ts`). Hier steht nur,
 * was Strix daneben je Konto hält.
 */

/** Der zweite Faktor (TOTP) eines Kontos. Freiwillig, also oft gar keine Zeile. */
export interface TwoFactorConfig extends DbDoc {
  userId: string;
  /** Verschlüsselt (`lib/crypto.ts`). */
  secret: string;
  /** `false`, solange die Einrichtung begonnen, der erste Code aber noch nicht gezeigt ist. */
  enabled: boolean;
  /**
   * Die noch nicht benutzten Wiederherstellungscodes, als HMAC (`lib/recovery-codes.ts`).
   * Fehlt bei Konten, deren zweiter Faktor vor den Codes eingerichtet wurde.
   */
  recoveryCodes?: string[];
  /** Wann die gültigen Codes erzeugt wurden (ISO). */
  recoveryCodesCreatedAt?: string | null;
  /**
   * Der Zeitschritt des zuletzt angenommenen Codes aus der App. Ein Code, der
   * nicht neuer ist, gilt nicht noch einmal (`consumeTOTPCode`).
   */
  lastTotpStep?: number | null;
}

/** Eine Zeile je Konto, Kennung ist die des Kontos. */
export interface UserState extends DbDoc {
  lastLoginAt: string | null;
  /** Die Sprache der Oberfläche. Fehlt sie, gilt der Browser (`lib/i18n/locale.ts`). */
  locale?: 'de' | 'en' | null;
  /** Wann das Fenster „Konto absichern“ weggeklickt wurde. Danach kommt es nicht wieder. */
  securityPromptDismissedAt?: string | null;
}

/** Kennung ist die des Kontos. Wer alles darf und nie gesperrt war, hat keine Zeile. */
export interface UserRoleRow extends DbDoc {
  role: UserRole;
  /** Gesperrt: keine Anmeldung, weder an der Oberfläche noch vor einer Website. */
  blocked?: boolean;
  /** Neu mit jeder Sperre und danach geblieben: Cookies von davor gelten nicht wieder. Fehlt ohne Sperre. */
  blockMark?: string | null;
}

/** Ein Anbieter für die Anmeldung über OIDC (`lib/auth/oidc/`). */
export interface IdentityProvider extends DbDoc, ProviderSettings {
  /** Verschlüsselt (`lib/crypto.ts`). */
  clientSecret: string;
}

/** Ein Konto bei einem Anbieter und der Benutzer dazu. Kennung ist ein Hash aus beidem (`identityId`). */
export interface UserIdentity extends DbDoc, KnownIdentity {
  subject: string;
  /** Die Adresse beim Anbieter, zum Wiedererkennen unter „Konto“. */
  email: string;
  lastLoginAt: string;
}

/** Eine Anmeldung am Captive Portal (`lib/portal/grants.ts`). Bleibt auf diesem Knoten. */
export interface PortalGrant extends DbDoc {
  userId: string;
  email: string;
  /** Der Name des Anbieters, über den die Anmeldung lief. */
  provider: string | null;
  /** Der Stand des Kontos bei der Anmeldung (`lib/auth/site-access.ts`). */
  generation: string;
  since: string;
  /** Bis dahin lässt sie sich verlängern. Danach meldet man sich neu an. */
  signedInUntil: string;
  /** Adressen (IPv4) und Netze (IPv6, /64), jede mit eigenem Ende. */
  addresses: { address: string; since: string; until: string }[];
}

/** Eine Benutzergruppe. Nicht zu verwechseln mit den Gruppen von Zielen (`HaproxyScope`). */
export interface UserGroup extends DbDoc, UserGroupData {}

/* ── Die Maschine ──
 *
 * Strix verwaltet genau ein HAProxy: das im selben Compose-Stack. `lib/haproxy/`
 * ist für mehrere Proxy-Maschinen geschrieben und reicht überall eine
 * `serverId` durch. Sie bleibt als Feld erhalten (Historie, Metriken) und trägt
 * immer `LOCAL_SERVER_ID`.
 */
export interface Server {
  $id: string;
  name: string;
  host: string;
  roleReverseProxy: boolean;
}

/* ── Läufe ── */
export type RunStatus = 'running' | 'success' | 'warning' | 'error' | 'cancelled';

export type HaproxyAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'settings'
  | 'scope-add'
  | 'scope-remove'
  | 'stream-create'
  | 'stream-update'
  | 'stream-delete'
  /** Ein Zertifikat ohne Ziel, etwa die Wildcard aus der Einrichtung. */
  | 'certificate'
  /** Mehrere Einträge aus einer fremden Konfiguration (`import-run.ts`). */
  | 'import'
  /** Eine ältere Fassung von `haproxy.cfg` zurückholen (`config-versions.ts`). */
  | 'version-restore'
  /** Ein HAProxy vom Host als Ganzes übernehmen (`lib/takeover/`). */
  | 'takeover'
  /** Von den Probeports auf die eigentlichen (`trial-ports.ts`). */
  | 'trial-end';

export type HaproxyPhase =
  /** Wartet am Lock des Proxys, bis der Vorgang davor fertig ist. */
  | 'queued'
  | 'dns'
  | 'preflight'
  | 'certificate'
  | 'checking'
  | 'installing'
  | 'cleanup'
  | 'done';

export interface HaproxyStep {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface HaproxyRun extends DbDoc {
  serverId: string;
  serverName: string;
  action: HaproxyAction;
  serviceId: string;
  renamedTo: string | null;
  domains: string | null;
  targets: string | null;
  status: RunStatus;
  phase: HaproxyPhase | null;
  startedAt: string;
  completedAt: string | null;
  duration: number | null;
  steps: string | null;
  error: string | null;
  triggeredBy: string | null;
  triggeredByTokenId: string | null;
}

/** Woher eine Fassung von `haproxy.cfg` stammt. */
export type ConfigVersionCause =
  | HaproxyAction
  /** Übernommene Zeilen der Grundkonfiguration, synchron und ohne Lauf. */
  | 'base-config'
  /** Erlaubte Benutzer angeglichen, nachdem sich ein Konto geändert hat. */
  | 'users'
  /** Nach einem Update von Strix auf die heutige Fassung der Schutzregeln gebracht. */
  | 'upgrade'
  /** Vom Hauptknoten gekommen (`lib/sync/apply.ts`). */
  | 'sync'
  /** Außerhalb von Strix geändert, vor dem nächsten Schreiben festgehalten. */
  | 'manual'
  /** Der Stand vor der ersten Fassung. */
  | 'initial';

/** Ein Stand von `haproxy.cfg` (`lib/haproxy/config-version-store.ts`). Je Inhalt eine Zeile. */
export interface HaproxyConfigVersion extends DbDoc {
  /** Wann der Stand zuletzt eingesetzt oder festgehalten wurde. Das erste Mal sagt `$createdAt`. */
  savedAt: string;
  cause: ConfigVersionCause;
  /** Konto, Name des API-Keys oder Hauptknoten. `null`: unbekannt (von Hand). */
  by: string | null;
  /** Worum es ging, wie `serviceId` am Lauf. */
  subject: string | null;
  /** Der Lauf in `haproxy_runs`. Läufe werden früher aufgeräumt als Fassungen. */
  runId: string | null;
  sha256: string;
  lines: number;
  /** Der Text, gepackt und verschlüsselt. Nie ausliefern: darin stehen Hashes und Schlüssel. */
  content: string;
}

export interface AuditLog extends DbDoc {
  userId: string;
  userEmail: string;
  action: string;
  resource: string | null;
  resourceId: string | null;
  details: string | null;
  ip: string | null;
  timestamp: string;
}

export interface GeoipTable extends DbDoc {
  version: string;
  source: string;
  builtAt: string;
  uploadedAt: string;
  uploadedBy: string | null;
  countryCount: number;
  v4Count: number;
  v6Count: number;
  /** Nur an der Zeile der Betreiber. */
  operatorCount?: number;
  payload: string;
  /** Von db-ip.com geholt und nicht von Hand hochgeladen. */
  fetched?: boolean;
  /** Jeden Monat selbsttätig erneuern. Fehlt das Feld, gilt: an. */
  autoRefresh?: boolean;
  lastAttemptAt?: string | null;
  lastAttemptError?: string | null;
}

/** Eine Zeile der Zeitreihe: was in einer Runde über einen Abschnitt lief. */
export interface HaproxyMetric extends DbDoc, StatRates {
  serverId: string;
  scope: string;
  kind: 'frontend' | 'backend';
  collectedAt: string;
}

export type DnsZoneStatus = 'ok' | 'error';

export interface DnsZone extends DbDoc {
  /**
   * Fehlt an Zeilen aus der Zeit, in der es nur Cloudflare gab. Gelesen wird
   * deshalb über `providerOf` (`lib/dns/zones.ts`), nie über das Feld.
   */
  provider?: DnsProviderId;
  name: string;
  /** Die Kennung der Zone beim Anbieter. */
  zoneId: string;
  /**
   * Der Zugang, verschlüsselt: ein API-Token oder, wo es mehrere Angaben sind,
   * die Zugangsdaten als JSON (`lib/dns/access.ts`).
   */
  apiToken: string;
  status: DnsZoneStatus;
  lastCheckedAt: string | null;
  lastError: string | null;
}

/**
 * Eine Domain, deren Prüfung für Zertifikate woanders beantwortet wird: beim Anbieter steht einmal
 * ein CNAME unter `_acme-challenge.<domain>`, und den TXT-Eintrag setzt Strix an seinem Ziel
 * (`lib/dns/delegation.ts`).
 */
export interface DnsDelegation extends DbDoc {
  /** Ohne `*.`: gilt für diesen Namen und die Wildcard darunter. */
  domain: string;
  /** `zone`: das Ziel liegt in einer angebundenen Zone. `acme-dns`: auf einem acme-dns-Server. */
  kind: 'zone' | 'acme-dns';
  /** Worauf der CNAME zeigen muss. */
  target: string;
  /** Die Adresse des acme-dns-Servers, `null` bei `zone`. */
  server: string | null;
  /** Der Zugang beim acme-dns-Server, verschlüsselt. `null` bei `zone`: dort gilt der Zugang der Zone. */
  access: string | null;
}

export interface ServiceToken extends DbDoc {
  name: string;
  tokenHash: string;
  prefix: string;
  description: string | null;
  createdBy: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  scopes: string | null;
  areas: string | null;
  allowedIps: string | null;
}

/** Ein Aufruf der API mit `Idempotency-Key` (`lib/idempotency.ts`). Bleibt einen Tag. */
export interface ApiRequestRecord extends DbDoc {
  /** SHA-256 über Methode, Pfad und Rumpf. */
  what: string;
  startedAt: string;
  /** `null`: die Antwort steht noch aus. */
  response: { status: number; body: string } | null;
}

/* ── Einstellungen (eine Zeile, Kennung SETTINGS_ID) ── */
export interface Settings extends DbDoc {
  /** Kontaktadresse, mit der Strix das Konto bei Let's Encrypt anmeldet. */
  acmeEmail: string | null;
  /**
   * Die Adresse, unter der Strix von außen erreichbar ist: `https://strix.example.org`,
   * ohne Schrägstrich am Ende. `null`, solange keine eingerichtet ist. An ihr
   * hängen Links in Mails und die Domain, an die Passkeys gebunden werden.
   */
  publicUrl: string | null;
  /**
   * Ob Strix sich zur Uhrzeit `autoUpdateTime` selbst aktualisiert. HAProxy
   * kommt in der Fassung, die Strix mitbringt
   * (`lib/updates/bundle.ts`), und haben keinen eigenen Schalter.
   */
  autoUpdate: boolean;
  /** Uhrzeit (HH:MM, Ortszeit des Containers) für das selbsttätige Update. */
  autoUpdateTime: string;
  /** SMTP-Konto für alle Mails von Strix. Ohne Host und Absender wird nichts verschickt. */
  smtpHost: string | null;
  smtpPort: number;
  smtpSecurity: SmtpSecurity;
  smtpUser: string | null;
  /** Verschlüsselt (`lib/crypto.ts`). Verlässt den Server nie, die Route nennt nur `smtpPassSet`. */
  smtpPass: string | null;
  /** Absender: `strix@example.org` oder `Name <strix@example.org>`. */
  mailFrom: string | null;
  /** Wer die Benachrichtigungen bekommt. Leer heißt: es wird keine verschickt. */
  notifyRecipients: string[];
  /** Je Ereignis ein Schalter. Ein Ereignis, das hier fehlt, gilt als eingeschaltet. */
  notifyEvents: Record<NotificationEventType, boolean>;
  /**
   * Die Sprache aller Mails von Strix. Eine für alle: eine Benachrichtigung geht
   * an mehrere Empfänger. Fehlt sie (Zeile von vor der Einstellung), Deutsch.
   */
  mailLocale: 'de' | 'en';
  /**
   * Ob Let's Encrypt diesen Server erreicht. `internal`: nein, jedes Zertifikat
   * geht über DNS-01. `public`: HTTP-01, DNS-01 nur für Wildcards.
   */
  exposure: Exposure;
  /**
   * Woher Zertifikate kommen. `acme`: Strix beantragt sie selbst.
   * `upload`: Strix beantragt nie selbst, ein Ziel braucht ein hochgeladenes
   * (oder schon vorhandenes) Zertifikat.
   */
  certificateSource: CertificateSource;
  /**
   * Die Directory-URL eines eigenen ACME-Servers, etwa einer CA im eigenen
   * Netz. `null`: Let's Encrypt, oder was `STRIX_ACME_SERVER` nennt. Gilt für
   * künftige Anträge, Strix merkt sich den Server je Zertifikat.
   */
  acmeDirectory: string | null;
  /**
   * Ob der eigene ACME-Server Strix über Port 80 erreicht. Dann gilt HTTP-01
   * auch in einer internen Installation (`lib/haproxy/challenge.ts`). Ohne
   * eigenen Server bedeutungslos.
   */
  acmeHttpReachable: boolean;
  /**
   * Die Domain der Rückkehradresse für die Anmeldung über einen Anbieter, wenn es nicht die von Strix ist:
   * von außen erreichbar, wo Strix es nicht ist (`lib/auth/oidc/flow.ts`).
   */
  oidcReturnHost: string | null;
  /** Wie lange eine Freischaltung am Captive Portal gilt, in Minuten (`lib/portal/rules.ts`). */
  portalMinutes: number;
  /** Funktionen für größere Umgebungen zeigen (Abgleich, Weiterleitung an ein SIEM). Vorgabe aus. */
  enterprise: EnterpriseFeature[];
  /** Welche experimentellen Funktionen es gibt (`lib/haproxy/experimental.ts`). Vorgabe alle: jede wirkt erst, wenn jemand sie einstellt. */
  experimental: ExperimentalFeature[];
  /** Die Schutzregeln, wie sie vor dem Ausschalten eingestellt waren, als JSON. `null`: nichts aufgehoben. */
  shieldParked: string | null;
  /**
   * Sekunden, die Strix bei DNS-01 nach dem TXT-Eintrag wartet, wenn der
   * Anbieter ein eigener Nameserver oder Infoblox ist
   * (`lib/haproxy/challenge.ts`, „Warten statt nachsehen").
   */
  dnsWait: number;
  /**
   * Der Stand der Einrichtung nach dem ersten Konto. `null` steht in jeder
   * Zeile, die es vor dem Assistenten gab: mit Konto gilt sie als abgeschlossen.
   */
  setupStatus: SetupStatus | null;
}

export type Exposure = 'internal' | 'public';

export type CertificateSource = 'acme' | 'upload';

/** `skipped`: ausdrücklich nicht zu Ende geführt, die Übersicht erinnert nicht mehr. */
export type SetupStatus = 'open' | 'done' | 'skipped';

/* ── Der Assistent der Einrichtung (eine Zeile, Kennung SETUP_ID) ──
 *
 * Was der Benutzer im Assistenten gewählt hat und wie weit das Ausführen kam.
 * Ein Token steht hier nie: er geht durch nach `account.conf`.
 */
export type SetupStageKey = 'dns' | 'scope' | 'certificate' | 'service' | 'publicUrl';
export type SetupStageStatus = 'pending' | 'running' | 'ok' | 'error';

export interface SetupStage {
  key: SetupStageKey;
  status: SetupStageStatus;
  detail: string | null;
  /** Der Lauf in `haproxy_runs`, falls der Schritt einer war. */
  runId: string | null;
}

export interface SetupExecution {
  startedAt: string;
  /** `true`, solange der Prozess daran arbeitet. Nach einem Neustart steht es noch da, siehe `settleExecution`. */
  running: boolean;
  stages: SetupStage[];
}

/* ── Umzug der Oberfläche auf eine neue Adresse (`lib/address-move/`) ── */

export type AddressMoveStageKey = 'certificate' | 'service' | 'publicUrl' | 'cleanup';

export interface AddressMoveStage {
  key: AddressMoveStageKey;
  status: SetupStageStatus;
  detail: string | null;
  runId: string | null;
}

export interface AddressMoveState extends DbDoc {
  /** Die neue Domain, ohne Schema. */
  domain: string;
  /** Die Adresse davor, wie sie in den Einstellungen stand. `null`: es gab keine. */
  previousUrl: string | null;
  startedAt: string;
  /** `true`, solange der Prozess daran arbeitet. Nach einem Neustart steht es noch da. */
  running: boolean;
  stages: AddressMoveStage[];
}

export interface SetupState extends DbDoc {
  /** `null`, solange im Assistenten nichts gewählt wurde. */
  exposure: Exposure | null;
  /**
   * `manual`: eigener DNS-Server, Strix legt bei keinem Anbieter etwas an und
   * nennt stattdessen die Einträge. `skipped` steht in Zeilen von vor dieser
   * Wahl und heißt dasselbe, nur für eine öffentliche Installation.
   */
  dns: 'pending' | 'configured' | 'skipped' | 'manual';
  /** Die Kennung des gewählten Anbieters. */
  dnsHook: string | null;
  /**
   * Ob die Frage nach den Zertifikaten beantwortet ist. Was gewählt wurde,
   * steht in den Einstellungen (`certificateSource`, `acmeDirectory`,
   * `acmeHttpReachable`): die Wahl gilt sofort, wie die Erreichbarkeit.
   */
  certificates: 'pending' | 'set';
  address: 'pending' | 'set' | 'skipped';
  domain: string | null;
  wildcard: boolean;
  /** Die Basis der Wildcard: `example.org` für `*.example.org`. */
  wildcardBase: string | null;
  /**
   * Von welchen Adressen und Netzen die Oberfläche unter ihrer Domain
   * aufrufbar sein soll. Leer oder fehlend: von überall. Das Ausführen
   * sperrt das Ziel der Oberfläche auf sie.
   */
  surfaceIps?: string[];
  execution: SetupExecution | null;
  /** Ob die Frage nach einem Anbieter für die Anmeldung beantwortet ist. Nur mit der Enterprise-Funktion dafür gestellt. */
  login?: 'pending' | 'set' | 'skipped';
  /**
   * Das Token des gewählten DNS-Anbieter, verschlüsselt, und nur solange die
   * Einrichtung offen ist. Zwischen Schritt 3 (Token) und Schritt 4 (Domain)
   * muss es irgendwo liegen: erst mit der Domain steht fest, welche Zone unter
   * „DNS" eingerichtet und wo der Eintrag gesetzt wird. Geht nie an den Browser
   * (`getSetupState` liest das Feld nicht) und wird mit dem Ende der
   * Einrichtung gelöscht.
   */
  dnsAccess?: { hook: string; token: string } | null;
}

export const SETUP_ID = 'main';

export const SETTINGS_ID = 'main';

/** `starttls`: Klartext beginnen und auf TLS heben (587). `tls`: von Anfang an TLS (465). */
export type SmtpSecurity = 'starttls' | 'tls' | 'none';

/* ── Benachrichtigungen ── */
export const NOTIFICATION_EVENT_TYPES = [
  'certificate_renewal_failed',
  'certificate_expiring',
  'backend_ca_expiring',
  'backend_down',
  'backend_recovered',
  'backend_on_reserve',
  'haproxy_down',
  'run_failed',
  'update_available',
  'update_completed',
  'update_failed',
  'backup_failed',
  'audit_forward_failed',
  'sync_failed',
] as const;

export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];

/**
 * Was zu einem Ereignis und einer Sache zuletzt verschickt wurde. Die Kennung
 * der Zeile ist aus beidem abgeleitet, gesucht wird nie über ein Feld.
 */
export interface NotificationState extends DbDoc {
  type: NotificationEventType;
  /** Die Sache: ein Dienst, ein Bestandteil, eine Fassung. */
  subject: string;
  lastSentAt: string;
  /** Nur bei Zuständen mit Entwarnung: seit wann der gemeldete Zustand vorbei ist. */
  resolvedAt: string | null;
}

/** Der letzte Versuch, eine Mail zu verschicken. Eine Zeile, Kennung `NOTIFICATION_DELIVERY_ID`. */
export interface NotificationDelivery extends DbDoc {
  at: string;
  ok: boolean;
  /** `test` ist die Testmail von der Seite „Benachrichtigungen". */
  kind: NotificationEventType | 'test';
  mailSubject: string;
  /** An wie viele Adressen die Mail ging. */
  delivered: number;
  /** Wie viele Empfänger es waren. */
  recipients: number;
  error: string | null;
}

export const NOTIFICATION_DELIVERY_ID = 'last_delivery';

export const CHANNEL_KINDS = ['slack', 'mattermost', 'discord', 'teams', 'telegram', 'webhook'] as const;

export type ChannelKind = (typeof CHANNEL_KINDS)[number];

/** Ein Kanal neben der Mail (`lib/notifications/channels.ts`). */
export interface NotificationChannel extends DbDoc {
  name: string;
  /** Steht mit dem Anlegen fest: an ihr hängt, was im Zugang steht. */
  kind: ChannelKind;
  enabled: boolean;
  /** Welche Ereignisse dorthin gehen, unabhängig von den Schaltern der Mail. */
  events: NotificationEventType[];
  /**
   * Adresse, Token und Schlüssel als JSON, verschlüsselt (`lib/crypto.ts`).
   * Verlässt den Server nie. Leer: auf dem Hauptknoten nicht lesbar.
   */
  access: string;
}

/**
 * Der letzte Versuch an einen Kanal, in `notification_state`, Kennung
 * `channel_<id>`. Getrennt vom Kanal: der wird abgeglichen, das hier führt
 * jeder Knoten für sich.
 */
export interface ChannelDelivery extends DbDoc {
  at: string;
  ok: boolean;
  kind: NotificationEventType | 'test';
  /** Wann zuletzt eine Nachricht ankam. `null`: noch keine. */
  sentAt: string | null;
  /** Schlüssel für `t()` samt Werten. Nie die Adresse. */
  error: { text: string; params?: Readonly<Record<string, string | number>> } | null;
}

/* ── Updates ──
 *
 * Was die letzte Prüfung über die Abbilder ergeben hat. Eine Zeile
 * je Bestandteil, Kennung ist der Name (`haproxy`, `strix`, `acme`).
 */
export type UpdateComponent = 'haproxy' | 'strix';

export interface UpdateState extends DbDoc {
  component: UpdateComponent;
  /** Was läuft: Abbild samt Tag. */
  reference: string | null;
  currentVersion: string | null;
  currentDigest: string | null;
  latestVersion: string | null;
  latestDigest: string | null;
  /**
   * `null` heißt unbekannt (Registry nicht erreichbar), nicht „aktuell". Bei
   * den mitgelieferten Bestandteilen: ob Strix sie noch angleichen muss.
   */
  updateAvailable: boolean | null;
  checkedAt: string | null;
  error: string | null;
  /** Nur bei den mitgelieferten Bestandteilen: Abbild samt Tag. */
  target?: string | null;
  /** Nur bei den mitgelieferten Bestandteilen, `null`: unbekannt. */
  relation?: BundleRelation | null;
}

export interface UpdateRun extends DbDoc {
  component: UpdateComponent;
  status: RunStatus;
  fromVersion: string | null;
  /** Kennung des Abbilds vor dem Update. Daran zeigt sich, ob ein neuer Container läuft. */
  fromImage: string | null;
  toVersion: string | null;
  startedAt: string;
  completedAt: string | null;
  steps: string | null;
  error: string | null;
  triggeredBy: string | null;
}

export const COLLECTIONS = {
  TWO_FACTOR: 'two_factor',
  USER_STATE: 'user_state',
  USER_ROLES: 'user_roles',
  USER_GROUPS: 'user_groups',
  USER_IDENTITIES: 'user_identities',
  IDENTITY_PROVIDERS: 'identity_providers',
  PORTAL_GRANTS: 'portal_grants',
  SETTINGS: 'settings',
  AUDIT_LOGS: 'audit_logs',
  AUDIT_SETTINGS: 'audit_settings',
  AUDIT_FORWARD_STATE: 'audit_forward_state',
  HAPROXY_RUNS: 'haproxy_runs',
  HAPROXY_VERSIONS: 'haproxy_versions',
  HAPROXY_METRICS: 'haproxy_metrics',
  GEOIP_TABLE: 'geoip_table',
  PAGE_DESIGN: 'page_design',
  DNS_ZONES: 'dns_zones',
  DNS_DELEGATIONS: 'dns_delegations',
  SERVICE_TOKENS: 'service_tokens',
  API_REQUESTS: 'api_requests',
  UPDATE_STATE: 'update_state',
  UPDATE_RUNS: 'update_runs',
  NOTIFICATION_STATE: 'notification_state',
  NOTIFICATION_CHANNELS: 'notification_channels',
  BACKUP_SETTINGS: 'backup_settings',
  BACKUP_RUNS: 'backup_runs',
  RESTORE_RUNS: 'restore_runs',
  SYNC_SETTINGS: 'sync_settings',
  SYNC_PEERS: 'sync_peers',
  SYNC_RUNS: 'sync_runs',
  SETUP_STATE: 'setup_state',
  BRANDING: 'branding',
  PAGE_FILES: 'page_files',
  ADDRESS_MOVE: 'address_move',
} as const;
