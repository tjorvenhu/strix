/**
 * Die Zugangsdaten eines DNS-Anbieters, mit denen Strix beweist, dass eine Domain uns gehört:
 * im Formular eingegeben, auf der Maschine abgelegt.
 *
 * Sie stehen in `account.conf` im Ordner der Zertifikate, nicht in der Datenbank: gebraucht
 * werden sie bei jedem Antrag und jeder Erneuerung (`lib/acme/dns-challenge.ts`), und dort
 * hat sie schon acme.sh abgelegt, das bis 0.8 ausgestellt hat. Namen und Form der Zeilen sind
 * deshalb geblieben, bestehende Installationen brauchen nichts neu einzugeben.
 *
 * ── Warum eine Allow-Liste ──
 *
 * Die Zeilen haben die Form `NAME='wert'`. Ein frei getippter Variablenname wäre die
 * Einfallstelle, nicht der Wert. `dns_cf` und `CF_Token` stehen deshalb hier und nicht im
 * Formular.
 *
 * ── Anbieter mit mehr als einem Token ──
 *
 * RFC 2136 (`dns_nsupdate`) und Infoblox (`dns_infoblox`) passen nicht in „je Feld eine
 * `SAVED_`-Zeile". Solche Anbieter beschreiben selbst, was aus dem Formular wird (`build`):
 * Zeilen für `account.conf` und Dateien neben ihr, im selben Volume und in jeder Sicherung.
 *
 * Rein (nur `lib/i18n` für die Meldungen und das ebenso reine
 * `lib/dns/access.ts`), damit `tests/haproxy/dns-credentials.test.ts` das
 * erzeugte Kommando gegen eine echte Bash laufen lassen kann.
 *
 * `label`, `hint` und `note` sind deutsche Schlüssel (`msgid`), die Seite
 * übersetzt sie beim Zeigen. `label` des Anbieters ist ein Eigenname.
 */

import { msg, msgid, type Message } from '../i18n/translate';
import {
  DEFAULT_DNS_PORT,
  DEFAULT_INFOBLOX_VIEW,
  DEFAULT_WAPI_VERSION,
  TSIG_ALGORITHMS,
  infobloxAccess,
  packAccess,
  rfc2136Access,
  tsigKeyFile,
  validateInfoblox,
  validateRfc2136,
  type InfobloxInput,
  type Rfc2136Input,
} from '../dns/access';

/** Wie ein Feld im Formular aussieht. */
export type DnsCredentialKind = 'secret' | 'text' | 'select' | 'pem';

export interface DnsCredentialField {
  /**
   * Der Name der Variablen in `account.conf`, ohne `SAVED_`. Bei einem
   * Anbieter mit `build` der Name des Feldes im Formular: was daraus wird,
   * steht dort.
   */
  name: string;
  label: string;
  /** Ob ohne dieses Feld gar nicht gespeichert wird. */
  required: boolean;
  /** Ein Satz zu dem, was man sonst falsch macht. */
  hint?: string;
  /** Ohne Angabe ein Geheimnis: die Eingabe wird nicht angezeigt. */
  kind?: DnsCredentialKind;
  /** Nur `select`: die Werte, der erste ist die Vorgabe. Gezeigt werden sie, wie sie heißen. */
  options?: readonly string[];
  /** Was gilt, wenn das Feld leer bleibt. */
  placeholder?: string;
}

/** Eine Datei neben `account.conf`. `content: null` heißt: sie soll nicht (mehr) daliegen. */
export interface CredentialFile {
  path: string;
  content: string | null;
}

export interface CredentialPlan {
  /** Die Zeilen für `account.conf`, mit oder ohne `SAVED_`, wie der Hook sie liest. */
  lines: string[];
  files: CredentialFile[];
}

