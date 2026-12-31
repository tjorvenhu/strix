# Strix

(Das Projekt hieß bis 0.6 und in 0.7 anders. Beide Namen stehen in `bin/legacy-name.mjs`,
auch die Doku nennt sie nicht. Die wenigen anderen Stellen, an denen sie stehen dürfen:
[`docs/betrieb.md`](docs/betrieb.md), „Installationen von vor der Umbenennung".)

Weboberfläche für **ein** HAProxy, das im selben Compose-Stack läuft. Zertifikate
stellt Strix selbst über ACME aus, alles Weitere (Grundkonfiguration, Konto bei der
Zertifizierungsstelle, Updates der Abbilder) richtet es selbst ein. Gedacht für
`docker compose up -d` auf dem Server, der der Reverse-Proxy sein soll.

Next.js (App Router) mit TypeScript strict, pnpm. Drei Container: Strix, HAProxy
(offizielles Abbild) und Postgres.

## Wo was steht

| Wenn du hier arbeitest | Lies vorher |
|---|---|
| `lib/haproxy/`, `app/(app)/reverse-proxy/`, `components/reverse-proxy/` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md): dort steht zu fast jeder Zeile, warum die naheliegende Lösung einmal danebenging |
| `lib/acme/` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Der ACME-Client" und „Wildcards": warum das Ablageformat das von acme.sh ist, wie gewartet und erneuert wird |
| `lib/haproxy/healthcheck.ts`, `path-rewrite.ts`, `compression.ts`, `countries.ts` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), die gleichnamigen Abschnitte ab „Der Healthcheck“ |
| `lib/haproxy/lock-exceptions.ts` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Ausnahmen von der Sperre“ |
| `lib/haproxy/custom-lines.ts`, `custom-check.ts` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Eigene HAProxy-Zeilen“: was nicht geht und warum nur „Alles“ sie ändert |
| `lib/haproxy/user-lock.ts`, `site-access-refresh.ts`, `lib/auth/site-access.ts`, `site-login.ts`, `app/api/access/` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Die Sperre auf Benutzer" |
| `lib/portal/`, `lib/haproxy/portal*.ts`, `app/api/access/portal/`, `app/(app)/captive-portal/`, `components/portal/` | [`docs/captive-portal.md`](docs/captive-portal.md): warum HAProxy das Ende einer Freischaltung selbst kennt, woher die Adresse kommt, was je Knoten bleibt |
| `lib/haproxy/user-headers*.ts`, `strip-headers.ts` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Den Benutzer an das Ziel weitergeben“: warum Kopfzeilen immer entfernt werden und nur mit Anmeldung gesetzt |
| `lib/haproxy/listeners.ts`, `edge.ts`, `passthrough.ts`, `client-cert.ts`, `crl.ts`, `send-proxy.ts` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Was an Port 80 und 443 dazukommt“ und die drei Abschnitte danach: Client-Zertifikate, TLS durchreichen, PROXY-Protokoll |
| `lib/takeover/`, `lib/haproxy/trial-ports.ts`, `app/api/haproxy/takeover/`, `app/api/haproxy/trial/` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Ein HAProxy vom Host übernehmen“ und „Probe auf anderen Ports“ |
| `lib/geoip/`, `lib/haproxy/origins*.ts`, `app/(app)/besucher/` | [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Die Länder rechnet Strix im eigenen Prozess“, und [`docs/schutzregeln.md`](docs/schutzregeln.md), „Sperrlisten“: woher ein Besucher kommt, eine Quelle für Auskunft und Sperre |
| `lib/dns/`, `app/(app)/dns/` | [`docs/dns.md`](docs/dns.md) |
| `app/api/internal/haproxy/` | [`docs/reverse-proxy-api.md`](docs/reverse-proxy-api.md) |
| `app/api/internal/` außerhalb von `haproxy/`, die `actions.ts`/`*-actions.ts` in `lib/` | [`docs/strix-api.md`](docs/strix-api.md), dazu [`docs/mcp.md`](docs/mcp.md), „Keine eigene Logik in den Werkzeugen" und „Was es bewusst nicht gibt" |
| `app/api/mcp/`, `lib/mcp/`, `lib/haproxy/api-actions.ts` | [`docs/mcp.md`](docs/mcp.md), dazu [`docs/reverse-proxy-api.md`](docs/reverse-proxy-api.md) und [`docs/strix-api.md`](docs/strix-api.md) |
| `lib/docker/`, `lib/updates/`, `lib/bootstrap.ts`, `Dockerfile`, Compose, `install.sh` | [`docs/betrieb.md`](docs/betrieb.md) |
| `lib/sync/`, `app/api/sync/`, `app/(app)/abgleich/`, `withProxyLock` in `lib/haproxy/provision.ts` | [`docs/hochverfuegbarkeit.md`](docs/hochverfuegbarkeit.md): Hauptknoten und Folgeknoten, was übertragen wird, warum ein Folgeknoten nichts ändert |
| `app/setup/`, `app/api/setup/`, `lib/setup/`, `lib/address-move/`, `lib/haproxy/challenge.ts` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Ersteinrichtung", und [`docs/reverse-proxy.md`](docs/reverse-proxy.md), „Interne Installation" |
| `lib/db/`, `lib/setup-db.ts`, `bin/strix-admin.mjs` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Postgres" |
| `lib/legacy/`, `lib/db/legacy.ts`, `bin/legacy-name.mjs` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Installationen von vor der Umbenennung" |
| `lib/haproxy/shield.ts`, `shield-actions.ts`, `bot-page.ts`, `bans.ts`, `blocklist*.ts`, `rejections*.ts`, `experimental.ts`, `app/(app)/reverse-proxy/schutz/`, `app/api/haproxy/shield/` | [`docs/schutzregeln.md`](docs/schutzregeln.md): Angriffsmuster, Sperren auf Zeit, auffälliges Verhalten, Sperrlisten, Bot-Prüfung, warum jemand abgewiesen wurde, der Schalter für Experimentelles |
| `lib/audit.ts`, `lib/audit-log/`, `lib/db/audit-query.ts`, `app/(app)/protokoll/`, `app/api/audit/`, `app/api/internal/audit/` | [`docs/protokoll.md`](docs/protokoll.md): Lesen, Export, Weiterleitung an ein SIEM, Aufbewahrung, was nur mit Sitzung geht |
| `lib/notifications/`, `components/notifications/`, `app/api/notifications/` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Benachrichtigungen“ mit „Kanäle“: die Adresse eines Webhooks ist ein Geheimnis und steht in keiner Meldung |
| `lib/backup/`, `app/(app)/backup/` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Sicherung“, auch für „HAProxy ohne Strix“ |
| `lib/branding/`, `app/(app)/system/darstellung/`, `app/branding.css`, `ui/primitives/Logo.tsx` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Darstellung" |
| `lib/access.ts`, `lib/auth/roles.ts`, `app/api/users/`, `components/useAllowed.ts` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitt „Rollen der Konten“ |
| `lib/auth/oidc/`, `lib/auth/groups.ts`, `group-actions.ts`, `components/users/`, `app/api/identity-providers/`, `app/api/user-groups/` | [`docs/betrieb.md`](docs/betrieb.md), Abschnitte „Benutzergruppen“ und „Anmeldung über OIDC“: eine Rückkehradresse für alle Websites, wann eine Änderung beim Anbieter wirkt, warum ein Konto mit Passwort bleibt |
| `lib/auth/`, `lib/session.ts`, `lib/two-factor.ts`, `app/api/auth/`, `app/api/account/` | die Köpfe der Dateien: dort steht zu jeder Stelle, warum sie so ist |
| `ui/`, `components/`, jede Seite unter `app/`, `app/globals.css`, `app/strix.css` | [`docs/oberflaeche.md`](docs/oberflaeche.md): Seitenkopf, lange Texte hinter dem „i", Wortwahl, Meldungen, Layout. Dazu unten „Regeln, die überall gelten", Punkte „Oberfläche" und „Design" |
| `README.md`, `README.en.md`, `docs/installation*.md`, `docs/images/` | Beide Sprachen gemeinsam ändern. Die README zeigt und wirbt, Anleitungen stehen in `docs/installation*.md`. Aufnahmen nur mit Beispieldaten (`example.org`, Dokumentations-IPs) |
| `lib/i18n/`, jeder Text für Nutzer (Seiten, Meldungen, Datum, Zahlen) | [`docs/i18n.md`](docs/i18n.md): `t()`, `msg()`, Wörterbuch, Glossar |

## Wie Strix gebaut ist

- **Hochverfügbarkeit ist ein Abgleich, keine Serverliste** (`lib/sync/`,
  abschaltbar, Vorgabe aus): zwei vollständige Installationen, der Hauptknoten
  überträgt `/etc/haproxy` und den Ordner der Zertifikate an die Folgeknoten, dazu
  als Datenteil Konten, Einstellungen, DNS-Zonen, CNAME-Wege und API-Keys
  (`lib/sync/data.ts`). Ein Folgeknoten ändert daran nichts,
  gesperrt in `withProxyLock` und `startHaproxyRun`, für den Datenteil mit
  `assertDataWritable`. Was nur dieser Knoten an sich tut, nimmt
  `withProxyLockLocal`. Statistik, Protokoll, Sicherung und Updates bleiben
  je Knoten.
- **Eine Maschine, und zwar diese.** Es gibt keine Serverliste und kein SSH.
  `lib/ssh.ts` führt Kommandos lokal im eigenen Container aus und heißt nur so,
  weil `lib/haproxy/` die Funktion unter diesem Namen aufruft (`sshExec`).
  `lib/helpers.ts` kennt genau einen Server (`LOCAL_SERVER_ID`, `getServer`).
  `serverId` in Routen und Läufen ist immer dieser, in der API darf sie fehlen.
  In der Oberfläche gibt es keine Auswahl einer Maschine.
- **„Auf der Maschine" heißt: im Strix-Container.** Er teilt sich `/etc/haproxy`,
  `/run/haproxy` (Sockets) und das Log über Volumes mit dem HAProxy-Container
  (auf dem Server Unterordner von `STRIX_STORAGE`, Vorgabe `data/` neben
  `docker-compose.yml`).
  `haproxy …` im Strix-Container ist ein Verweis auf `bin/strix-ctl.mjs` und läuft
  im HAProxy-Container, `strix-reload` lädt über den Master-Socket neu und meldet,
  ob der neue Prozess steht. Kein `systemctl`.
- **Strix richtet HAProxy selbst ein:** Grundkonfiguration
  (`lib/haproxy/base-config.ts`, nur wenn `haproxy.cfg` fehlt), Fehlerseiten,
  Platzhalter-Zertifikat, Konto bei der Zertifizierungsstelle (`lib/bootstrap.ts`). Danach
  ist `haproxy.cfg` die Wahrheit: gelesen wird bei jedem Aufruf aus der Datei,
  es gibt keine Kopie in der Datenbank. Eine frische Installation hat keine
  Gruppe: die erste entsteht mit dem ersten Ziel (`STANDARD`), dazu `STRIX`, wenn der
  Assistent die Oberfläche als Ziel einrichtet.
- **Zertifikate stellt Strix selbst aus** (`lib/acme/`, ACME ohne fremdes Programm) und
  erneuert sie täglich (`renew.ts`). Abgelegt wird im Format von acme.sh unter
  `/root/.acme.sh`, das bis 0.8 ausstellte: kein Umzug, und der Weg zurück bleibt offen.
- **Die Ersteinrichtung ist ein Assistent** (`app/setup/`, `lib/setup/`): Konto,
  Art der Installation, intern der DNS-Anbieter, Adresse der Oberfläche, Ausführen.
  Er fragt nur, was er zum Einrichten braucht (`setupPath`). Die
  Art (`exposure` in den Einstellungen) entscheidet, wie Zertifikate
  ausgestellt werden: `internal` heißt DNS-01 für jedes, `public` HTTP-01 und
  DNS-01 nur für Wildcards. Die eine Regel dafür steht in
  `lib/haproxy/challenge.ts`, die Routen geben die Art an den Vorgang mit
  (`challengeFor` in `lib/settings.ts`). Dazu kommt, woher Zertifikate kommen
  (`certificateSource`: über ACME oder nur hochgeladen) und bei welchem
  ACME-Server beantragt wird (`acmeDirectory`, mit `acmeHttpReachable` geht
  HTTP-01 auch intern). Hochgeladene Zertifikate sind PEM-Dateien in
  `/etc/haproxy/certs`, die Strix nicht ausgestellt hat (`lib/haproxy/cert-upload.ts`).
- **DNS bei zwölf Anbietern** (`lib/dns/`): je eine Datei hinter einer Schnittstelle
  (`provider.ts`), darunter ein eigener Nameserver über RFC 2136
  (`rfc2136.ts`, TSIG) und Infoblox (`infoblox.ts`, WAPI). Nicht alle zählen
  auf: wer liest, gibt Domain und Namen mit. Die Zugänge der Zonen
  liegen verschlüsselt in der Datenbank, die Einträge werden bei jedem Aufruf
  vom Anbieter gelesen.
  Hetzner, deSEC, Route 53 und Azure rechnen in RRSets, die Abbildung auf
  einzelne Einträge steht in `hetzner-rrsets.ts` und `rrset-provider.ts`.
  Einen Zugang richtet nur `connectZone` ein (`connect.ts`), auch der Assistent. Wo Strix keinen Zugang hat, zeigt für
  Zertifikate ein einmal angelegter CNAME in eine angebundene Zone oder zu einem
  acme-dns-Server (`delegation.ts`, Kennung `dns_delegation`).
- **Postgres als Dokumentenspeicher** (`lib/db/postgres-driver.ts`,
  `lib/db/sql.ts`). Je Collection eine Tabelle mit dem Dokument als `jsonb`, ein
  neues Feld braucht keine Migration. Wonach gefiltert wird, gehört in
  `INDEXES`. Postgres ist der dritte Container im Stack, ohne Netz, erreichbar
  nur über einen Unix-Socket.
- **Anmeldung über Better-Auth** (`lib/auth/config.ts`, `lib/auth/users.ts`,
  `lib/session.ts`). Der Kern liegt unter `lib/auth/core/`, seine Tabellen
  (`auth_*`) legt `lib/db/auth-tables.ts` an. Die Adresse von Strix steht nicht
  in der Umgebung, sondern in den Einstellungen (`publicUrl`), und `auth()` baut
  die Instanz danach.
- **Vier Rollen** (`lib/access.ts`): „Alles“, „Reverse-Proxy“, „Nur lesen“ wie bei den API-Keys,
  dazu „Nur Websites“, das nur durch die Anmeldung vor Websites kommt
  (`lib/haproxy/user-lock.ts`). Eine Tabelle (`ROUTES`) sagt je Route, was sie verlangt, für
  Konten, Keys und die Oberfläche.
- **Der zweite Faktor ist freiwillig** (`lib/two-factor.ts`): wer keinen hat, ist
  nach dem Passwort angemeldet. **Passkeys gibt es nur, wenn die Adresse von
  Strix und ein SMTP-Konto eingerichtet sind** (`lib/auth/passkey-rules.ts`,
  `requirePasskeys()`).
- **Die Geheimnisse entstehen beim ersten Start** und liegen im Daten-Volume
  (`lib/secrets.ts`). `encryptionKey` darf sich nie ändern.

## Regeln, die überall gelten

- **`lib/shell.ts` ist nicht optional.** Jedes Kommando entsteht aus einem argv
  (`buildCommand`, `withEnv`, `withStdin`), nie als zusammengesetzter Text.
- **Alles geht über `lib/db`.** Kein `postgres` außerhalb von `lib/db/`. Zwei
  Ausnahmen: `lib/auth/config.ts` reicht die Verbindung an den Anmeldedienst
  weiter, und `bin/strix-admin.mjs` läuft ohne den Server.
  `listDocuments` ohne `Query.limit` liefert 25 Zeilen, wer alles will, nimmt
  `listAll`.
- **Die Docker-Engine nur über `lib/docker/`.** `engine.mjs` und `replace.mjs`
  sind reines JavaScript ohne Abhängigkeiten, weil `bin/strix-ctl.mjs` sie ohne
  Build benutzt.
- **Ehrliche Nullwerte.** `updateAvailable: null` heißt unbekannt, nicht
  „aktuell". Eine leere `ss`-Ausgabe heißt unbekannt, nicht „alle Ports frei".
- **Routen:** `requireCsrf` → `requireSession(request)` → Logik → `logAudit` → `ok()`,
  alles in `try/catch` mit `handleError(err)`. Kann eine Route HAProxy neu
  laden, steht `onlyOnce` darum (`lib/answers.ts`). Jede Route steht mit ihrem Recht in
  `ROUTES` (`lib/access.ts`). Die Routen unter
  `app/api/internal/` nehmen statt der Sitzung ein Token (`requireServiceToken`) und
  stehen schreibend in `idempotent` (`lib/idempotency.ts`).
  Was Oberfläche, interne API und MCP gemeinsam können, steht als Funktion in
  `lib/` (sie schreibt auch das Audit) und wird nicht in eine Route kopiert.
- **Oberfläche:** `apiFetch` aus `useApp()`, nie nacktes `fetch`. `<Select>`
  statt `<select>`, `useConfirm()` statt `confirm()`, Schalter ist
  `.toggle-switch` in einem `label`. Meldungen nach einer Handlung sind Toasts,
  ein laufender Vorgang ist die Karte unten rechts (`startRun`), grob
  beschrieben: Kommandos stehen nur unter „Technische Details".
  Jede Seite aktualisiert sich selbst (`usePolling`, `useNow`). Eine lange
  Seite mit getrennten Themen bekommt Reiter aus `components/AreaTabs.tsx`
  (`?bereich=` in der Adresse, Punkt für Ungespeichertes). Eine
  Client-Komponente importiert nichts, was `lib/db`, `lib/ssh` oder `lib/docker`
  erreicht (nur `import type`).
- **Jede Einstellung hat genau einen Ort.** Was nur große Umgebungen brauchen
  (`lib/enterprise-features.ts`), zeigt die Oberfläche erst, wenn es unter „Allgemein“ einzeln
  eingeschaltet oder schon eingerichtet ist, API und MCP immer.
- **Was Besucher fälschlich aussperren kann, ist experimentell:** es trägt
  `ExperimentalBadge` und hängt an seiner Kachel unter „Experimentelle Funktionen" in
  „Allgemein" (`lib/haproxy/experimental-features.ts`). Ist sie aus, darf es nicht wirken.
- **IP-Adressen und Konten stehen nie als nackter Text da:** `AddressButton` und `AccountButton`
  (`components/DetailLinks.tsx`). Neue Reiter und Einstellungen kommen in die Suche (`components/shell/searchIndex.ts`).
- **Einheitlich, auf jeder Seite** ([`docs/oberflaeche.md`](docs/oberflaeche.md)):
  Der Titel einer Seite ist ihr Name in der Seitenleiste, Unterseiten nehmen
  `PageHeading`. Eine Erklärung über 72 Zeichen steht hinter dem „i"
  (`InfoHint`), sichtbar bleiben nur Warnungen und Folgen
  (`tests/ui/long-text.test.ts`). Wegnehmen heißt „Entfernen", nie „Löschen".
  Ein Serverfehler nach dem Absenden ist ein Toast, ein unbekannter Fehler
  nennt nur eine Kennung mit „Anzeigen": was der Benutzer lesen soll, wirft die
  Route als `ApiError`.
- **Layout:** Karten in einer Reihe schließen bündig ab, der Abstand ist überall
  `--gap`, und keine bleibt dabei halb leer. Kanten liegen untereinander: jede Kante einer
  Reihe trifft eine der Reihe darüber, Titel nebeneinander stehen auf einer Höhe. Was mit den Daten wächst, steht in
  der breiten Spalte, kurze Karten übereinander in einer schmalen daneben. Raster brechen
  nach der Breite um. Vor „fertig" jede geänderte Seite in drei Breiten
  ansehen (1440, 1024, 400) und mit vielen wie mit wenigen Einträgen.
- **Design:** `ui/` ist das Design von Strix: Rahmen (`ToolShell`, Seitenleiste),
  Bausteine (`ui/tool/`, `ui/primitives/`, `ui/charts/`, `ui/auth/`), die
  Stylesheets hinter `ui/css/tool.css`, der Rahmen der Mails (`ui/mail/`) und
  die Fehlerseiten (`ui/static/`). Erst dort nachsehen, dann bauen.
  `app/globals.css` und `app/strix.css` halten nur, was einzelne Seiten
  brauchen. Farben und Abstände über die CSS-Variablen, keine Hex-Literale: jede steht als `light-dark(hell, dunkel)` in `ui/css/08-shell-tokens.css`, und jede Seite muss in beiden stimmen.
  Die Klassennamen der Seiten prüft `tests/ui/css-classes.test.ts` gegen die
  Stylesheets.
- **Texte:** UI-Texte und Fehlermeldungen deutsch, Code englisch. Kurze,
  konkrete Sätze, keine Gedankenstriche in Texten für Nutzer. Icons aus
  `lucide-react`, keine Emoji. Jeder Text für Nutzer geht über `t()` (Seite),
  `msg()` (Meldung einer Route) oder `msgid()`, Datum und Zahlen über
  `lib/i18n/format.ts`; Englisch steht in `lib/i18n/en/`. Siehe
  [`docs/i18n.md`](docs/i18n.md).
- Kennungen, die in `haproxy.cfg` oder auf der Platte stehen (`strix_lock_…`, die ACLs `lock_…`, `pass_…`, `allow_…`, `strix_others_…` und `portal_…`,
  `/etc/haproxy/strix-lock`, `/etc/haproxy/strix-ca/<name>.pem` und `.crl`, `/etc/haproxy/strix-mtls/domains.list`, `/etc/haproxy/strix-geo`,
  `/etc/haproxy/strix-shield`, `/etc/haproxy/strix-portal`, `/etc/haproxy/strix-identity/users.map`, die Variablen `txn.strix_…`, `strix_blocked_…`, `strix_allowed_countries`, die Backends `strix_bans`, `strix_watch` und
  `strix_caught`, Cookie `strix_bot`, Cookie `strix_user`, Cookie `strix_portal`, die Cookies `strix_oidc_…`, das Backend `strix_login` und die Pfade
  `/.strix/anmelden`, `/.strix/abmelden`, `/.strix/rueckkehr`, `/.strix/portal` und `/.strix/adresse`, die Gruppe `STRIX`, Cookie `STRIXSRV`, bei Zertifikaten `dns_delegation`, die ACLs `strix_mtls` und `sni_…`, `strix_sni`, `strix_https`, Kennungen mit `tls_` vorn, der Socket `strix-https.sock`, die Marken in `listeners.ts`, die Kommentare `# STRIX PROBE:`, `# STRIX SNI:` und `# BEGIN EIGENE ZEILEN`, `.strix-original`),
  werden nicht einfach umbenannt: bestehende Konfigurationen hängen daran. Eine
  Umbenennung braucht eine Umstellung in `lib/legacy/config.ts`.

## Fertig heißt

```
pnpm lint && pnpm typecheck && pnpm test
```

`pnpm test` braucht eine echte Bash im PATH (unter Windows: aus Git Bash starten).
Die Tests gegen die Datenbank (Treiber, Konten, `strix-admin`) laufen nur, wenn
`TEST_DATABASE_URL` auf ein Postgres zeigt, sonst werden sie übersprungen und
sagen das. Wie man eines startet, steht in `tests/helpers/test-database.ts`.
Was nur ein echtes HAProxy zeigen kann (Passwortsperre, Fehlerseiten), prüft
`pnpm haproxy:verify-pages` mit Docker, HTTPS zum Ziel `pnpm haproxy:verify-tls`, die Schutzregeln `pnpm haproxy:verify-shield`, Healthcheck, Reserve, Umschreiben, Komprimierung und Länder `pnpm haproxy:verify-options`, die Sperre auf Benutzer `pnpm haproxy:verify-access`, Benutzer in Kopfzeilen `pnpm haproxy:verify-headers`, angemeldete Adressen `pnpm haproxy:verify-portal`, Client-Zertifikate, TLS durchreichen und PROXY-Protokoll `pnpm haproxy:verify-edge`, die ganze Konfiguration mit jedem Zusatz `pnpm haproxy:verify-config`,
den Abgleich zwischen Knoten (anwenden, ablehnen,
zurücktauschen) `pnpm sync:verify`, DNS über RFC 2136 gegen BIND `pnpm dns:verify`,
das Ausstellen von Zertifikaten gegen Pebble, BIND und acme-dns `pnpm acme:verify`, die Anmeldung über einen Anbieter gegen Keycloak `pnpm oidc:verify`. Den ganzen Stack lokal:
`docker compose -f docker-compose.dev.yml up -d --build`.