export interface DnsProvider {
  /** Die Kennung, der mit diesen Variablen arbeitet. */
  hook: string;
  label: string;
  /**
   * Wo der Betreiber den Token herbekommt. Spart jedes Mal eine Suche. Fehlt
   * bei einem Anbieter, den man selbst betreibt.
   */
  consoleUrl?: string;
  /** Das Zeichen des Anbieters als Datei unter `public/providers/`. */
  logo?: string;
  /**
   * Das Feld, dessen Wert auch die API des Anbieters öffnet. Damit richtet die
   * Einrichtung die Zone unter „DNS" ein und setzt den Eintrag der Oberfläche.
   */
  apiTokenField?: string;
  fields: DnsCredentialField[];
  /**
   * Was der Hook beim ersten Antrag selbst daneben ablegt. Beim Entfernen geht
   * es mit: die Erkennung liest jede `SAVED_*`-Zeile, und mit einer übrig
   * gebliebenen gälte der Hook weiter als eingerichtet, obwohl der Token fehlt.
   */
  alsoSaved?: string[];
  note?: string;
  /**
   * Die Variablen des Hooks unter `SAVED_`, wenn sie nicht den Feldern
   * entsprechen. Ohne Angabe sind es die Namen der Felder.
   */
  savedNames?: string[];
  /**
   * Variablen, die der Hook OHNE `SAVED_` liest und schreibt (`_saveaccountconf`
   * statt `_saveaccountconf_mutable`). Beim Setzen und Entfernen gehen sie mit.
   */
  plainNames?: string[];
  /** Jede Datei, die `build` ablegen kann. Beim Entfernen gehen sie mit. */
  files?: string[];
  /** Die Prüfung der Eingabe, wenn die allgemeine (`CREDENTIAL_VALUE`) nicht passt. */
  validate?: (values: Record<string, string>) => Message | null;
  /** Was aus einer geprüften Eingabe auf der Maschine wird. Ohne Angabe: je Feld `SAVED_<name>`. */
  build?: (values: Record<string, string>) => CredentialPlan;
  /**
   * Der Zugang für den Bereich „DNS" als Text (`lib/dns/access.ts`), bei einem
   * Anbieter, dessen Zugang mehr ist als das eine Feld `apiTokenField`.
   */
  access?: (values: Record<string, string>) => string;
  /**
   * Strix wartet nach dem TXT-Eintrag eine feste Zeit, statt die Nameserver zu
   * fragen, ob er sichtbar ist: eine Zone im eigenen
   * Netz sieht dort niemand. Siehe `lib/haproxy/challenge.ts`.
   */
  fixedWait?: boolean;
  /**
   * `build` kann eine Zertifizierungsstelle ablegen (`TRUST_DIR`), der der
   * Container danach vertrauen soll. Nach dem Schreiben läuft `TRUST_SYNC`.
   */
  trust?: boolean;
}

/** Der Ordner der Zertifikate: ein Volume, das jede Sicherung mitnimmt. */
const ACME_DIR = '/root/.acme.sh';

/** Der TSIG-Schlüssel, in der Form von `tsig-keygen`. Der Pfad steht in `SAVED_NSUPDATE_KEY`. */
export const NSUPDATE_KEY_FILE = `${ACME_DIR}/strix-nsupdate.key`;

/** Zertifizierungsstellen, denen der Container zusätzlich vertraut, je Datei ein PEM. */
export const TRUST_DIR = `${ACME_DIR}/strix-trust`;
export const INFOBLOX_CA_FILE = `${TRUST_DIR}/infoblox.pem`;

function rfc2136Input(values: Record<string, string>): Rfc2136Input {
  return {
    server: values.NSUPDATE_SERVER ?? '',
    port: values.NSUPDATE_SERVER_PORT ?? '',
    keyName: values.TSIG_NAME ?? '',
    algorithm: values.TSIG_ALGORITHM ?? '',
    secret: values.TSIG_SECRET ?? '',
  };
}

function infobloxInput(values: Record<string, string>): InfobloxInput {
  return {
    server: values.Infoblox_Server ?? '',
    username: values.Infoblox_User ?? '',
    password: values.Infoblox_Password ?? '',
    view: values.Infoblox_View ?? '',
    wapiVersion: values.Infoblox_WAPI ?? '',
    ca: values.Infoblox_CA ?? '',
  };
}

/**
 * Die Anbieter, die über dieses Formular einzurichten sind.
 *
 * Dieselben vier wie im Bereich „DNS“ (`lib/dns/provider.ts`): dort steht, wie ein Eintrag
 * entsteht. Ein weiterer Anbieter ist ein Eintrag hier, einer dort und einer in `dnsAccess`.
 * Die Schreibweise der Namen zählt: unter ihnen liegen die Zugangsdaten schon auf den Servern.
 */
export const DNS_PROVIDERS: readonly DnsProvider[] = [
  {
    // Die frühere DNS-Konsole von Hetzner (dns.hetzner.com, `dns_hetzner`) gibt es nicht mehr.
    hook: 'dns_hetznercloud',
    label: 'Hetzner',
    consoleUrl: 'https://console.hetzner.com/',
    logo: '/providers/hetzner.svg',
    apiTokenField: 'HETZNER_TOKEN',
    fields: [
      {
        name: 'HETZNER_TOKEN',
        label: msgid('API-Token'),
        required: true,
        hint: msgid(
          'Aus der Hetzner-Konsole: im Projekt der Zone unter Sicherheit, API-Tokens. Mit Lese- und Schreibrecht.'
        ),
      },
    ],
    alsoSaved: ['HETZNER_API', 'HETZNER_TTL', 'HETZNER_MAX_ATTEMPTS'],
    note: msgid('Der Token gilt für alle Zonen seines Projekts.'),
  },
  {
    hook: 'dns_cf',
    label: 'Cloudflare',
    consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    logo: '/providers/cloudflare.svg',
    apiTokenField: 'CF_Token',
    fields: [
      {
        name: 'CF_Token',
        label: msgid('API-Token'),
        required: true,
        hint: msgid(
          'Ein Token mit der Berechtigung „Zone · DNS · Bearbeiten" auf den betreffenden Zonen. Nicht der Global API Key.'
        ),
      },
      {
        name: 'CF_Account_ID',
        label: msgid('Account-ID'),
        required: false,
        hint: msgid('Nur nötig, wenn der Token für mehrere Konten gilt. Steht in der Cloudflare-Übersicht rechts.'),
      },
    ],
    note: msgid('Der Token wird für jede Zone in diesem Konto benutzt. Eine neue Domain braucht danach nichts mehr.'),
  },
  {
    /* Ein eigener Nameserver (BIND und andere) über RFC 2136. Name, Verfahren und Geheimnis
     * des Schlüssels stehen in einer Datei (`tsigKeyFile`), Server und Port in `account.conf`.
     * Die Zone zu einem Namen findet Strix selbst: ein Schlüssel gilt für jede, die er ändern darf. */
    hook: 'dns_nsupdate',
    label: 'RFC 2136',
    fields: [
      {
        name: 'NSUPDATE_SERVER',
        label: msgid('Primärer Nameserver'),
        required: true,
        kind: 'text',
        placeholder: 'ns1.example.org',
        hint: msgid('Als Name oder IP-Adresse. Nur der primäre Nameserver einer Zone nimmt Änderungen an.'),
      },
      {
        name: 'NSUPDATE_SERVER_PORT',
        label: msgid('Port'),
        required: false,
        kind: 'text',
        placeholder: String(DEFAULT_DNS_PORT),
      },
      {
        name: 'TSIG_NAME',
        label: msgid('Name des TSIG-Schlüssels'),
        required: true,
        kind: 'text',
        placeholder: 'strix',
        hint: msgid('Wie er in der Konfiguration des Nameservers steht, etwa in key "strix" { … }.'),
      },
      {
        name: 'TSIG_ALGORITHM',
        label: msgid('Verfahren'),
        required: false,
        kind: 'select',
        options: TSIG_ALGORITHMS,
      },
      {
        name: 'TSIG_SECRET',
        label: msgid('Geheimnis'),
        required: true,
        hint: msgid('Der Wert hinter secret, als Base64. Schlüssel und Geheimnis erzeugt tsig-keygen auf dem Nameserver.'),
      },
    ],
    savedNames: ['NSUPDATE_SERVER', 'NSUPDATE_SERVER_PORT', 'NSUPDATE_KEY', 'NSUPDATE_ZONE', 'NSUPDATE_OPT'],
    // Von acme.sh.
    alsoSaved: ['NSUPDATE_FOLLOW_CNAME'],
    files: [NSUPDATE_KEY_FILE],
    note: msgid('BIND und andere Nameserver, die Änderungen mit einem TSIG-Schlüssel annehmen.'),
    fixedWait: true,
    validate: (values) => validateRfc2136(rfc2136Input(values)),
    build: (values) => {
      const access = rfc2136Access(rfc2136Input(values));
      return {
        lines: [
          `SAVED_NSUPDATE_SERVER='${access.server}'`,
          `SAVED_NSUPDATE_SERVER_PORT='${access.port}'`,
          `SAVED_NSUPDATE_KEY='${NSUPDATE_KEY_FILE}'`,
        ],
        files: [{ path: NSUPDATE_KEY_FILE, content: tsigKeyFile(access) }],
      };
    },
    access: (values) => packAccess(rfc2136Access(rfc2136Input(values))),
  },
  {
    /* Infoblox über die WAPI. Benutzer und Passwort stehen in einer Zeile (`Infoblox_Creds`)
     * und wie Server und View ohne `SAVED_`, so hat acme.sh sie angelegt. */
    hook: 'dns_infoblox',
    label: 'Infoblox',
    fields: [
      {
        name: 'Infoblox_Server',
        label: msgid('Appliance'),
        required: true,
        kind: 'text',
        placeholder: 'infoblox.example.org',
        hint: msgid('Name des Grid Masters, ohne https://. Das Zertifikat der Appliance muss auf diesen Namen ausgestellt sein.'),
      },
      {
        name: 'Infoblox_User',
        label: msgid('Benutzername'),
        required: true,
        kind: 'text',
        hint: msgid('Ein Konto mit API-Zugang und Schreibrecht auf die Zonen.'),
      },
      { name: 'Infoblox_Password', label: msgid('Passwort'), required: true },
      {
        name: 'Infoblox_View',
        label: msgid('DNS-View'),
        required: false,
        kind: 'text',
        placeholder: DEFAULT_INFOBLOX_VIEW,
      },
      {
        name: 'Infoblox_WAPI',
        label: msgid('WAPI-Fassung'),
        required: false,
        kind: 'text',
        placeholder: DEFAULT_WAPI_VERSION,
      },
      {
        name: 'Infoblox_CA',
        label: msgid('CA-Zertifikat'),
        required: false,
        kind: 'pem',
        hint: msgid('Nur bei einer eigenen Zertifizierungsstelle: ihr Zertifikat als PEM. Strix vertraut ihr dann.'),
      },
    ],
    savedNames: ['Infoblox_Server', 'Infoblox_WAPI'],
    alsoSaved: ['Infoblox_Creds', 'Infoblox_View'],
    plainNames: ['Infoblox_Creds', 'Infoblox_Server', 'Infoblox_View'],
    files: [INFOBLOX_CA_FILE],
    note: msgid('Über die WAPI der Appliance, mit einem Benutzer für alle Zonen seiner View.'),
    fixedWait: true,
    trust: true,
    validate: (values) => validateInfoblox(infobloxInput(values)),
    build: (values) => {
      const access = infobloxAccess(infobloxInput(values));
      return {
        lines: [
          `Infoblox_Creds='${access.username}:${access.password}'`,
          `Infoblox_Server='${access.server}'`,
          `Infoblox_View='${access.view}'`,
          `SAVED_Infoblox_Server='${access.server}'`,
          `SAVED_Infoblox_WAPI='${access.wapiVersion}'`,
        ],
        // Ohne eigene CA liegt keine Datei da, auch keine von einer früheren Eingabe.
        files: [{ path: INFOBLOX_CA_FILE, content: access.ca }],
      };
    },
    access: (values) => packAccess(infobloxAccess(infobloxInput(values))),
  },
];

export function findDnsProvider(hook: string): DnsProvider | null {
  return DNS_PROVIDERS.find((provider) => provider.hook === hook) ?? null;
}

/** Alle Variablennamen, die dieses Modul überhaupt schreibt. */
export function knownCredentialNames(): string[] {
  return DNS_PROVIDERS.flatMap((provider) => provider.fields.map((field) => field.name));
}

/**
 * Welche `SAVED_*`-Zeilen ein Vorgang aus `account.conf` nimmt, bevor er die
 * neuen anhängt.
 *
 * Beim Setzen nur die eigenen Felder: was der Hook daneben führt (bei Hetzner
 * etwa eine von Hand gesetzte TTL), bleibt. Beim Entfernen alles, was zum Hook
 * gehört, siehe `DnsProvider.alsoSaved`.
 */
export function credentialNamesToClear(provider: DnsProvider, remove: boolean): string[] {
  const own = provider.savedNames ?? provider.fields.map((field) => field.name);
  return remove ? [...own, ...(provider.alsoSaved ?? [])] : own;
}

/** Dasselbe für die Zeilen ohne `SAVED_` (`DnsProvider.plainNames`). */
export function plainNamesToClear(provider: DnsProvider): string[] {
  return provider.plainNames ?? [];
}

/**
 * Der Zugang, mit dem der Bereich „DNS" beim selben Anbieter arbeitet: der eine
 * Token, oder die Zugangsdaten als Text. Leer, wenn der Anbieter dort nicht
 * angebunden werden kann.
 */
export function zoneAccess(provider: DnsProvider, values: Record<string, string>): string {
  if (provider.access) return provider.access(values);
  return provider.apiTokenField ? (values[provider.apiTokenField] ?? '') : '';
}

/** Ob der Anbieter mit mehreren Angaben arbeitet statt mit einem Token. */
export function hasCredentialForm(provider: DnsProvider): boolean {
  return provider.access !== undefined;
}

/**
 * Was als Wert durchgeht.
 *
 * Die Werte liegen als `KEY='wert'`. Erlaubt ist, woraus API-Token bestehen, und sonst nichts:
 * keine Anführungszeichen, kein Backslash, kein Dollar, kein Leerraum.
 */
const CREDENTIAL_VALUE = /^[A-Za-z0-9._~+/=:@-]+$/;

/** Nur aus der Allow-Liste, aber die Form wird trotzdem geprüft: der Name geht in einen
 *  regulären Ausdruck im Kommando. */
const CREDENTIAL_NAME = /^[A-Za-z0-9_]+$/;

export interface DnsCredentialInput {
  hook: string;
  /** Variablenname → Wert. Leer heißt: dieses Feld nicht setzen. */
  values: Record<string, string>;
  /**
   * Entfernen statt setzen. Dann sind leere Werte kein Fehler, sondern die
   * Absicht.
   *
   * Ein eigenes Feld und nicht „alle Werte leer": das Formular kann den Token
   * nicht anzeigen, dort heißt leer also „unverändert lassen". Die beiden
   * Bedeutungen auseinanderzuhalten ist der ganze Zweck.
   */
  remove: boolean;
}

/**
 * Die Eingabe prüfen. Gibt die Meldung zurück, die der Benutzer lesen soll,
 * oder `null` — wie `validateCreateInput`, und aus demselben Grund: dieselbe
 * Funktion läuft im Formular und in der Route.
 */
export function validateDnsCredentials(input: DnsCredentialInput): Message | null {
  const provider = findDnsProvider(input.hook);
  if (!provider) return msg('Unbekannter DNS-Anbieter.');

  for (const [name, value] of Object.entries(input.values)) {
    if (!provider.fields.some((field) => field.name === name)) {
      return msg('Das Feld {name} gehört nicht zu {provider}.', { name, provider: provider.label });
    }
    // Ein Anbieter mit eigener Prüfung kennt je Feld seine Regel (unten).
    if (!value || provider.validate) continue;
    if (!CREDENTIAL_VALUE.test(value)) {
      return msg(
        'Der Wert für {name} enthält ein Zeichen, das dort nicht vorkommt. Erlaubt sind Buchstaben, Ziffern und . _ ~ + / = : @ -',
        { name }
      );
    }
  }

  if (input.remove) return null;

  if (provider.validate) return provider.validate(input.values);

  for (const field of provider.fields) {
    if (field.required && !input.values[field.name]) {
      // Das Pflichtfeld aller Anbieter ist der Token, und er hat einen eigenen
      // Satz: eine eingesetzte Beschriftung bliebe im Englischen deutsch.
      return field.label === 'API-Token'
        ? msg('API-Token wird benötigt.')
        : msg('{field} wird benötigt.', { field: field.label });
    }
  }

  return null;
}

/**
 * Die Zeilen, wie sie in `account.conf` stehen.
 *
 * `SAVED_` davor, so stehen sie seit acme.sh dort, und so liest sie `dnsAccess`.
 */
export function credentialLines(input: DnsCredentialInput): string[] {
  const provider = findDnsProvider(input.hook);
  if (!provider) return [];
  if (provider.build) return input.remove ? [] : provider.build(input.values).lines;
  return provider.fields
    .filter((field) => input.values[field.name])
    .map((field) => `SAVED_${field.name}='${input.values[field.name]}'`);
}

/**
 * Die Dateien, die neben `account.conf` zu diesem Vorgang gehören: beim Setzen,
 * was `build` nennt, beim Entfernen jede Datei des Anbieters mit `content: null`.
 */
export function credentialFiles(input: DnsCredentialInput): CredentialFile[] {
  const provider = findDnsProvider(input.hook);
  if (!provider) return [];
  if (input.remove) return (provider.files ?? []).map((path) => ({ path, content: null }));
  return provider.build ? provider.build(input.values).files : [];
}

/** Nur Dateien im Ordner der Zertifikate, höchstens einen Ordner tief, ohne Leerraum und ohne `..`. */
const CREDENTIAL_FILE = /^\/root\/\.acme\.sh\/[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)?$/;

function assertCredentialFile(path: string): void {
  if (!CREDENTIAL_FILE.test(path)) throw new Error(`Ungültiger Pfad für Zugangsdaten: ${path}`);
}

/**
 * Das Kommando, das eine Datei mit Zugangsdaten ablegt. Der Inhalt kommt über
 * stdin (`withStdin`), nie als Argument. Geschrieben wird unter `umask 077`
 * neben das Ziel und dann umbenannt: die Datei ist von Anfang an nur für root
 * lesbar und nie halb geschrieben.
 */
export function writeCredentialFileCommand(path: string): string {
  assertCredentialFile(path);
  return [
    'set -e',
    'umask 077',
    `file=${shellQuote(path)}`,
    'mkdir -p "$(dirname "$file")"',
    'cat > "$file.strix-new"',
    'mv -f "$file.strix-new" "$file"',
  ].join('\n');
}

export function removeCredentialFileCommand(path: string): string {
  assertCredentialFile(path);
  return `rm -f ${shellQuote(path)}`;
}

/**
 * Die Zertifizierungsstellen aus `TRUST_DIR` in den Bestand des Containers
 * legen, dem Strix vertraut (`lib/acme/http.ts`), und was dort von Strix liegt
 * und keine Datei mehr hat, wieder herausnehmen.
 *
 * Läuft nach dem Schreiben der Zugangsdaten und bei jedem Start von Strix
 * (`lib/bootstrap.ts`): der Bestand gehört zum Container, und ein neuer
 * Container (nach einem Update) kennt die eigene CA sonst nicht mehr. Die
 * Quelle liegt im Volume der Zertifikate.
 *
 * Ohne `update-ca-certificates` (kein Debian, `pnpm dev`) geschieht nichts.
 * Ohne Dateien und ohne frühere Kopien auch nicht: der Start kostet dann nichts.
 */
export const TRUST_SYNC = [
  `src=${TRUST_DIR}; dst=/usr/local/share/ca-certificates`,
  'command -v update-ca-certificates >/dev/null 2>&1 || exit 0',
  '[ -d "$dst" ] || exit 0',
  'have=$(ls "$src"/*.pem 2>/dev/null | wc -l); had=$(ls "$dst"/strix-trust-*.crt 2>/dev/null | wc -l)',
  '[ "$have" -gt 0 ] || [ "$had" -gt 0 ] || exit 0',
  'rm -f "$dst"/strix-trust-*.crt',
  'for f in "$src"/*.pem; do [ -f "$f" ] || continue; cp "$f" "$dst/strix-trust-$(basename "$f" .pem).crt"; done',
  'update-ca-certificates >/dev/null 2>&1',
].join('\n');

const ACCOUNT_CONF = '/root/.acme.sh/account.conf';

/**
 * Das Kommando, das die Zeilen in `account.conf` einsetzt.
 *
 * Drei Dinge daran sind nicht optional:
 *
 * **Der Wert geht über stdin, nie als Argument.** Ein `sed -i "s/…/$token/"`
 * stünde in `ps`, für jeden Benutzer sichtbar. Der Weg dafür ist `withStdin`
 * aus `lib/shell.ts`.
 *
 * **Gelesen und geschrieben wird in einem Kommando.** So ist das Fenster, in dem ein anderer
 * Schreiber dazwischenkäme, einen Prozess lang.
 *
 * **`cat >` und nicht `mv`.** Der Zielinode bleibt derselbe, also Besitzer,
 * Rechte und Kontext — dieselbe Überlegung wie beim `cp` auf `haproxy.cfg`.
 * `account.conf` steht auf 600, und ein `mv` einer frisch angelegten Datei
 * darüber machte daraus 644 mit einem API-Token darin.
 *
 * Die Zwischendatei liegt neben dem Ziel und nicht in `/tmp`: `/root/.acme.sh`
 * gehört root, ein vorhersagbarer Name dort ist kein Angriffsweg. In `/tmp` wäre
 * derselbe Name einer — und darin stünde der Token.
 *
 * Zurückgegeben wird das Skript, nicht der fertige Aufruf: der Aufrufer hängt es
 * über `withStdin(['sh', '-c', script], zeilen)` an seinen Heredoc. Damit steht
 * das Skript in argv und der Token in stdin, und genau so soll es sein.
 */
export function writeCredentialsCommand(names: string[], plainNames: string[] = []): string {
  for (const name of [...names, ...plainNames]) {
    if (!CREDENTIAL_NAME.test(name)) {
      throw new Error(`writeCredentialsCommand: ungültiger Variablenname ${name}`);
    }
  }
  if (names.length === 0 && plainNames.length === 0) {
    throw new Error('writeCredentialsCommand: keine Variable genannt');
  }

  // Die Namen kommen aus der Allow-Liste und sind auf `[A-Za-z0-9_]` geprüft —
  // in einem regulären Ausdruck ist daran nichts zu escapen. `plainNames` sind
  // die Variablen, die ein Hook ohne `SAVED_` führt (`DnsProvider.plainNames`).
  const saved = names.length > 0 ? `SAVED_(${names.join('|')})` : '';
  const plain = plainNames.length > 0 ? `(${plainNames.join('|')})` : '';
  const pattern = `^(${[saved, plain].filter(Boolean).join('|')})=`;

  return [
    'set -e',
    `conf=${ACCOUNT_CONF}`,
    'tmp="$conf.strix-new"',
    // Die Datei legt Strix beim Start an (`ensureHome`), nicht dieses Kommando.
    'test -f "$conf" || { echo "account.conf fehlt" >&2; exit 3; }',
    'umask 077',
    /* `grep -v` meldet 1, wenn KEINE Zeile übrig bleibt — bei einer Datei, die
     * nur aus den herausgefilterten Zeilen besteht, ist das der Normalfall und
     * kein Fehler. Unter `set -e` bräche der Vorgang dort ab; ein blindes
     * `|| true` verschluckte dafür den echten Fehler (2), und dann stünde eine
     * leere `account.conf` da, also jede andere Zugangsdatum weg. Deshalb wird
     * der Code angesehen statt weggeworfen. */
    'set +e',
    `grep -vE ${shellQuote(pattern)} "$conf" > "$tmp"`,
    'rc=$?',
    'set -e',
    '[ "$rc" -le 1 ] || { echo "account.conf ist nicht lesbar" >&2; exit 4; }',
    // stdin: die neuen Zeilen. Leerer stdin heißt entfernen — dann bleibt es
    // beim Herausfiltern oben.
    'cat >> "$tmp"',
    'cat "$tmp" > "$conf"',
    'rm -f "$tmp"',
  ].join('\n');
}

/** Nur für das Muster im Kommando. `lib/shell.ts` zu importieren hieße, diese
 *  Datei an eine zu hängen, die das Formular nicht laden soll — sie ist rein,
 *  damit Route und Dialog dieselbe Prüfung benutzen. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
