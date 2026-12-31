# Betrieb: Container, Ersteinrichtung, Updates

Strix bringt HAProxy mit. Hier steht, wie die Container zusammenhängen, was beim
ersten Start geschieht und wie Updates, Benachrichtigungen und Sicherung
ablaufen.

## Die Container, ein Ordner mit Daten

| Container | Abbild | Aufgabe |
|---|---|---|
| `strix` | `ghcr.io/tjorvenhu/strix` | Oberfläche, Scheduler, Zertifikate, das Kommando `strix-ctl` |
| `strix-haproxy` | `haproxy:3.4.11` (offiziell, unverändert; die Fassung steht fest, siehe „Updates“) | HAProxy |
| `strix-postgres` | `postgres:17-alpine` (offiziell, unverändert) | Die Datenbank von Strix |

Alle Daten liegen in einem Ordner auf dem Server: `STRIX_STORAGE`, ohne Angabe
`data` neben `docker-compose.yml` (mit dem Installationsskript also
`/opt/strix/data`). Die Container bekommen seine Unterordner einzeln eingebunden:

| Unterordner | In `strix` | In `strix-haproxy` | In `strix-postgres` | Inhalt |
|---|---|---|---|---|
| `strix/` | `/data` | | | `secrets.json`, Zähler der Anmeldeversuche |
| `haproxy/` | `/etc/haproxy` | `/etc/haproxy` (nur lesend) | | `haproxy.cfg`, `certs/`, `errors/`, `strix-lock/`, `strix-geo/`, `strix-ca/`, `strix-shield/`, `strix-identity/`, `strix-mtls/`, Sicherungen |
| `run/haproxy/` | `/run/haproxy` | `/run/haproxy` | | `admin.sock` (Stats), `master.sock` (Neuladen) |
| `log/` | `/var/log/haproxy` | | | `haproxy.log`, der Mitschnitt für die Statistik |
| `acme/` | `/root/.acme.sh` | | | Konten bei den Zertifizierungsstellen, Zertifikate, DNS-Zugangsdaten. Das Format ist das von acme.sh, siehe [`reverse-proxy.md`](reverse-proxy.md), „Der ACME-Client“ |
| `postgres/` | | | `/var/lib/postgresql/data` | Die Datenbank: Konten, Sitzungen, Passkeys, Einstellungen, Protokoll, Statistik |
| `run/postgres/` | `/var/run/postgresql` | | `/var/run/postgresql` | Der Unix-Socket von Postgres, sonst nichts |

**Ordner statt Docker-Volumes**, damit auf dem Server sichtbar ist, wo alles
liegt, und damit sich der Ort wählen lässt (eine eigene Platte, ein Ordner, den
ohnehin jemand sichert). Die Sockets liegen mit darin: das geht, weil der
Ordner auf einem Linux-Dateisystem liegt. `docker-compose.dev.yml` und
`scripts/verify/compose.yml` bleiben bei Volumes, unter Docker Desktop trägt ein
eingebundener Ordner des Rechners keinen Unix-Socket.

**`install.sh`** legt den Ordner nur für root lesbar an (dort liegen private
Schlüssel, die Container brauchen den Zugang von außen nicht) und schreibt eine
Kennung hinein (`.strix-storage`). An ihr erkennt `--uninstall`, dass der Ordner
Strix gehört. Gelöscht werden dort nur die Unterordner aus der Tabelle: liegt
daneben etwas anderes, etwa ein Ordner mit Sicherungen, bleibt es liegen. Ein
Abbild entfernt `--uninstall` nur, wenn kein anderer Container daraus läuft,
und fragt das vorher ab: trägt ein Abbild zwei Namen, löst `docker image rm`
den einen auch dann, wenn ein fremder Container unter ihm läuft.

**Ein zweiter Webserver, der mit dem Server startet,** fällt erst nach dem
nächsten Neustart auf: wer Caddy, nginx oder Apache nur anhält (`systemctl
stop`), hat die Ports jetzt frei, und nach dem Neustart nimmt der Dienst sie
wieder, bevor Docker HAProxy startet. HAProxy meldet dann `cannot bind socket
(Address already in use)` und startet in einer Schleife neu. `install.sh` fragt
deshalb `systemctl is-enabled` für die üblichen Dienste ab (`boot_web_servers`)
und bietet an, sie abzuschalten. Die Übersicht sagt denselben Grund in Worten,
wenn er in der Ausgabe des Containers steht.

**Wer beim Entfernen im Ordner der Installation steht**, steht danach in einem
Ordner, den es nicht mehr gibt. Das Skript sagt das am Ende („bitte mit `cd`
herauswechseln"): herausholen kann es die Shell des Aufrufers nicht. Wird es
von dort aus erneut gestartet, meldet die Shell `getcwd() failed`, bevor das
Skript beginnt. Es arbeitet dann von `/` aus weiter und erklärt die Zeile
(`START_DIR`, `note_gone_dir`).

**Umzug aus 0.2.0.** Bis dahin lagen die Daten in Docker-Volumes, benannt nach dem
früheren Namen (siehe „Installationen von vor der Umbenennung“). Findet
`install.sh` das Volume der Datenbank und noch keine Datenbank im Ordner, hält es den Stack an und kopiert die Volumes
hinein, bevor es mit der neuen `docker-compose.yml` startet. Die Volumes bleiben
liegen, bis jemand sie löscht. Wer von Hand aktualisiert (`docker compose pull`
mit neuer `docker-compose.yml`), ohne das Skript, stünde vor einem leeren Strix.

Dieselben Pfade in Strix und HAProxy sind der Punkt: `lib/haproxy/` schreibt
`/etc/haproxy/haproxy.cfg.strix-new` und lässt `haproxy -c -f` darauf laufen,
und das Kommando findet die Datei im anderen Container unter demselben Namen.

**Strix und HAProxy laufen im Netz des Hosts** (`network_mode: host`). HAProxy, weil eine
TCP-Weiterleitung jeden Port der Maschine belegen kann und ein veröffentlichter
Port ein neu angelegter Container wäre. Strix, weil es die HTTP-01-Anfrage
auf `127.0.0.1:8888` beantwortet (HAProxy leitet sie dorthin) und weil `ss -Hltn`
die Ports des Servers zeigen muss, nicht die eines Container-Netzes. Das gibt es
nur unter Linux. `docker-compose.dev.yml` stellt dasselbe Bild für Docker
Desktop nach: HAProxy teilt sich das Netz mit dem Strix-Container.

**HAProxy startet als root** (`user: root` in Compose), um 80 und 443 im Netz
des Hosts zu binden, und gibt die Rechte danach ab (`user haproxy` in der
Konfiguration). Es behält nur `cap_net_bind_service`, für HTTP/3 (siehe
[`reverse-proxy.md`](reverse-proxy.md), „Warum die Grundkonfiguration so
aussieht“). Im Netz des Hosts greift die Erleichterung nicht, mit der Docker
sonst unprivilegierten Containern niedrige Ports erlaubt.

## Postgres

Die Anmeldung läuft über Better-Auth (`lib/auth/`, mit Passkeys), und das setzt
eine SQL-Datenbank voraus. Damit es bei einer Datenbank bleibt, liegen auch alle
anderen Daten von Strix dort (`lib/db/`).

**Kein Netz, kein Port, kein Passwort.** Der Container läuft mit
`network_mode: none`, Postgres lauscht nur auf seinem Unix-Socket
(`listen_addresses=''`). Der Socket liegt im Ordner `run/postgres`, den Strix
unter demselben Pfad einbindet. Wer den Socket erreicht, ist Strix, deshalb
`POSTGRES_HOST_AUTH_METHOD: trust`: ein Passwort schützte hier vor niemandem
und wäre nur ein Wert mehr, der in einer Umgebungsvariable steht. Von außen
führt kein Weg zur Datenbank. Strix läuft als root und darf den Socket deshalb
öffnen, obwohl dessen Verzeichnis dem Benutzer `postgres` gehört.

**Die Hauptversion steht fest** (`postgres:17-alpine`, kein `latest`). Postgres
liest das Datenverzeichnis einer älteren Hauptversion nicht: ein Sprung von 17
auf 18 braucht einen Umzug der Daten (`pg_upgrade`, oder sichern und in eine
leere Datenbank einspielen). Neue Abbilder derselben Hauptversion holt
`docker compose pull`. Strix aktualisiert Postgres nicht selbst.

**Kleine Werte.** Strix ist ein Werkzeug mit einer Handvoll Benutzern und einer
Zeile Statistik je Minute und Abschnitt. Postgres läuft deshalb mit
`shared_buffers=32MB`, höchstens 20 Verbindungen, einem Autovacuum-Prozess,
ohne parallele Abfragen und ohne JIT, und Strix hält höchstens fünf Verbindungen
offen, die sich im Leerlauf nach 20 Sekunden schließen (`lib/db/postgres-driver.ts`).
Im Leerlauf belegt der Container damit rund 25 MiB, während einer Anfrage
kurzzeitig mehr.

**Was Strix dazu wissen muss**, alles mit Vorgabe:

| Variable | Vorgabe | Wofür |
|---|---|---|
| `STRIX_DATABASE_SOCKET` | `/var/run/postgresql` | Verzeichnis des Sockets |
| `STRIX_DATABASE_NAME`, `STRIX_DATABASE_USER` | `strix` | Datenbank und Benutzer |
| `STRIX_POSTGRES_CONTAINER` | `strix-postgres` | Name des Containers, für die Sicherung |
| `DATABASE_URL` | nicht gesetzt | Gewinnt, wenn gesetzt. Für Tests und die Entwicklung ohne Compose (TCP) |

**Tabellen.** Jede Collection aus `lib/types.ts` ist eine Tabelle mit vier
Spalten: Kennung, zwei Zeitstempel und das Dokument als `jsonb`. Ein neues Feld
braucht keine Migration. Wonach gefiltert wird, steht als Ausdrucksindex in
`INDEXES` (`lib/db/sql.ts`). Daneben stehen die sechs Tabellen des
Anmeldedienstes (`auth_*`), ausgeschrieben in `lib/db/auth-tables.ts`. Ein Test
vergleicht sie mit den Definitionen in `lib/auth/core/schema.ts` und sagt im
Kopf der Datei, was zu tun ist, wenn beide auseinanderlaufen. Alle Tabellen
entstehen beim Start, falls sie fehlen.

**Start.** `instrumentation.ts` wartet als Erstes bis zu 60 Sekunden auf
Postgres (`lib/setup-db.ts`) und legt dann die Tabellen an. Compose startet
Strix zwar erst, wenn Postgres gesund ist, nach einem Neustart des Servers kommt
Strix aber manchmal zuerst hoch. Antwortet Postgres in der Zeit nicht, steht der
Grund im Log und der Prozess beendet sich: Docker startet ihn neu und versucht
es damit wieder. `/api/health` meldet erst gesund, wenn die Datenbank bereit
ist.

**Prüfen.** Der Treiber wird gegen ein echtes Postgres getestet, sobald
`TEST_DATABASE_URL` gesetzt ist (`tests/helpers/test-database.ts`). Ohne die
Variable werden diese Tests übersprungen und sagen das in einer Zeile.

**Der Notweg.** `docker exec -it strix strix-admin users` zeigt die Konten,
`… reset-password <e-mail>` setzt ein neues Passwort, schaltet den zweiten
Faktor ab, entfernt die Passkeys und beendet die Sitzungen des Kontos. Das
Kommando spricht ohne die Oberfläche mit der Datenbank. `… disable-oidc` schaltet die
Anmeldung über fremde Anbieter aus. Vorher kommt der Weg
ohne Server: Wiederherstellungscodes des zweiten Faktors (`lib/two-factor.ts`,
`lib/recovery-codes.ts`), als HMAC in `two_factor` neben dem Geheimnis. Der
Schlüssel des HMAC ist aus `encryptionKey` abgeleitet: ein Abzug der Datenbank
allein reicht nicht zum Durchprobieren, und nach dem Zurückspielen einer
Sicherung gelten die Codes weiter, weil `secrets.json` mitkommt.

## Rollen der Konten: `lib/access.ts`, `lib/auth/roles.ts`

| Rolle | In der Oberfläche | Darf |
|---|---|---|
| `all` | „Alles“ | alles |
| `proxy` | „Reverse-Proxy“ | Ziele, TCP, Gruppen und Zertifikate lesen und ändern, dazu Übersicht, Statistik, Logs und Besucher ansehen |
| `read` | „Nur lesen“ | alles ansehen außer Geheimnissen, nichts ändern |
| `website` | „Nur Websites“ | sich vor Websites anmelden, die auf Benutzer beschränkt sind ([`reverse-proxy.md`](reverse-proxy.md), „Die Sperre auf Benutzer“), sonst nichts |

Die ersten drei heißen und bedeuten dasselbe wie die Rechte der API-Keys. Ein Unterschied ist
Absicht: ein Key mit „Reverse-Proxy“ liest weder Statistik noch Log, ein Konto schon. Wer ein Ziel
betreut, muss sehen, ob es läuft und wer es aufruft.

- **Eine Tabelle für alle:** `ROUTES` in `lib/access.ts` nennt je Route und Methode, was sie
  verlangt. `requireSession(request)` setzt sie für Konten durch, `requireServiceToken` für Keys.
  Eine Route ohne Zeile verlangt „Alles“, und `tests/security/access.test.ts` verlangt für jede eine.
- **Die Oberfläche fragt dieselbe Tabelle** (`useAllowed`): ein Knopf steht da, genau wenn seine
  Anfrage durchginge. `AccessLock` sperrt ein ganzes Formular und nimmt seine Knöpfe weg,
  `PageGate` ersetzt eine Seite, die ein Konto nicht lesen darf. Die Leiste und die Suche lassen sie weg.
- **„Nur lesen“ sieht keine Geheimnisse.** Werte von Headern und Zeilen, die nach einem Zugang
  aussehen, kommen als `***` (`withoutSecrets` in `lib/haproxy/config-secrets.ts`). Herunterladen
  von Sicherungen und `HAProxy ohne Strix` gelten als Schreiben: darin liegen private Schlüssel.
- **Eine geänderte Rolle gilt sofort.** Gelesen wird sie bei jeder Anfrage, nicht bei der Anmeldung.
  Die Anmeldung lehnt „Nur Websites“ zusätzlich mit `403` ab, damit dort der Grund steht.
- **Wer alles darf und nie gesperrt war, hat keine Zeile in `user_roles`**: so brauchen bestehende
  Konten keine Umstellung. Lässt sich die Tabelle nicht lesen, fliegt der Fehler weiter. Aus
  „nicht lesbar“ darf kein Konto werden, das alles darf. Eine Rolle, die diese Fassung nicht
  kennt, gilt als „Nur Websites“. Ältere Fassungen lesen jede Zeile so.
- **Beim Anlegen steht die Zeile vor dem Konto** (`createUser`), beim Entfernen fällt
  sie nach ihm: ein Konto, dem sie auch nur kurz fehlt, darf alles.
- **Es bleibt immer jemand mit „Alles“.** Das eigene Konto lässt sich weder umstellen noch
  entfernen, und beides geht nacheinander (`managing` in `lib/auth/users.ts`): sonst nähmen zwei
  Konten einander gleichzeitig die Rechte.
- **Für die Freigabe einer Website** bekommt „Reverse-Proxy“ nur Name und Adresse der Konten
  (`GET /api/haproxy/site-users`), nicht die Seite „Benutzer“.
- **Nicht in `user_state`:** den führt jeder Knoten selbst, die Rolle eines Kontos muss
  aber mit dem Abgleich mitgehen ([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)).
- `PATCH /api/users/<id>` setzt Rolle und ein neues Passwort (das beendet alle
  Sitzungen des Kontos) und schreibt `user_updated` ins Protokoll. API und MCP
  verwalten weiter keine Konten.
- **Ein neuer Zugang zu allem verlangt das eigene Passwort** (`requireOwnPassword`,
  `lib/auth/own-password.ts`): ein Verwalterkonto anlegen, ein Konto dazu machen, das
  Passwort eines anderen Verwalters setzen, einen API-Key mit „Alles“ anlegen oder dahin
  heben. Sonst machte jemand an einem offen stehenden Rechner aus einer Sitzung, die
  endet, einen Zugang, der bleibt. Rechte wegnehmen, sperren und entfernen geht ohne:
  das muss im Ernstfall schnell gehen. Dieselbe Funktion steht vor dem Abschalten des
  zweiten Faktors, neuen Wiederherstellungscodes, dem Herunterladen und Zurückspielen
  einer Sicherung und dem Sicherungsschlüssel. Alle teilen sich einen Zähler: fünf
  falsche in 15 Minuten, ein richtiges setzt ihn zurück.

**Gesperrt** ist keine Rolle, sondern ein Schalter daneben (`blocked` in `user_roles`): das Konto
bleibt mit allem, was daran hängt, meldet sich aber nirgends mehr an, und offene Sitzungen enden.
Gedacht für Konten, die über einen Anbieter kommen. Entfernt legte die nächste Anmeldung dort ein
neues an. Jede Sperre hinterlässt ein neues Zeichen in der Zeile (`blockMark`), das in den Stand des Kontos
eingeht (`generationOf`): nach dem Entsperren gilt auch vor Websites kein Cookie von davor.

**Ein Konto mit „Alles“ und eigenem Passwort bleibt immer** (`managing` in `lib/auth/users.ts`). Dass
der Handelnde alles darf, reicht dafür nicht: er kann es durch eine Benutzergruppe dürfen und sich
über einen Anbieter anmelden, der morgen ausfällt.

## Benutzergruppen: `lib/auth/groups.ts`, `group-actions.ts`

Eine Benutzergruppe hat von Hand zugeordnete Konten, Gruppen beim Anbieter, oder beides. Wer dazu
gehört, rechnet `groupsOf` (`lib/auth/oidc/rules.ts`) jedes Mal neu aus dem, was der Anbieter bei
der letzten Anmeldung geschickt hat (`user_identities`). Gespeichert ist die Mitgliedschaft
nirgends: eine geänderte Zuordnung gilt sofort. „Gruppe“ allein meint in Strix die Gruppe von
Zielen, deshalb heißt es überall „Benutzergruppe“.

- **Sie gibt Websites frei** (`lockGroups`, [`reverse-proxy.md`](reverse-proxy.md), „Die Sperre auf
  Benutzer“) und auf Wunsch eine Rolle in Strix. Es gilt die stärkere von beiden
  (`strongestRole`), eine Benutzergruppe nimmt nie etwas weg.
- **Dürfte danach jemand Neues alles, verlangt die Route das eigene Passwort** (`widensToAll`).
- Ein ausgeschalteter Anbieter zählt nirgends mit (`listIdentities`).

## Anmeldung über OIDC: `lib/auth/oidc/`

Eine der Enterprise-Funktionen (`oidc` in `lib/enterprise-features.ts`), für die Oberfläche und
für die Sperre auf Benutzer vor Websites. Ausgeblendet wird sie nur, solange kein
Anbieter eingetragen ist: eine laufende Anmeldung endet dadurch nicht. Benutzergruppen gehören nicht dazu, die
braucht man auch mit wenigen Konten.

| Datei | Was darin steht |
|---|---|
| `rules.ts` | Anbieter mit Anleitung, Prüfung der Eingaben, Gruppen aus dem Token, wer zugelassen ist. Rein |
| `protocol.ts` | Discovery, Anmeldeadresse, Token holen und prüfen |
| `flow.ts` | Der Ablauf mit Zettel und Rückkehradresse, für Oberfläche und Websites derselbe |
| `accounts.ts` | Vom Konto beim Anbieter zum Benutzer: finden, verbinden, anlegen |
| `surface.ts`, `trial.ts` | Sitzung an der Oberfläche, Verbinden unter „Konto“, Probe-Anmeldung |
| `providers.ts`, `own.ts` | Anbieter verwalten, eigene Verbindungen |

- **Warum nicht das fertige Plugin von Better-Auth.** Es legt Konten nach eigenen Regeln an, eröffnet
  immer eine Sitzung (vor einer Website gibt es keine) und kennt nur Anbieter, die beim Start
  feststehen. Benutzt werden seine Bausteine (`better-auth/oauth2`): die Anfrage mit PKCE und Nonce
  und die Prüfung des ID-Tokens. Verfahren ohne eigenen Schlüssel (`none`, `HS256`) nimmt Strix nie.
- **Eine Weiterleitungs-URI für alles:** `https://<adresse von strix>/.strix/rueckkehr`. Sie schickt
  den Browser nur dorthin weiter, wo die Anmeldung begann. Eingelöst wird der Code erst dort, mit dem
  Zettel aus dem Cookie `strix_oidc_…`, der Nonce und PKCE-Schlüssel verschlüsselt trägt. Ein
  untergeschobener Code trifft auf einen Browser ohne Zettel. `state` nennt die Website, ist
  unterschrieben, und die Rückkehradresse prüft noch einmal, dass vor ihr eine Anmeldung steht.
- **Von außen offen ist nur dieser Pfad**, auch wenn die Oberfläche gesperrt ist: `returnLines` in
  `lib/haproxy/user-lock.ts` setzt ihn vor alle Regeln, sobald ein Anbieter eingeschaltet ist und ein
  Ziel eine Benutzersperre hat. Erreichen Besucher die Adresse von Strix gar nicht, nimmt man unter
  „Anbieter“ die Domain eines Ziels (`oidcReturnHost`).
- **Ein Konto hängt an Anbieter und `sub`**, nie an der E-Mail-Adresse. Beim ersten Mal verbindet sich
  ein bestehendes Konto nur mit bestätigter Adresse, und eines mit „Alles“ nur aus der angemeldeten
  Sitzung unter „Konto“. Entra bestätigt keine Adressen: dort geht es immer nur so. Je Anbieter hat ein
  Benutzer eine Verbindung: eine dort neu vergebene Adresse erbt nicht das alte Konto.
- **Neue Konten** entstehen nur, wenn es am Anbieter eingeschaltet ist, und dürfen „Nur Websites“,
  also ohne Freigabe nichts. Der Anbieter muss die Adresse bestätigen (außer Entra, dort vergibt sie das
  Verzeichnis): ein Ziel bekommt sie als `Remote-User` und hielte sonst jeden für den, dessen Adresse er
  beim Anbieter eingetragen hat. Mail-Domains und Gruppen begrenzen jede Anmeldung, nicht nur die erste.
- **Ohne Passwort kein zweiter Weg.** Ein solches Konto bekommt weder Passkey noch Link zum
  Zurücksetzen: beides gälte noch, wenn der Anbieter es längst gesperrt hat. Wo sonst das eigene
  Passwort gefragt wird, zählt eine Anmeldung aus den letzten 15 Minuten, bei der der Anbieter wirklich
  gefragt hat (`external-session.ts`): „Neu anmelden“ verlangt `prompt=login` und `max_age=0`, geprüft
  wird `auth_time`. Schickt ein Anbieter die Angabe nicht, gilt, dass Strix gefragt hat.
- **Der zweite Faktor ist Sache des Anbieters.** Einer in Strix gilt nur für die Anmeldung mit Passwort.
- **Eigene Zertifizierungsstelle:** die unter „Zertifikate, Zertifizierungsstellen“ hochgeladenen gelten
  auch für den Anbieter (`lib/outbound.ts`).

**Wann eine Änderung wirkt.** In Strix sofort: ein gesperrtes oder entferntes Konto, eine geänderte
Benutzergruppe, ein ausgeschalteter Anbieter. Vor Websites nach dem nächsten Angleichen, also nach
Sekunden. Was sich **beim Anbieter** ändert, erfährt Strix erst bei der nächsten Anmeldung dort.
Deshalb gilt eine Anmeldung über einen Anbieter nur einen Tag statt einer Woche, an der Oberfläche
(`signInExternal` in `lib/auth/core`, das Ende prüft `lib/session.ts` am Token selbst) wie vor Websites (`EXTERNAL_SECONDS`). Wer schneller sein muss,
sperrt das Konto in Strix. Gibt der Anbieter keine Auskunft über Gruppen (Entra bei mehr als 200),
bleiben die zuletzt bekannten.

**Welche Sitzungen mit einem Anbieter enden.** Ausgeschaltet, entfernt, mit anderer Adresse oder unter „Konto“
getrennt: alle, die er eröffnet hat, auch bei Konten mit Passwort. Das Token nennt ihn (`openedBy` in
`external-session.ts`). Sitzungen mit Passwort oder über einen anderen Anbieter laufen weiter. Wer sich über den
Anbieter angemeldet hat und ihn selbst trennt, meldet sich danach mit Passwort neu an.

**Der Notweg.** Mindestens ein Konto mit „Alles“ hat immer ein Passwort. `strix-admin disable-oidc`
schaltet jeden Anbieter aus und beendet alle Sitzungen darüber, dazu die der Konten ohne Passwort.

**Geprüft** mit `pnpm oidc:verify` gegen Keycloak in Docker, mit eigener Zertifizierungsstelle, und mit
`tests/auth/oidc-flow.test.ts` gegen einen nachgestellten Anbieter (Fälschungen, Konten, Gruppen).
Entra, Google und Authentik sind nach ihrer Dokumentation gebaut und an keinem echten Konto erprobt.

## Der Docker-Socket

Strix bindet `/var/run/docker.sock` ein. Das ist voller Zugriff auf Docker und
damit auf den Host. Gebraucht wird er hierfür, und ohne ihn gibt es nichts davon:

- **Prüfen mit dem HAProxy, das läuft.** `haproxy -c` muss dieselbe Fassung sein,
  die die Datei danach lädt. Also `exec` im HAProxy-Container statt einer zweiten
  Installation im Strix-Abbild, die bei jedem Update auseinanderliefe.
- **Updates.** Abbild holen, Container ersetzen.
- **Das Log.** HAProxy schreibt auf stdout, Strix folgt dem Log des Containers.
- **Sicherung und Zurückspielen.** `pg_dump` im Postgres-Container und einmalige
  Helfer, die den Ordner auf dem Server sehen. Stirbt Strix, bevor es einen Helfer
  weggeräumt hat, holt der tägliche Durchgang das nach (`removeStaleHelpers`).

Die Engine wird nur über `lib/docker/` angesprochen (`engine.mjs`, HTTP über den
Socket, keine Abhängigkeit, kein Docker-CLI im Abbild).

## `strix-ctl`: prüfen und neu laden

`bin/strix-ctl.mjs` steht im Abbild hinter zwei Verweisen:

- `/usr/local/bin/haproxy` führt `haproxy <argumente>` im HAProxy-Container aus
  und reicht Ausgabe und Exit-Code durch. Läuft er nicht oder hängt er in einer
  Neustartschleife, geht `haproxy -c` trotzdem, in einem einmaligen Container aus
  seinem Abbild: sonst ließe sich die Konfiguration, an der er scheitert, nicht ersetzen.
- `/usr/local/bin/strix-reload` lädt neu. Über den Master-Socket
  (`-S /run/haproxy/master.sock`), denn der antwortet erst, wenn der neue Prozess
  steht oder gescheitert ist, und sagt welches (`Success=1` oder `Success=0` mit
  der Ausgabe des Starts). Ein Signal (`SIGHUP`) wäre nur ein Auftrag ohne
  Antwort und ist der Rückfall, wenn es den Socket nicht gibt. Läuft der
  Container nicht oder startet er immer wieder neu, wird er gestartet, und als
  geladen gilt die Konfiguration erst, wenn er oben bleibt.

Beide sind Kommandos und keine Funktionen der Anwendung, weil `lib/haproxy/`
seine Schritte als Kommandos ausführt und das Zurückspielen einer Sicherung sie
braucht, während der Server steht.

## Ersteinrichtung: `lib/bootstrap.ts`

Läuft bei jedem Start, nachdem die Datenbank bereit ist und bevor der Server
Anfragen annimmt, und tut nur, was fehlt:

1. Verzeichnisse.
2. Fehlerseiten unter `/etc/haproxy/errors` (aus `lib/haproxy/error-pages.ts`).
3. Ein selbst signiertes Zertifikat `certs/000-strix-default.pem`, wenn das
   Verzeichnis leer ist. HAProxy lädt `crt /etc/haproxy/certs/` als Ganzes und
   startet mit einem leeren Verzeichnis nicht. Der Name sortiert es nach vorn:
   es ist das Zertifikat für Anfragen, zu deren Namen keines passt.
4. `haproxy.cfg` aus `lib/haproxy/base-config.ts`, **nur wenn die Datei fehlt**.
   Danach ist die Datei die Wahrheit. Sie enthält noch keine Gruppe. IPv6 wird
   nur gebunden, wenn die Maschine es hat. Lauscht auf 80 oder 443 schon etwas,
   beginnt HAProxy auf anderen Ports ([`reverse-proxy.md`](reverse-proxy.md),
   „Probe auf anderen Ports“): ein zweites HAProxy teilte sich die Verbindungen sonst
   sofort mit dem ersten.
5. Der Ordner für Zertifikate und das Konto bei Let's Encrypt mit der Adresse
   aus der Ersteinrichtung (`ensureAcme`). Ohne Netz ist das kein Fehler: dann
   meldet der erste Antrag das Konto an.
6. HAProxy starten, falls sein Container steht.

Der HAProxy-Container wartet in Compose auf `service_healthy` von Strix, und der
Healthcheck (`/api/health`) antwortet erst nach diesen Schritten. Das Ergebnis
steht in der Übersicht.

Was danach der Benutzer tut, führt der Assistent unter `/setup` (nächster
Abschnitt). Wer ihn überspringt, legt unter „Reverse-Proxy" selbst eine Gruppe
an und in der Gruppe das erste Ziel. Eine Gruppe ist ein Marker-Paar in
`haproxy.cfg`, und jedes Ziel steht in einer. Solange es keine gibt, führen
Übersicht und die Seite „Reverse-Proxy" zum Anlegen der ersten.

### Der Assistent: `/setup`, `lib/setup/`

Eine Seite, und nur die Schritte, die diese Installation braucht (`setupPath`):
öffentlich Konto, Erreichbarkeit, Adresse, Einrichten, intern dazu der
DNS-Anbieter. Nach Zertifikaten fragt der Assistent nur, wenn es sonst keinen Weg zu
einem gibt. Alles andere hat seine Seite: das SMTP-Konto steht unter
„Benachrichtigungen“, der DNS-Anbieter einer öffentlichen Installation unter „DNS“,
ein eigener ACME-Server unter „Zertifikate“, „Ausstellung“. Es waren einmal sieben
Schritte für jeden, und die meisten klickten drei davon weg.

Nach dem ersten Schritt besteht das Konto, alles danach sind angemeldete Aufrufe
unter `/api/setup/*` und darf scheitern oder liegen bleiben.

1. **Konto** (`POST /api/setup`, ohne Sitzung und nur, solange es kein Konto gibt).
   Seine Adresse ist auch der Kontakt bei Let's Encrypt. Die E-Mail-Adresse des Kontos wird
   Empfänger der Benachrichtigungen, bis jemand die Empfänger ändert.
   Den zweiten Faktor bietet nicht der Assistent an, sondern ein Fenster beim
   ersten Aufruf unter der Adresse von Strix (`components/SecurityPrompt.tsx`,
   `/api/account/security`): in der Einrichtung läuft die Oberfläche noch unter
   IP und Port, ein Passwortmanager speicherte die Anmeldung für diese Adresse,
   und ein Passkey hängt an der Domain. Das Fenster erscheint ohne zweiten
   Faktor und ohne Passkey, bis jemand es wegklickt (`securityPromptDismissedAt`
   in `user_state`). „Passkey hinterlegen“ führt nach
   `/konto?bereich=passkeys&passkey=neu`, wo der Dialog gleich aufgeht.
   Nach einer Anmeldung mit einem Wiederherstellungscode geht es auf
   `/konto?bereich=zweiter-faktor`: dort stehen die übrigen Codes. Fehlen
   die Codes oder sind es drei oder weniger, steht die Warnung mit dem Knopf
   zum Erzeugen über den Reitern der Kontoseite, nicht nur im Reiter: wer
   „Konto“ öffnet, landet auf „Passwort“.
2. **Erreichbarkeit:** nur im eigenen Netz oder aus dem Internet, darunter der Schalter für den
   Schalter „Enterprise-Funktionen“ (er schaltet alle ein, einzeln geht es unter „Allgemein“, Vorgabe aus). Die Wahl steht
   sofort in den Einstellungen (`exposure`). An ihr hängt, ob Zertifikate über
   HTTP-01 oder immer über DNS-01 ausgestellt werden, siehe
   [`reverse-proxy.md`](reverse-proxy.md), „Interne Installation".
3. **DNS-Anbieter**, nur intern: eine Auswahl mit Suche über alle Anbieter und, am Ende,
   „Anderer Anbieter“. Gezeigt werden nur die Felder des gewählten
   (`components/dns/ProviderPicker.tsx`, `ProviderAccessFields.tsx`, dieselben wie unter
   „DNS“). Der Zugang wird dem Anbieter einmal vorgezeigt (`lib/dns/access-check.ts`) und geht
   dann über denselben Weg wie unter „Zertifikate, Ausstellung“ nach `account.conf`.
   Abgelehnt heißt: nichts wird abgelegt. Nicht erreichbar heißt unbekannt, dann wird
   trotzdem abgelegt.
   **„Anderer Anbieter“ hat zwei Wege.** „Einen CNAME-Eintrag anlegen“ ist die Delegation
   ([`dns.md`](dns.md), „Delegation"): Domain und Ziel angeben, den Eintrag kopieren, prüfen.
   Weiter geht es erst, wenn er steht oder nicht zu prüfen ist. Die Domain steht damit vor dem
   Schritt „Adresse“ fest: er schlägt `strix.<domain>` vor und fragt nicht nach der Wildcard,
   ohne sie bräuchte die Oberfläche einen zweiten CNAME (`delegatedWildcard`).
   **„Zertifikate ohne DNS“** (`dns: 'manual'`) heißt: Strix richtet bei keinem
   Anbieter etwas ein und nennt stattdessen die Einträge (Name, Typ, Wert), die
   von Hand gesetzt werden. Die Karte ersetzt „Überspringen", das dasselbe hieß,
   ohne es zu sagen, und intern nicht erlaubt war. Jetzt ist es intern wie
   öffentlich eine Antwort; was intern dann für Zertifikate fehlt, fragt der
   nächste Schritt. Zeilen mit `dns: 'skipped'` aus der Zeit davor gelten
   öffentlich weiter, `PUT /api/setup/dns` nimmt `skip` weiter an.
4. **Zertifikate**, nur ohne anderen Weg (`PUT /api/setup/certificates`): Let's Encrypt, ein eigener
   ACME-Server oder hochladen. Gespeichert wird in den Einstellungen und sofort
   (`certificateSource`, `acmeDirectory`, `acmeHttpReachable`, derselbe Weg wie
   unter „Allgemein", `lib/certificate-settings.ts`); in `setup_state` steht nur,
   dass die Frage beantwortet ist (`certificates: 'set'`). Angeboten wird, was
   mit den Antworten davor geht (`certificatePathOpen`): Let's Encrypt erreicht
   eine interne Installation nur über einen DNS-Anbieter mit API, die Karte ist
   dann gesperrt und sagt warum. Ist der Anbieter ein eigener Nameserver oder
   Infoblox, steht unter der Auswahl eine Warnung: Let's Encrypt fragt den
   TXT-Eintrag aus dem Internet ab und sieht eine Zone im eigenen Netz nicht.
   Gesperrt wird die Karte nicht, die Zone kann auch öffentlich ausgeliefert sein. Ein eigener Server braucht intern ohne
   DNS-Anbieter den Schalter „erreicht Strix über HTTP (Port 80)"; er ist in dem
   Fall vorbelegt, und ohne ihn lehnt die Route die Wahl ab. Ein eigener Server
   wird erst übernommen, wenn Strix ein Konto bei ihm hat (siehe
   [`reverse-proxy.md`](reverse-proxy.md), „Ein eigener ACME-Server").
   `resumeStep` zählt die Antwort nur, solange sie einen Weg zum Zertifikat
   hat: wer danach auf „intern" umstellt, landet wieder hier.
5. **Adresse der Oberfläche:** die Domain für Strix, auf Wunsch mit einem
   Wildcard-Zertifikat für die Basis darüber. Die Basis ist kein Feld, sondern
   immer die Domain eine Ebene über der Oberfläche (`wildcardBaseOf`: aus
   `strix.example.org` wird `*.example.org`). Eine andere Basis deckte die
   Oberfläche nicht ab, und das Feld änderte fast nie jemand. Liegt die Domain
   direkt unter der Top-Level-Domain, fehlt der Schalter. Die Seite zeigt den DNS-Eintrag
   auf diesen Server und legt ihn auf Knopfdruck beim Anbieter an
   (`PUT /api/setup/dns-record`). Bei einer internen Installation sagt sie,
   dass der Eintrag in den DNS-Server des eigenen Netzes gehört. Sie fragt das
   DNS, worauf die Domain zeigt, und sagt das Ergebnis. Aufgehalten wird damit
   niemand.
   Die Wildcard gibt es nur über ACME mit einem DNS-Anbieter
   (`wildcardPossible`); hochgeladen wird, was das Zertifikat abdeckt.
   **Die Abfrage läuft weiter, bis der Eintrag zu sehen ist** (`useAddressWatch`
   in `app/setup/page.tsx`, alle fünf Sekunden): nach „anlegen" und nach
   „Eintrag prüfen" im Schritt Adresse, und im Schritt Einrichten von selbst.
   Braucht das Zertifikat den Eintrag (HTTP-01), ist „Jetzt einrichten"
   gesperrt, bis die Domain auflöst: ein Fehlversuch zählt bei Let's Encrypt
   gegen ein Kontingent. Nach 45 Sekunden gibt es den Weg ohne Prüfung, für
   Server, die den Eintrag nie sehen. Gefragt wird zuerst der Resolver des
   Servers und, wenn der nichts findet, die Nameserver der Domain selbst
   (`askAuthoritative` in `lib/setup/address.ts`): wer die Domain vor dem
   Anlegen einmal gefragt hat, dessen Resolver merkt sich „gibt es nicht" bis
   zu einer Stunde, und der eben angelegte Eintrag bliebe so lange unsichtbar.
   **Der Wert des Eintrags ist bei einer Installation aus dem Internet die
   öffentliche Adresse** (`recordAddresses`, `orderRecordAddresses`): ein
   Server bei einem Cloud-Anbieter oder hinter einem Router trägt an seiner
   Schnittstelle oft nur eine private, und die erreicht von außen niemand.
   Vorgeschlagen wird in dieser Reihenfolge: die Adresse aus der Adresszeile
   des Browsers, wenn es eine öffentliche IP ist (unter ihr hat der Aufrufer
   den Server gerade erreicht), eine öffentliche IPv4-Adresse einer
   Schnittstelle, sonst die Adresse, unter der ein Dienst außen den Server
   sieht (`lib/setup/public-address.ts`, siehe „Ausgehende Verbindungen"),
   dann eine öffentliche IPv6-Adresse, zuletzt die private. IPv4 geht vor: ein
   Eintrag nur für IPv6 ließe jeden ohne IPv6 draußen. Dasselbe gilt beim Ändern der Adresse.
   **Aus dem Internet lässt sich die Oberfläche auf Adressen und Netze
   beschränken** (`surfaceIps` in `setup_state`): der Schalter „Oberfläche nur
   von bestimmten Adressen aufrufbar", vorbelegt mit der Adresse des Aufrufers.
   Die Route lehnt eine Liste ab, in der die eigene Adresse fehlt. Das
   Ausführen legt das Ziel der Oberfläche auf diese Adressen gesperrt an
   (`lockedDomains`, `allowedIps`). Es ist dieselbe Sperre wie im Dialog eines
   Ziels und lässt sich dort ändern. API und MCP nimmt sie aus, für die zählt die
   Liste am Key. Sie gilt für die
   Domain, nicht für den Port der Oberfläche: der bleibt offen, bis
   `STRIX_BIND=127.0.0.1` gesetzt ist, und ist damit auch der Weg zurück, wenn
   sich jemand ausgesperrt hat.
6. **Anmeldung über einen Anbieter**, nur mit den Enterprise-Funktionen und zu überspringen
   (`PUT /api/setup/login`). Erst nach der Adresse, an ihr hängt die Weiterleitungs-URI. Hier
   verlangt Strix das eigene Passwort nicht noch einmal: das Konto ist eben erst entstanden.
   Ausprobieren lässt sich die Anmeldung danach unter der neuen Adresse.
7. **Ausführen** (`lib/setup/run.ts`): Gruppe `STRIX`, Zertifikat, Ziel `strix`
   auf `127.0.0.1:<PORT>`, `publicUrl`. Jeder Schritt ist ein gewöhnlicher Lauf
   mit derselben Vorabprüfung wie in der Oberfläche und steht in der Historie.
   **Bei „nur hochladen" stellt der Schritt das Zertifikat nicht aus**, er kann
   es nicht. Er zeigt stattdessen, ob eins die Domain abdeckt
   (`SetupView.presentCertificate`, nur dann gelesen),
   und bietet das Hochladen an, mit demselben Dialog
   wie die Zertifikatsseite. „Jetzt einrichten" ist gesperrt, bis eins da ist,
   und der Schritt „Zertifikat ausstellen" scheitert mit derselben Auskunft,
   falls jemand die Route direkt ruft.

**Das Token liegt für die Dauer der Einrichtung beim Assistenten**
(`SetupState.dnsAccess`, verschlüsselt wie die Tokens der Zonen). Der Grund ist
die Reihenfolge: das Token kommt vor der Domain, und erst mit der Domain steht fest, welche Zone gemeint ist. Mit dem Speichern der
Adresse richtet der Assistent diese Zone unter „DNS" ein (`connectZone`), wo
das Token danach wie bei jeder Zone liegt, und der Knopf setzt den Eintrag über
denselben Weg wie die Seite dort (`ensureAddressRecord`). Der Wert des
Eintrags kommt aus dem Formular: hinter einer Adressumsetzung trägt der Server
seine öffentliche Adresse nicht selbst. `getSetupState` liest das Feld nicht,
es erreicht den Browser also nie, und mit dem Ende der Einrichtung
(abgeschlossen oder übersprungen) wird es gelöscht. Ein übernommener Hook
(„Mit Cloudflare weiter") bringt kein Token mit: dann gibt es den Knopf nicht.

**Der Zustand liegt in der Datenbank**, in einer Zeile der Collection
`setup_state`: Art, gewählter Hook, ob die Zertifikate beantwortet
sind, Domain, Wildcard und der Stand des Ausführens. Welcher Schritt dran ist, wird daraus abgeleitet (`resumeStep`) und
nicht gespeichert. Ein Neuladen oder eine Rückkehr nach Tagen landet deshalb
dort, wo noch etwas fehlt.

**Scheitern ist kein Ende.** Jeder Schritt des Ausführens fragt zuerst die
Maschine, ob er schon getan ist. Nach einem falschen Token wird dieselbe Folge
noch einmal gestartet, und Gruppe oder Zertifikat werden vorgefunden. Die Folge
läuft im Prozess: nach einem Neustart von Strix gilt sie als abgebrochen und
lässt sich erneut starten.

**Offen, abgeschlossen, übersprungen** (`setupStatus` in den Einstellungen).
Solange die Einrichtung offen ist, steht oben in der Übersicht eine Fläche, die
zurück in den Assistenten führt. Eine Installation, die es vor dem Assistenten
gab, trägt keinen Wert und gilt als abgeschlossen. **Abgeschlossen und
übersprungen sind endgültig**: die Einrichtung lässt sich nicht erneut öffnen
(`/api/setup/status` nimmt nur noch `skipped`, und nur solange sie offen ist).
Was sie eingerichtet hat, ändert man danach an seiner Stelle: die Adresse unter
„Allgemein" (über den Assistenten im nächsten Abschnitt), die Art unter
„Zertifikate", Reiter „Ausstellung", die Anbindung unter „DNS", das Ziel unter „Reverse-Proxy".

### Die Seite „Allgemein“: `/system`

Die Adresse von Strix mit dem Assistenten unten, der Schalter „Experimentelle
Funktionen“ ([`schutzregeln.md`](schutzregeln.md#experimentell), „Experimentell“) und
die Enterprise-Funktionen (`lib/enterprise.ts`). Läuft ein Umzug,
geht der Assistent beim Laden auf. Art der Installation, Herkunft der
Zertifikate, DNS-Zugangsdaten für Zertifikate und die E-Mail für Let's Encrypt
stehen unter „Zertifikate“, Reiter „Ausstellung“
(`components/system/IssuancePanel.tsx`).

### Die Adresse ändern: `lib/address-move/`

Unter „Allgemein“ steht die gültige Adresse mit dem Knopf „Adresse ändern"
(ohne Adresse „Adresse einrichten"). Er öffnet einen Assistenten im Fenster
(`components/system/AddressMoveWizard.tsx`), gebaut wie die Einrichtung:
Schrittleiste und Abschluss kommen aus `app/setup/setup.css`.

1. **Adresse:** die neue Domain. Darunter „Nur die Adresse eintragen, ohne
   Zertifikat und Ziel" für Strix hinter einem anderen Reverse-Proxy, über
   `PATCH /api/settings` wie bisher.
2. **Prüfung** (`GET /api/settings/address?domain=`): worauf die Domain im DNS
   zeigt (dieselbe Abfrage wie in der Einrichtung), wie das Zertifikat entsteht
   und ob schon eins sie abdeckt. Weiter geht es nur nach `checkGate`
   (`rules.ts`): zeigt sie auf diesen Server, sofort; zeigt sie woanders hin
   oder ging die Abfrage nicht, nur mit ausdrücklicher Bestätigung (hinter
   einer Adressumsetzung ist das richtig); **ohne Eintrag gar nicht**, auch
   wenn das Zertifikat über DNS-01 entstünde: am Ende ist das alte Ziel weg,
   und Strix wäre unter keiner Adresse mehr erreichbar. Eine Domain, die schon
   ein Ziel bedient, das nicht zu Strix führt, wird abgelehnt, ebenso die des Captive
   Portals: dahinter gibt es nur die Anmeldung, nicht die Oberfläche.
   **Fehlt der Eintrag, bietet der Assistent an, ihn anzulegen**
   (`offerRecord`): nur bei einer Installation aus dem Internet und nur, wenn
   die Zone unter „DNS" eingerichtet ist. Gesetzt wird erst nach Bestätigung
   (`PUT /api/settings/address/dns-record`, `ensureAddressRecord`), der Wert
   ist vorbelegt mit der ersten Adresse des Servers und änderbar (hinter NAT
   trägt der Server seine öffentliche Adresse nicht selbst). Intern gehört der
   Eintrag in den DNS-Server des eigenen Netzes.
3. **Umzug** (`POST /api/settings/address`, `startAddressMove`): Zertifikat,
   neues Ziel, `publicUrl`, altes Ziel entfernen. Jeder Schritt mit HAProxy
   ist ein gewöhnlicher Lauf mit Vorabprüfung und steht in der Historie.

**Ein neues Ziel statt die Domain am alten zu tauschen.** Getauscht wäre die
Oberfläche unter der alten Adresse in dem Augenblick weg, in dem HAProxy neu
lädt, und beide Domains an einem Ziel verlangten ein Zertifikat für beide
(`findCertificateFor` sucht eins, das alle Domains eines Ziels abdeckt). Das
neue Ziel übernimmt vom alten Sperre, Kopfzeilen und Ziele (`toCreateInput`),
sonst stünde die Oberfläche nach dem Umzug offen, wo sie gesperrt war. Es heißt
`strix`, wenn der Name frei ist, sonst nach der Domain. Das alte Ziel geht als
letzter Schritt, und zwar erst, wenn `publicUrl` schon umgestellt ist: vorher
schützt `protected.ts` es. Trägt es weitere Domains, wird nur die alte
entfernt; lief die alte Adresse über eine Wildcard, bleibt es stehen. Sein
Zertifikat geht mit, wenn es niemand sonst braucht (wie beim Löschen eines
Ziels).

**Das alte Ziel geht erst, wenn das Fenster es weiß.** Ein ganzer Umzug
dauert keine fünfzehn Sekunden (gemessen: Zertifikat über DNS-01 8 s, Ziel
anlegen 1 s, Ziel entfernen 1 s). Das Fenster fragt alle zwei Sekunden über die
alte Adresse, und jedes Neuladen von HAProxy kostet es ein, zwei Abfragen. Ohne
Warten war die alte Adresse weg, bevor eine Abfrage „Adresse umgestellt“
gesehen hatte, und das Fenster stand auf „Zertifikat“, obwohl alles durch war.
Deshalb wartet der letzte Schritt, bis eine Abfrage des Stands die umgestellte
Adresse gelesen hat (`__strix_move_seen`), höchstens 90 Sekunden; danach geht er
auch ohne Zuschauer.

**Das Fenster fragt den Stand über die alte Adresse ab, und die geht durch
jedes Neuladen von HAProxy** (Zertifikat, neues Ziel). Einmal blieb danach
jede Abfrage ohne Antwort hängen, und die Anzeige stand auf „Zertifikat",
während der Umzug auf dem Server durchlief. Deshalb hat jede Abfrage ein
Zeitlimit (6 s), eine neue geht erst los, wenn die alte fertig ist, und vier
Fehlschläge in Folge heißen „diese Adresse antwortet gerade nicht", nicht
„gescheitert". Ist das neue Ziel schon da, oder hakt es länger als etwa eine
Minute, bietet das Fenster „Neue Adresse öffnen" an. Der Abschluss erscheint,
sobald die neue Adresse gilt; das Entfernen des alten Ziels zeigt er mit
seinem Stand.

**Passkeys:** Ändert sich der Host der Adresse oder fällt sie weg, löscht
`updateSettings` alle Passkeys (`deleteAllPasskeys`). Sie hängen an der
Domain und melden unter der neuen niemanden an. Das gilt für jeden Weg: den
Assistenten, „Nur eintragen", „Adresse entfernen" und die Einrichtung.

**Wer den Assistenten unter der alten Adresse offen hat, verliert sie mit dem
letzten Schritt.** Bricht das Pollen ab, nachdem die neue Adresse gilt, zeigt
das Fenster den Abschluss mit dem Hinweis, dass die alte nicht mehr antwortet.
Ob der letzte Schritt ganz durch ist, steht danach unter „Allgemein" (ein
gescheiterter Umzug als rote Meldung mit Schritt und Grund).

Der Stand liegt in der Collection `address_move` (eine Zeile `current`). Wie
die Einrichtung läuft der Umzug im Prozess: nach einem Neustart gilt er als
abgebrochen und lässt sich erneut starten, was schon da ist (Zertifikat, Ziel),
wird dabei vorgefunden. Läuft er, öffnet „Allgemein" das Fenster beim Laden.

## Updates: `lib/updates/`

**Nur Strix folgt einer Registry.** HAProxy läuft in der Fassung, die das Abbild
von Strix mitbringt (`lib/updates/bundle.json`), und folgt nicht seinen eigenen
Veröffentlichungen. Grund: ein selbsttätiges Update eines Bestandteils hat
Installationen schon einmal still kaputt gemacht. Eine neue Fassung kommt erst in
`bundle.json`, wenn sie gegen echte Container besteht, und mit dem nächsten Abbild
von Strix auf die Server.

**Eine neue Fassung mitliefern:**

```bash
pnpm bundle                       # mitgeliefert gegen das Neueste
pnpm bundle set haproxy 3.4.10    # trägt bundle.json und die Compose-Dateien ein
pnpm haproxy:verify-pages && pnpm haproxy:verify-tls && pnpm haproxy:verify-shield && pnpm haproxy:verify-access && pnpm haproxy:verify-config
```

Die Prüfskripte nehmen ohne Angabe die Fassungen aus `bundle.json`, die CI
(`.github/workflows/image.yml`) ebenso: ohne Erfolg entsteht kein Abbild.
Dazu prüft sie das Ausstellen mit `pnpm acme:verify`. `tests/updates/bundle.test.ts`
hält die Compose-Dateien gegen `bundle.json`. Tags, nie `latest` oder `lts`.

**Erkennen** (`check.ts`): alle sechs Stunden, nach jedem Lauf und auf
Knopfdruck. Für Strix wird der Digest seines Tags in der Registry (`HEAD` auf das
Manifest, anonym) mit dem des lokalen Abbilds verglichen, geholt wird nichts.
Gibt es einen neuen, liest Strix aus dessen Beschreibung die Version (Label
`org.opencontainers.image.version`). HAProxy vergleicht
es ohne Netz mit `bundle.json` (`bundleRelation` in `bundle.ts`):

- `same`: gleicher Tag, gleiches Abbild oder gleiche Nummer. `haproxy:lts` in
  3.4.9 gilt als 3.4.9 und wird nicht getauscht.
- `differs`: älter oder unbekannt. Strix gleicht an.
- `newer`: nachweislich neuer, von Hand eingespielt. Bleibt stehen: Strix spielt
  nichts Älteres darüber.
- `foreign`: ein Abbild aus einem anderen Repository (`HAPROXY_IMAGE` in der
  `.env`). Bleibt stehen.

Die Fassung von HAProxy kommt aus `HAPROXY_VERSION` im Abbild.
`updateAvailable: null` heißt unbekannt und wird so angezeigt.

**Angleichen** (`align.ts`): 90 Sekunden nach jedem Start, also auch gleich
nach einem Update von Strix, und täglich zur Uhrzeit der Updates (holt nach, was
beim Start scheiterte, etwa weil die Registry nicht antwortete). Das geschieht
auch ohne den Schalter fürs selbsttätige Update: die Fassungen gehören zur
laufenden Fassung von Strix. Es ist ein gewöhnlicher Update-Lauf mit „Ausgelöst
von: Mitgelieferte Fassung“ (`BUNDLE_TRIGGER`). Scheitert er, kommt die Mail
`update_failed`, und er wird beim nächsten Mal wieder versucht. Weicht HAProxy ab,
gibt es auf der Seite „Angleichen“; `startUpdate` sieht vorher frisch nach
und lehnt alles außer `differs` ab (409).

**Einspielen** (`apply.ts`), als abgekoppelter Lauf mit Schritten:

- **HAProxy:** das mitgelieferte Abbild holen. Dann prüft **das neue Abbild
  die vorhandene Konfiguration** (ein einmaliger Container mit denselben
  Volumes, ohne Netz). Lehnt es sie ab, endet der Lauf und nichts hat sich
  geändert. Sonst wird der Container ersetzt (`replace.mjs`): der alte bekommt
  einen anderen Namen (`strix-haproxy-strix-alt`) und läuft weiter, der neue wird
  mit derselben Einrichtung und dem neuen Tag angelegt, und erst dann wird der
  alte angehalten und der neue gestartet. Steht der neue nach 90 Sekunden nicht
  oder scheitert ein Schritt davor, kommt der alte zurück. HAProxy ist dabei
  wenige Sekunden nicht erreichbar. Prüfen und Tauschen stehen hinter der Sperre
  der Läufe: ein Vorgang am Proxy fände seinen Container sonst nicht.
- **Stirbt der Prozess mitten im Tausch,** liegt der alte unter seinem zweiten
  Namen da. `recoverReplacement` bringt das in Ordnung, beim Start von Strix, noch
  bevor es Anfragen annimmt, und vor jedem weiteren Update: läuft der neue, gilt
  er, sonst läuft wieder der alte.
- **Strix selbst:** ein Prozess kann den Container, in dem er läuft, nicht
  ersetzen. Er startet aus dem neuen Abbild einen Helfer (`strix-updater`), der
  nur `strix-ctl replace` ausführt. Vor der Übergabe wartet er bis zu eine Stunde auf
  alles, was in diesem Prozess läuft (`lib/updates/busy.ts`): Vorgänge am Proxy, die
  Erneuerung der Zertifikate, Einrichtung und Umzug, dazu Sicherung und Zurückspielen.
  Der neue Strix findet den Lauf beim Start
  offen vor und schließt ihn (`reconcileUpdateRuns`): läuft er in einem anderen
  Abbild als vorher, ist es gelungen. Danach gleicht er an, was er mitbringt.

Beim Ersetzen bleibt nur, was am Container eingestellt wurde, nicht was sein
Abbild vorgab (`recreateBody`): sonst stünde im neuen Container
`HAPROXY_VERSION` des alten Abbilds. Die Labels von Compose bleiben ebenfalls:
ein späteres `docker compose up -d` mit einer älteren `docker-compose.yml`
legt den Container deshalb nicht neu an.

**Selbsttätig** aktualisiert sich nur Strix, einmal am Tag zur eingestellten
Uhrzeit, wenn es ein neues Abbild gibt (`Settings.autoUpdate`, ein Schalter,
Vorgabe an). Vorher gleicht der Scheduler an, was noch abweicht
(`runDailyUpdate`). Eine Zeile von vor dem Schalter hatte eine Liste je
Bestandteil: etwas darin heißt an, leer heißt aus (`readAutoUpdate`). Die API
lehnt die Liste und `autoUpdateHaproxy` mit einer Meldung ab, statt sie still
zu übergehen.

**`latest` von Strix folgt `main`.** Mit dem Schalter an spielt jede Installation
nachts ein, was auf `main` gelandet ist, samt neuer Fassungen aus
`bundle.json`.

**In der Oberfläche** steht ein laufendes Update nicht auf der Seite, sondern im
Fenster der Läufe (siehe unten, „Läufe im Hintergrund“). Auf der Karte des
Bestandteils bleibt nur die Marke „Wird aktualisiert“. Beim Tausch von Strix ist
die Oberfläche kurz weg: das Fenster sagt das, fragt weiter, und sobald Strix
wieder antwortet (oder der Lauf mit dem Schritt „Übergabe“ endet), lädt die
Seite neu, weil sie noch aus dem alten Abbild stammt. Danach ist das Fenster
wieder offen und zeigt das Ergebnis.

## Installationen von vor der Umbenennung

Das Projekt hieß zweimal anders: bis 0.6 und in 0.7. Beide Namen stehen in
`bin/legacy-name.mjs` und sonst nur, wo die Liste am Ende dieses Abschnitts sie
erlaubt. Bestehende Server tragen sie noch: in der Compose-Datei, als Namen von
Containern und Datenbank, in `haproxy.cfg` und in alten Sicherungen. **Auch
gemischt:** wer von 0.6 auf 0.7 nur das Abbild getauscht hat, trägt an Containern
und Datenbank den ersten Namen und in `haproxy.cfg` den zweiten. Jede Umstellung
sieht deshalb nach beiden, jede für sich. Welchen Namen die Container haben, sagen
nur die Variablen aus der Compose-Datei, nicht die, die ein Abbild selbst setzt
(`FROM_IMAGE`).

**Zwei Wege führen auf die heutige Fassung:**

- **Nur das neue Abbild** (Update in der Oberfläche, `docker compose pull`). Die
  alte Compose-Datei gilt weiter, mit ihren Variablen, Containern und ihrer
  Datenbank. `adoptOldEnvironment` legt die alten Variablen unter die heutigen
  Namen, bevor irgendetwas sie liest. Am Stack wird nichts umbenannt: das alte
  Abbild muss darin wieder starten können, wenn das Update scheitert.
- **`install.sh`** stellt den Stack um (`rename_installation`). Zuerst holt es die
  neuen Abbilder, damit die Ziele nur so lange weg sind, wie der Tausch der
  Container dauert. Dann hält es die alten Container an und entfernt sie,
  verschiebt den Ordner und schreibt die `.env` um. Aus dem alten Vorgabeordner
  wird `/opt/strix`, ein selbst gewählter bleibt. Jeder Schritt lässt sich
  wiederholen: bricht der Lauf ab, macht der nächste dort weiter. Eine
  `docker-compose.override.yml` ändert es nicht, es weist nur darauf hin.

Die neue `docker-compose.yml` neben einer alten `.env` ist kein dritter Weg: sie
startete zweite Container auf denselben Daten. Sie bricht deshalb ab und verweist
auf `install.sh` (`x-umzug`).

**Beim Start stellt Strix um, was noch alt ist**, auf beiden Wegen und nach dem
Zurückspielen einer alten Sicherung, in dieser Reihenfolge:

1. **Datenbank und Benutzer** (`renameOldDatabase` in `lib/db/legacy.ts`), nur wenn
   Postgres den heutigen Namen nicht kennt, also nach `install.sh`. Die neue
   Compose-Datei allein genügt nicht: Postgres liest `POSTGRES_DB` nur beim
   ersten Start. Ein Benutzer kann sich nicht selbst umbenennen, das tut ein
   Helfer (`strix_umzug`), der danach wieder verschwindet.
2. **Werte in Dokumenten** (`renameInDocuments`): der Bestandteil in den
   Update-Läufen, das Logo im Design der Fehlerseiten.
3. **Der Merker des Logs** (`renameLogPosition`), vor dem Scheduler: sonst
   zählte die Statistik das Log von vorn.
4. **`haproxy.cfg` und die Dateien daneben** (`renameAfterStart` in
   `lib/bootstrap.ts`, `lib/legacy/files.ts`), 20 Sekunden später. Danach erst
   zieht Strix die Fehlerseiten nach.

**Warum 20 Sekunden.** HAProxy muss stehen, bevor es neu lädt: beim ersten
`compose up` startet es erst, wenn Strix bereit ist. Und scheitert ein Update
gleich nach dem Start, findet das alte Abbild seine Datei noch so vor, wie es sie
kennt. Klappt es nicht, versucht Strix es bis zu sechsmal im selben Abstand,
danach wieder beim nächsten Start. Der Grund steht im Log des Containers.

**Warum kopiert und nicht verschoben wird.** Bis die neue `haproxy.cfg` gilt, liest
HAProxy die alten Pfade. Also erst kopieren, dann `haproxy -c` auf die neue Datei,
einsetzen, neu laden, und zuletzt die alten Ordner entfernen. Lehnt HAProxy ab,
bleibt alles, wie es war. Das Formular der Sperrseiten und die Seite der Bot-Prüfung
wechseln zusammen mit der Datei: Feld, Variablen und Cookie nennt auch `haproxy.cfg`.

Umbenannt wird in `haproxy.cfg` nur, was Strix selbst geschrieben hat
(`renameConfig`). Eine Domain oder ein Backend, in dem das Wort zufällig vorkommt,
bleibt. Eine Ausnahme: ein Ziel, das genau wie das Projekt heißt, hat der Assistent für
die Oberfläche angelegt, es wird mit umbenannt, samt seiner Statistik. Gibt es schon
eine Gruppe `STRIX` oder ein Ziel `strix`, behält das alte seinen Namen.
Besucher merken davon eines: die Cookies heißen anders. Wer durch eine
Passwortsperre war, gibt das Passwort einmal neu ein. **Ist die Datei umgestellt,
erkennt ein altes Abbild von Strix die Einträge darin nicht mehr als seine.**

**Alte Sicherungen, API-Keys und Kopplungsschlüssel** nimmt Strix weiter an, und
eine alte Fassung von `haproxy.cfg` geht beim Zurückholen durch dieselbe
Umstellung. Zwei Knoten brauchen beide die neue Fassung: die Kopfzeile des
Abgleichs heißt anders.

**Was von CrowdSec übrig ist.** Ältere Fassungen brachten es mit. Beim ersten Start
nimmt `lib/legacy/config.ts` seine Zeilen aus `haproxy.cfg`, im selben Schritt wie
die Umbenennung. Die Container entfernt `install.sh`. Wer nur das Abbild tauscht,
behält sie, HAProxy fragt sie nicht mehr. Die Daten bleiben in `data/crowdsec`
liegen, bis jemand den Ordner löscht oder `--uninstall` läuft.

**Was nicht weg darf:**

- **Die Verweise im `Dockerfile`** auf die früheren Namen der Kommandos. Der Updater
  einer älteren Fassung ruft im neuen Abbild das alte `…-ctl` auf, ohne den
  Verweis scheitert jedes Update von dort.
- **Die früheren Namen in der CI** („Auch unter den früheren Namen veröffentlichen“).
  Bestehende Installationen suchen ihr Update unter dem alten Namen des Abbilds
  und fänden ohne ihn nie wieder eins. Einer kann weg, wenn keine mehr darunter
  läuft.

**Wo die früheren Namen stehen dürfen:** `bin/legacy-name.mjs`, dazu `install.sh`,
`docker-compose.yml`, `Dockerfile` und `.github/workflows/image.yml`, die kein
JavaScript lesen, und die Tests unter `tests/legacy/`. Jeder andere Code nimmt `OLD_NAMES` von dort.

**Wer eine Kennung umbenennt, die in `haproxy.cfg` oder auf der Platte steht,**
ergänzt die Umstellung in `lib/legacy/` samt Test. Sonst erkennt Strix bestehende
Einträge nicht wieder.

## Läufe im Hintergrund: `components/runs/`

Updates, Sicherung, Zurückspielen und die Vorgänge am Reverse-Proxy (auch der
Import) laufen abgekoppelt und haben eine Zeile in der Datenbank (das
Zurückspielen eine Datei unter `/data/.restore/`). Sie stehen nie als Kasten in
einer Seite, sondern in einem Fenster (`RunOverlay.tsx`):

- **Beim Start geht es auf** (`startRun` aus `runs.ts`). „Im Hintergrund
  weiterlaufen lassen“ schließt nur das Fenster, der Lauf geht auf dem Server
  weiter. Die Pille unten rechts (`ActivityIndicator.tsx`, Quelle
  `/api/activity`) zeigt jeden laufenden Lauf, ein Klick öffnet sein Fenster
  wieder. Eine Meldung oder die Historie öffnet es über `openRun`.
- **Ein Neuladen der Seite öffnet kein Fenster**, wie beim Reverse-Proxy: dann
  zeigt nur die Pille den Lauf. Ausnahme ist das Neuladen, das Strix selbst nach
  dem Tausch oder dem Zurückspielen auslöst (`reloadKeepingRun`, in
  `sessionStorage`, 30 Minuten gültig, auch über die Anmeldung hinweg).
- **Am Ende** zeigt das Fenster Erfolg oder Fehler, bei einem Fehler den ersten
  fehlgeschlagenen Schritt, und es kommt ein Toast. Der Toast kommt für jeden
  hier gestarteten Lauf und für jedes Update, jede Sicherung und jedes
  Zurückspielen, das die Pille laufen gesehen hat (auch nach Zeitplan). Das
  Ende eines Reverse-Proxy-Vorgangs melden dessen Seiten selbst, weil sie
  danach die Liste nachladen.
- Je Art liest das Fenster seinen Endpunkt (`sources.ts`):
  `/api/haproxy/runs/[id]`, `/api/updates/runs/[id]`, `/api/backup/runs/[id]`,
  `/api/backup/restore/runs/[id]`, `/api/sync/runs/[id]` (Abgleich zwischen
  Knoten). Ein Reverse-Proxy-Vorgang zeigt Phasen und
  Protokoll, die anderen ihre Schritte untereinander (`RunStepList.tsx`, auch
  in den Historien), samt der noch kommenden aus `lib/updates/plan.ts` und
  `lib/backup/plan.ts`.
- Antwortet Strix nicht (Tausch von Strix oder HAProxy, Zurückspielen), bleibt
  das Fenster stehen und sagt, warum. Neu lädt die Pille: sie weiß, welcher
  laufende Lauf Strix ersetzt.

## Das Log

`log stdout format raw local0` in der Grundkonfiguration. `lib/haproxy-log.ts`
folgt dem Log des Containers über die Engine und schreibt
`/var/log/haproxy/haproxy.log`, mit einem Kopf wie von syslog. Das ist einer der
Orte, an denen `lib/haproxy/access-log.ts` sucht. Nach einem Neustart von Strix
geht es beim Zeitstempel der letzten geschriebenen Zeile weiter. Ab 256 MB wird
die Datei beiseitegelegt, eine Vorgängerin bleibt liegen.

## Scheduler

In diesem Prozess, also genau eine Instanz: jede Minute die Zähler von HAProxy
(Statistik), alle sechs Stunden die Update-Prüfung, täglich um 03:17 und zehn Minuten nach
dem Start die Erneuerung der Zertifikate (`lib/acme/renew.ts`), die eingeschalteten Sperrlisten
([`schutzregeln.md`](schutzregeln.md#sperrlisten)) und das Aufräumen (Metriken nach
14 Tagen, Historie nach 180, Protokoll nach der eingestellten Dauer, ohne
Angabe 365: [`protokoll.md`](protokoll.md)). Aufgeräumt wird in Portionen und jeder
Teil für sich (`lib/housekeeping.ts`): scheitert einer, laufen die übrigen. Jede Minute liefert er außerdem
dem SIEM nach, was es vom Protokoll noch nicht angenommen hat. Alle zwei Minuten sieht er für
die Benachrichtigungen nach, ob HAProxy läuft und die Ziele antworten.
Ein Hauptknoten fragt alle fünf Minuten seine Folgeknoten nach ihrem Stand, und auf
einem Folgeknoten laufen weder die Erneuerung noch das Holen der Sperrlisten
([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)).

**Tägliche Uhrzeiten** (Erneuerung, Sicherung, Angleichen und selbsttätiges Update) vergleicht
er nicht mit der Minute der Uhr, sondern fragt, ob der Zeitpunkt seit dem
letzten Takt erreicht wurde (`timeReached` in `lib/schedule-time.ts`). Am Tag
der Umstellung auf Sommerzeit gibt es 02:00 bis 02:59 nicht, die Sicherung um
02:30 fiele sonst aus, und ein Takt, der sich um Millisekunden verschiebt,
überspringt irgendwann eine Minute. Nach einem Neustart zählt erst, was ab dann
erreicht wird. Nachgeholt wird nur der tägliche Durchgang mit der Erneuerung, zehn Minuten
nach dem Start, und eine nächtliche Sicherung, die fällig wurde, während Strix sich
selbst ersetzt hat (`backupMissedSince`).

**Ein Update beginnt nicht, während eine Sicherung oder ein Zurückspielen
läuft** (`startUpdate`), und umgekehrt (`claimForBackup`): beide halten Container an
oder ersetzen sie. Von Hand gestartet gibt es dafür eine Absage. Die nächtlichen Läufe
warten stattdessen aufeinander, höchstens eine Stunde (`lib/backup/wait.ts`), danach
geht eine Mail hinaus.

## Benachrichtigungen: `lib/notifications/`, `lib/mail/`

Zwei Wege nach draußen: Mails über ein SMTP-Konto und Kanäle (Slack,
Mattermost, Discord, Microsoft Teams, Telegram, allgemeiner Webhook), siehe
„Kanäle“ weiter unten. Beide hängen nicht aneinander.

Strix verschickt Mails über ein SMTP-Konto, das unter „Benachrichtigungen"
eingetragen wird. Es gibt keine Vorgabe aus der Umgebung: ohne Server und
Absender geht nichts raus, ohne Empfänger auch nicht. Das Passwort liegt
verschlüsselt in der Datenbank (`encryptionKey` aus `lib/secrets.ts`), die
Oberfläche erfährt nur, ob eines gesetzt ist. Ändert sich der Schlüssel, ist es
nicht mehr lesbar und muss neu eingetragen werden.

Die Seite hat über den Reitern den Zustand (Konto, Empfänger, letzter
Versand, Kanäle), darunter vier Reiter: „SMTP-Konto“ mit Testmail, „Empfänger“
(`?bereich=empfaenger`, dazu die Sprache der Mails), „Ereignisse“
(`?bereich=ereignisse`, die Schalter der Mail) und „Kanäle“
(`?bereich=kanaele`). Ein Entwurf des SMTP-Kontos bleibt beim Wechsel des
Reiters stehen, der Reiter trägt dann einen Punkt.

Wer etwas zu melden hat, ruft `notify(event)` (`lib/notifications/index.ts`).
Die Funktion wirft nie und hält ihren Aufrufer nicht auf. Sie entscheidet der
Reihe nach: ist das Ereignis eingeschaltet, gibt es Empfänger, ist das Konto
eingerichtet, wurde dieselbe Sache gerade erst gemeldet. Jeder Empfänger
bekommt eine eigene Mail.

| Ereignis | Wann | Woher |
|---|---|---|
| `certificate_renewal_failed` | ein Zertifikat ließ sich nicht erneuern oder nicht einsetzen | täglicher Lauf |
| `certificate_expiring` | ein Zertifikat ist weniger als 14 Tage gültig, eine Mail für alle | täglicher Lauf |
| `backend_ca_expiring` | eine hinterlegte Zertifizierungsstelle, die ein Ziel benutzt, ist weniger als 30 Tage gültig, oder die Sperrliste für Client-Zertifikate läuft ab (im letzten Drittel ihrer Laufzeit, höchstens sieben Tage vorher), eine Mail für alle | täglicher Lauf |
| `haproxy_down` | der Container läuft bei zwei Prüfungen in Folge nicht | alle zwei Minuten |
| `backend_down` | kein Ziel eines Eintrags antwortet, bei zwei Prüfungen in Folge | alle zwei Minuten |
| `backend_recovered` | ein Eintrag, dessen Ausfall gemeldet wurde, antwortet zweimal in Folge wieder | alle zwei Minuten |
| `backend_on_reserve` | kein gewöhnliches Ziel eines Eintrags antwortet, die Reserve ist eingesprungen, bei zwei Prüfungen in Folge. Ohne eigene Entwarnung | alle zwei Minuten |
| `run_failed` | ein Vorgang am Reverse-Proxy endet mit einem Fehler | `lib/haproxy/runner.ts` |
| `update_available` | die Update-Prüfung findet ein neues Abbild von Strix, einmal je Fassung | `lib/updates/check.ts` |
| `update_completed`, `update_failed` | Ende eines Update-Laufs, auch beim Abgleich nach dem Start | `lib/updates/apply.ts` |
| `backup_failed` | die Sicherung ruft `notify({ type: 'backup_failed', detail })` | Sicherung |
| `audit_forward_failed` | Syslog-Server oder HTTP-Endpunkt nimmt seit 15 Minuten nichts vom Protokoll an ([`protokoll.md`](protokoll.md)) | Weiterleitung des Protokolls |
| `sync_failed` | ein Folgeknoten antwortet nicht oder übernimmt den Stand nicht, je Folgeknoten | Abgleich ([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)) |

**Dämpfung.** Dasselbe Ereignis für dieselbe Sache (ein Eintrag, ein
Bestandteil) kommt höchstens einmal am Tag, gerechnet mit 23 Stunden, damit ein
täglicher Lauf nicht jede zweite Meldung verliert. Hält ein Zustand an, kommt
am nächsten Tag eine Erinnerung. Der Stand liegt in der Collection
`notification_state` und übersteht einen Neustart. Scheitert der Versand, ruht
dieselbe Sache 15 Minuten. Der letzte Versand samt Fehlermeldung des
Mailservers steht auf der Seite, alles Weitere im Protokoll des Containers
(`[notify]`).

**Zwei Prüfungen in Folge** gelten für HAProxy und seine Ziele
(`lib/notifications/checks.ts`). Ein Neuladen von HAProxy oder ein Container,
der beim Update ersetzt wird, löst so nichts aus. Ist der Zustand unbekannt (Docker-Socket weg, kein
Stats-Socket, Ziel ohne Healthcheck), wird nichts gemeldet.

### Kanäle: `lib/notifications/channel*.ts`

Je Kanal ein Name, eine Art, ein Schalter und eine eigene Auswahl der
Ereignisse oben. Die Schalter unter „Ereignisse“ gelten nur für die Mail.
Höchstens 20 Kanäle, Collection `notification_channels`.

| Art | Zugang | Was hinausgeht |
|---|---|---|
| Slack | Adresse eines „Incoming Webhook“ | Block Kit, fremder Text als `plain_text` |
| Mattermost | Adresse eines eingehenden Webhooks | Markdown, maskiert |
| Discord | Adresse eines Webhooks | ein Embed, `allowed_mentions` leer |
| Microsoft Teams | Adresse aus „Workflows“ | Adaptive Card, fremder Text als `TextRun` |
| Telegram | Token des Bots und Chat-ID | HTML über `sendMessage` |
| Allgemeiner Webhook | Adresse und Schlüssel für die Signatur | JSON, unterschrieben |

- **Der Zugang ist ein Geheimnis**, auch die Adresse: wer sie kennt, schreibt in
  den Channel. Er liegt verschlüsselt in der Zeile (`access`), der Browser
  erfährt nur, ob er lesbar ist. In Protokoll, Log und Fehlermeldungen steht er
  nie. Die Meldungen von Node nennen den Server („getaddrinfo ENOTFOUND …“),
  `channel-transport.ts` übersetzt sie deshalb in eigene Sätze. Den Grund, den
  der Dienst selbst nennt, zeigt Strix nur, wenn nichts aus der Adresse darin
  vorkommt.
- **Nur https.** Der allgemeine Webhook darf auch http, aber nur an Adressen im
  eigenen Netz (`10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `127/8`, `::1`,
  `fc00::/7`). Geprüft wird die Adresse, zu der verbunden wird, auch wenn ein
  Name eingetragen ist. Link-lokale Adressen gehören nicht dazu: unter
  `169.254.169.254` geben Cloud-Anbieter Zugangsdaten der Maschine heraus.
  Weiterleitungen folgt Strix nicht. Bei https prüft es das Zertifikat immer,
  eine eigene CA lässt sich hier nicht hinterlegen.
- **Zehn Sekunden** für die ganze Anfrage. Mail und Kanäle gehen zugleich
  hinaus, ein Fehlschlag hält die anderen nicht auf.
- **Dämpfung je Kanal**, mit denselben Regeln wie bei der Mail. Kam eine
  Meldung bei einem Kanal nicht an, versucht es Strix nur dort noch einmal. Die
  Entwarnung („Ziele antworten wieder“) bekommt nur, wer den Ausfall gemeldet
  bekam (`resolveOutage`).
- **Titel und Link sind die der Mail** zum selben Ereignis
  (`notificationHeadline`), der Text ist kürzer (`channel-message.ts`). Die
  Sprache ist die der Mails.
- **Zustand je Kanal:** letzter Versuch, letzter Fehler und wann zuletzt etwas
  ankam, in `notification_state` (`channel_<id>`). „Test senden“ geht auch an
  einen ausgeschalteten Kanal, zehnmal in zehn Minuten.
- **Abgleich:** Kanäle gehen mit dem Datenteil an die Folgeknoten
  ([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)), der Zustand nicht. Über
  API und MCP gibt es sie nicht ([`mcp.md`](mcp.md)).

**Der allgemeine Webhook** schickt `POST` mit diesem Rumpf:

```json
{
  "id": "0a9010cc-c969-4cdb-b8a6-08441eefa3c0",
  "event": "backend_down",
  "severity": "danger",
  "title": "shop.example.org: kein Ziel antwortet",
  "text": "Anfragen bekommen eine Fehlerseite.",
  "target": "shop.example.org",
  "server": "proxy01",
  "url": "https://strix.example.org/reverse-proxy",
  "at": "2026-12-22T11:22:58.650Z"
}
```

`event` ist ein Name aus der Tabelle oben oder `test`, `severity` eines von
`danger`, `warning`, `success`, `info`. `target` und `url` können `null` sein.
Zugestellt heißt: Antwort mit 2xx.

| Kopfzeile | Inhalt |
|---|---|
| `X-Strix-Id` | dieselbe Kennung wie `id` |
| `X-Strix-Timestamp` | Unix-Zeit in Sekunden |
| `X-Strix-Signature` | `sha256=` und HMAC-SHA256 (hex) über `<Zeitstempel>.<Rumpf>` mit dem Schlüssel des Kanals |

Der Empfänger rechnet die Signatur über den **unveränderten** Rumpf nach,
vergleicht in konstanter Zeit und lehnt einen Zeitstempel ab, der älter als
etwa fünf Minuten ist. Wer sich die Kennungen dieser fünf Minuten merkt,
erkennt auch eine Wiederholung innerhalb der Frist.

```js
const expected = 'sha256=' + createHmac('sha256', key).update(`${timestamp}.${rawBody}`).digest('hex');
```

**Eine neue Art** braucht einen Eintrag in `CHANNEL_KINDS` (`lib/types.ts`),
ihre Felder in `channel-kinds.ts`, deren Prüfung in `channel-access.ts` und
eine Funktion für das Format in `channel-format.ts`, die maskiert, was von
außen kommt. **Ein neues Ereignis** braucht zusätzlich zur Mail einen Text in
`channel-message.ts`.

**Was die Mails nicht können.** Läuft Strix selbst nicht, verschickt niemand
etwas: einen Ausfall von Strix oder des ganzen Servers meldet nur eine
Überwachung von außen. Ein Mailserver, der über das eigene HAProxy erreichbar
ist, bekommt die Meldung über dessen Ausfall nicht. Für einen Kanal gilt
dasselbe.

Die Mails tragen den Rahmen aus `ui/mail/layout.ts` (`lib/mail/layout.ts`,
`renderStrixMail`). Im Fuß steht diese Installation (Name des Servers, Adresse
der Oberfläche). Links in die Oberfläche gibt es nur, wenn unter „Allgemein"
die Adresse von Strix eingetragen ist. Alle
Mails ansehen, ohne etwas zu verschicken:
`node node_modules/tsx/dist/cli.mjs scripts/preview-mail.ts`, mit einer
Darstellung `… scripts/preview-mail.ts de --brand` (Name, Farbe und Logo
einzeln mit `--brand-name=`, `--brand-color=`, `--brand-logo=`).

**Die Mails folgen der Darstellung** (`lib/mail/branding.ts`, `mailBrand` und
`mailAccent` in `lib/mail/layout.ts`):

- **Logo als Anhang, nicht als Adresse.** Ein eigenes Logo hängt wie das von
  Strix mit `cid:` an der Mail (`brand-logo`, die helle Fassung
  `brand-logo-dark` für dunkles Design). Erwogen war ein Bild über
  `publicUrl` + `/api/branding/logo/light?v=…`. Dagegen sprach: der Rahmen lädt
  bewusst nichts nach (das Öffnen überträgt sonst die IP des Empfängers), viele
  Programme zeigen Bilder von außen erst nach einem Klick, und bei einer
  internen Installation erreicht ein Telefon unterwegs die Adresse nicht. Der
  Preis: das Logo reist mit jeder Mail. SVG zeigen Gmail und das klassische
  Outlook auf keinem der beiden Wege, WebP das klassische Outlook nicht. Vorher
  stand dann ein leerer Rahmen mit dem Namen darin in der Mail. Deshalb rechnet
  der Versand ein solches Logo mit `sharp` in ein PNG um (96 px hoch, dreimal
  die Anzeigehöhe, im Prozess gemerkt); gelingt das nicht, hängt unter
  derselben Kennung das Logo von Strix.
- **Größe.** Aus dem Kopf der Datei gelesen (`imageDimensions`), angezeigt 32
  Pixel hoch und höchstens 200 breit, mit `width` und `height` für Outlook.
  Lässt sie sich nicht lesen, bleibt der Kopf von Strix.
- **Name** fett im Fuß und als Alternativtext am Logo, und als Anzeigename des
  Absenders, wenn der eingetragene Absender keinen eigenen nennt. Der Satz
  „Diese Mail kommt von der Strix-Installation …“ bleibt: er meint die Software.
- **Farbe.** Dieselbe Regel wie in der Oberfläche (`deriveAccent`): Weiß auf dem
  Akzent mindestens 4,5:1, dazu Töne für Hinweisflächen und dunkles Design,
  jeweils mit 4,5:1 für die Schrift darauf. Die Bausteine schreiben das Grün als
  feste Werte; der Rahmen tauscht sie am Ende aus, aber nur, wo sie als Wert
  stehen (`:#…`, `="#…"`), nie im Text.
- **Ohne Darstellung Byte für Byte wie vorher**, die Tests in `tests/mail/`
  blieben dafür unverändert. Der Rahmen ist synchron: die Darstellung liegt am
  Prozessobjekt (`knownMailBranding`), gelesen beim Start und nach dem
  Speichern unter „Darstellung“, das Logo selbst erst beim Versand.

## Darstellung: `lib/branding/`

Unter „Darstellung" (`app/(app)/system/darstellung`) gibt der Betreiber der
Oberfläche ein eigenes Logo (dazu eine helle Fassung für dunkle Flächen und
ein Symbol für den Tab), eine Pille neben dem Logo, einen Namen für den
Browser-Tab und eine Akzentfarbe. Ohne Einstellung ist alles wie vorher: das
Layout schreibt dann nichts in den Kopf der Seite und lässt die Favicons aus
`public/` stehen.

- **Wo es liegt.** Collection `branding`: die Zeile `main` mit Name, Pille,
  Farbe und je Bild Art, Größe und Fingerabdruck, je Bild eine eigene Zeile
  (`image-logo`, `image-logoDark`, `image-icon`) mit der Datei als Base64. Das
  Layout liest bei jeder Seite nur `main`, über den Schlüssel, ohne
  Zwischenspeicher im Prozess (Layout und Routen laufen in Next in getrennten
  Modulgraphen, ein Speicher zeigte nach dem Speichern an einer Stelle das
  Alte). Die Sicherung nimmt alles mit, es steht in der Datenbank.
- **Farben an der Wurzel, Server-gerendert.** `brandingStyle` schreibt eine
  Regel `:root:root{--accent:…}` in den Kopf: die doppelte Pseudoklasse
  schlägt `:root` aus `ui/css`, unabhängig von der Reihenfolge der Stylesheets.
  Gesetzt werden `--accent`, `--accent-hover`, `--accent-light`,
  `--accent-subtle`, `--accent-glow` und `--primary-fg`, jede als
  `light-dark(hell, dunkel)`. Die neutralen Flächen bleiben. Alle Werte rechnet
  `lib/branding/color.ts` aus, aus der Eingabe geht nichts unverändert hinein.
- **Kontrast.** Im hellen Design steht weiße Schrift auf dem Akzent. Erreicht
  Weiß darauf nicht 4,5:1 (WCAG AA), nimmt die Oberfläche die hellste dunklere
  Fassung in OKLCH, die es schafft. Im dunklen Design ist es umgekehrt:
  `darkAccent` hellt auf, bis die Farbe auf der dunklen Karte lesbar ist, und
  die Schrift darauf ist dunkel. Gespeichert bleibt die gewählte Farbe.
- **Bilder.** SVG, PNG und WebP bis 256 KB, geprüft an den ersten Bytes
  (`sniffLogoType` aus den Fehlerseiten). Ein SVG mit Skript, Ereignis,
  `javascript:`, `foreignObject` oder Entitäten wird abgelehnt. Ausgeliefert
  ohne Anmeldung von `/api/branding/logo/light|dark` und
  `/api/branding/favicon`, mit `?v=<Fingerabdruck>` ein Jahr im Cache, ohne
  ihn `no-cache` mit ETag. Dort gilt `Content-Security-Policy: sandbox`, eine
  eigene Regel in `next.config.ts`: die allgemeine CSP von dort überschriebe
  eine, die die Route selbst setzt.
- **Symbol im Tab.** Ein hochgeladenes gilt immer. Sonst mit Namen dessen
  Anfangsbuchstabe auf dem Akzent, mit Farbe allein das Zeichen von Strix in
  der Farbe. Aus einem breiten Logo wird kein Quadrat geschnitten.
- **Mails und Fehlerseiten folgen.** Die Mails nehmen Name, Logo und Farbe
  (siehe „Benachrichtigungen“), die Fehlerseiten von HAProxy und die
  Passwortabfrage ebenso, soweit dort unter „Selbst gestalten“ nichts anderes
  gesetzt ist ([`reverse-proxy.md`](reverse-proxy.md), „Die Fehlerseiten“).
  Speichern schreibt die Fehlerdateien neu, die Strix selbst geschrieben hat,
  mit Sicherung, `haproxy -c` und Reload; eine Seite von Hand bleibt stehen.
  Die Route antwortet mit `pages` (geschrieben, stehen geblieben, Fehler), und
  die Seite meldet ein Scheitern in einem eigenen Toast.
- **Logo in Bausteinen.** `ui/primitives/Logo.tsx` liest `useBrand()`
  (`ui/primitives/brand.tsx`, Provider im Wurzel-Layout) und zeigt das eigene
  Logo samt Pille. Seitenleiste, Anmeldung, Assistent und die Fehlerseiten der
  Oberfläche bekommen es damit ohne Änderung. Die helle Fassung
  zeigt es im dunklen Design (`.logo-on-dark`). Das Logo von Strix selbst ist
  eine Zeichnung im Dokument mit Farben aus `--logo-*`, gebaut von
  `assets/brand/build.mjs`.
- **Der Name** steht im Tab (`DocumentTitle`, `generateMetadata` der Seiten
  außerhalb der Hülle) und als Alternativtext des Logos. Texte, die „Strix"
  sagen, bleiben: sie meinen die Software.
- **Was nicht folgt.** Der Name in Authenticator-Apps (`lib/totp.ts`) und bei
  Passkeys: ein geänderter Name dort passte nicht mehr zu schon eingerichteten
  Geräten. Die Palette der Diagramme (`--viz-*` in `ui/css/charts.css`) ist
  gegen Farbsehschwächen geprüft und bleibt ebenfalls. Eine eigene HTML-Datei
  für die Fehlerseiten geht unverändert hinaus. Bis 0.6 folgten auch Mails und
  Fehlerseiten nicht; gewünscht ist inzwischen, dass sie es tun.

## Sicherung: `lib/backup/`

Unter „Sicherung", Reiter „Sichern“, lässt sich eine **komplette Sicherung
herunterladen** (`lib/backup/download.ts`) oder **HAProxy ohne Strix** (siehe
unten). Beide Routen verlangen das Passwort des Kontos: im Archiv liegen private
Schlüssel. Die Sicherung entsteht frisch im Daten-Ordner, geht als Strom hinaus und
ist danach dort weg, ein Ordner auf dem Server ist nicht nötig. Ein Archiv aus dem
Ordner lädt man in der Liste unter „Zurückspielen“. API und MCP können beides mit
Absicht nicht.

Darunter stellt man einen Ordner **auf dem Server** ein, eine Uhrzeit und wie viele Archive liegen bleiben. Die anderen
Reiter: „Zurückspielen“ (`?bereich=zurueckspielen`) und „Historie“
(`?bereich=historie`, die Läufe mit ihren Schritten). Ein laufender Lauf steht
im Fenster der Läufe, nicht auf der Seite. Ein Lauf (täglich oder auf Knopfdruck)
schreibt `strix-backup-JJJJMMTT-HHMMSS.tar.gz` dorthin, mit einem
Sicherungsschlüssel verschlüsselt als `….tar.gz.gpg` (siehe „Verschlüsselung“):

| Im Archiv | Inhalt |
|---|---|
| `manifest.json` | Fassung von Strix, Zeitpunkt, Art des Laufs, Fingerabdruck des Schlüssels, ob verschlüsselt geschrieben wurde (seit 0.5, `lib/backup/manifest.ts`) |
| `database.sql` | die Datenbank, mit `pg_dump` im Postgres-Container geschrieben |
| `data/secrets.json` | der Schlüssel zu den verschlüsselten Werten |
| `haproxy/` | `/etc/haproxy`: Konfiguration, Zertifikate, Fehlerseiten |
| `.acme.sh/` | Konten bei den Zertifizierungsstellen, Zertifikate, wann sie erneuert werden, DNS-Zugangsdaten |

Nicht im Archiv: das Zugriffsprotokoll und die Abbilder.

- **Ein Helfer-Container schreibt, nicht Strix.** Der Ordner liegt auf dem
  Server und wird in der Oberfläche eingestellt, und ein laufender Container
  kann sich keinen Ordner nachträglich einbinden. Also startet Strix je Lauf
  einen zweiten Container aus dem eigenen Abbild, der die Volumes von Strix nur
  lesend und den Ordner bekommt. Ein anderer Ordner braucht damit weder eine
  Änderung an Compose noch einen Neustart.
- **Der Ordner geht als Einbindung an Docker und nie in ein Kommando.** Geprüft
  wird er trotzdem eng (`checkHostPath`): ein Doppelpunkt trennt in einer
  Einbindung Quelle, Ziel und Optionen, und in Ordnern des Systems räumt kein
  Lauf als root Dateien weg.
- **Ein stimmiger Stand.** `/etc/haproxy` und `/root/.acme.sh` kommen hinter der Sperre
  der Läufe erst in den Zwischenordner, zu Datenbank und Schlüssel, und von dort ins
  Archiv. Ein Vorgang oder Abgleich, der nebenher Dateien tauscht, ließe `tar` sonst
  scheitern oder einen halben Stand ins Archiv.
- **Geschrieben wird unter einem vorläufigen Namen**, erst danach umbenannt.
  Ein abgebrochener Lauf hinterlässt kein Archiv, das wie ein fertiges aussieht
  und als jüngstes ein gutes verdrängt.
- **Aufgeräumt wird nur, was wie ein Archiv von Strix heißt.** Was sonst im
  Ordner liegt, bleibt liegen. `tests/backup/backup.test.ts` lässt eine echte
  Shell das Skript des Helfers nachrechnen.
- **Das Archiv enthält private Schlüssel und ist in der Vorgabe nicht
  verschlüsselt.** Es hat die Rechte 600, mehr Schutz gibt Strix ihm ohne
  Sicherungsschlüssel nicht. Mit einem verschlüsselt Strix es, siehe unten.
- Scheitert ein Lauf, geht eine Mail hinaus (`backup_failed`), wenn
  Benachrichtigungen eingerichtet sind.

### HAProxy ohne Strix: `lib/backup/standalone.ts`

`POST /api/haproxy/standalone` liefert `haproxy-standalone-JJJJ-MM-TT.tar.gz`.
Entpackt und mit `docker compose up -d` gestartet, läuft der Reverse-Proxy auf
irgendeinem Linux-Server weiter, auch wenn es Strix nicht mehr gibt:

| Im Archiv | Inhalt |
|---|---|
| `haproxy/` | `/etc/haproxy` mit Konfiguration, Zertifikaten, Fehlerseiten und Listen, ohne die Kopien und Zwischenstände, die Strix danebenlegt |
| `docker-compose.yml` | HAProxy mit dem laufenden Abbild, im Netz des Hosts |
| `README.txt` | deutsch und englisch: Start, wann welches Zertifikat abläuft, was ohne Strix fehlt |

- **Der ganze Ordner und nicht nur `haproxy.cfg`.** Die Konfiguration nennt
  Zertifikate, Fehlerseiten und Listen mit festen Pfaden. Allein startet sie
  nirgends, der frühere Download nur dieser Datei half also niemandem.
- **Zusammengestellt unter `withProxyLockLocal`**, sonst könnte ein Lauf gerade
  halbe Dateien ablegen. Lokal, weil Lesen auch auf einem Folgeknoten geht und den
  Abgleich nicht anstößt.
- **Was ohne Strix fehlt**, steht in der Anleitung statt nirgends: niemand
  erneuert die Zertifikate, niemand frischt die Sperrlisten auf, und an Websites
  mit Benutzersperre kann sich niemand mehr anmelden. Prüft HAProxy Client-Zertifikate,
  stehen dort die Tage, an denen Zertifizierungsstelle und CRL ablaufen, mit den
  Websites, an denen danach niemand mehr hineinkommt.
- **Keine Sicherung.** Datenbank, Schlüssel und DNS-Zugangsdaten sind nicht dabei,
  zurückspielen lässt sich das Archiv nicht.

### Verschlüsselung: der Sicherungsschlüssel

Auf dem Reiter „Einstellungen“ steht die Karte „Verschlüsselung“. Wer dort
einen **Sicherungsschlüssel** einträgt (eine Passphrase, mindestens 12 Zeichen,
`lib/backup/passphrase.ts`), bekommt ab dem nächsten Lauf
`strix-backup-JJJJMMTT-HHMMSS.tar.gz.gpg` statt `.tar.gz`.

- **Zwei Schlüssel, zwei Namen.** „Schlüssel“ heißt auf der Seite und im
  Archiv `encryptionKey` aus `secrets.json`: er verschlüsselt Werte in der
  Datenbank und geht mit ins Archiv. Der „Sicherungsschlüssel“ verschlüsselt
  das Archiv selbst und steht in keinem. Wer ihn verliert, kann eine
  verschlüsselte Sicherung nicht zurückspielen: die Karte sagt das sichtbar,
  bevor man ihn setzt.
- **Das Verfahren ist `gpg --symmetric`** (OpenPGP, AES-256, Integritätsschutz
  über MDC, der Sicherungsschlüssel wird mit SHA-512 und der höchsten Zahl an
  Runden zum AES-Schlüssel, `GPG_ENCRYPT_FLAGS` in `lib/backup/run.ts`). Kein
  eigenes Format: das Archiv lässt sich auf jedem Linux mit gpg entschlüsseln,
  auch wenn es Strix nicht mehr gibt. `openssl enc` schied aus, weil es
  Veränderungen am Archiv nicht bemerkt. Im Abbild liegt dafür das Paket `gpg`
  (rund 3 MB), ohne gpg-agent: mit `--no-symkey-cache` und einem Schlüssel aus
  einer Datei fragt gpg keinen Agenten.
- **Verschlüsselt wird beim Schreiben.** Im Helfer reicht `tar` an `gpg`
  weiter, im Ordner liegt nie ein Archiv im Klartext. Der Helfer läuft dafür
  mit bash und `pipefail`: scheitert `tar`, gilt der Lauf als gescheitert, auch
  wenn gpg das Wenige sauber verschlüsselt hat. gpg bekommt je Lauf einen
  leeren Ordner als `--homedir`.
- **Der Sicherungsschlüssel liegt verschlüsselt in der Datenbank**
  (`backup_settings.passphrase`, mit `encryptionKey`), weil der nächtliche Lauf
  ihn braucht. Die Oberfläche, die API und MCP erfahren nur `encrypted` (und
  `passphraseUnreadable`). Setzen, ändern und entfernen geht nur in der
  Oberfläche (`PUT /api/backup/encryption`) und verlangt das Passwort des
  Kontos, wie das Zurückspielen. Ändern und Abschalten fragen vorher nach.
- **Er steht in keiner Kommandozeile und in keiner Umgebung.** Der Helfer liest
  ihn aus `/data/.backup-passphrase` (600), die Strix für die Dauer des Laufs
  schreibt und danach löscht (auch beim Start, falls ein Lauf abbrach). In der
  Umgebung des Helfers stünde er in `docker inspect`. Die Datei liegt neben
  `secrets.json`, mit dem sich der gespeicherte Schlüssel ohnehin lesen lässt.
- **Unlesbar ist nicht „keiner“.** Passt `encryptionKey` nicht mehr zum
  gespeicherten Sicherungsschlüssel (`ENCRYPTION_KEY` wurde geändert), scheitert
  der Lauf mit dieser Meldung und einer Mail. Er schreibt nicht ersatzweise
  unverschlüsselt in einen Ordner, für den jemand Verschlüsselung eingestellt
  hat. Die Karte zeigt den Zustand, behoben wird er durch neues Eintragen.
- **Schon geschriebene Archive bleiben, wie sie sind.** Ein neuer Schlüssel
  gilt ab der nächsten Sicherung, alte Archive brauchen den alten. Die
  Aufbewahrung zählt verschlüsselte und unverschlüsselte zusammen.
- **Die Sicherung vor dem Zurückspielen** wird im Ordner mit dem dann
  gespeicherten Sicherungsschlüssel verschlüsselt. Ohne Ordner landet sie im
  Daten-Ordner und bleibt unverschlüsselt: dort liegt `secrets.json` im
  Klartext daneben.

Geprüft im November 2026 mit Docker, in einem Container aus
`node:24-bookworm-slim` mit der `apt`-Zeile des `Dockerfile` (gpg 2.2.40), mit
demselben Aufruf wie `runHelper` (kein TTY, kein Netz, die Volumes nur lesend):
der Helfer schreibt das Archiv, auch mit schreibgeschütztem
Wurzeldateisystem; ohne Schlüsseldatei scheitert er, statt unverschlüsselt zu
schreiben; `docker inspect` und die Ausgabe des Helfers enthalten den
Schlüssel nicht; kein gpg-agent wird gestartet; das Kommando aus
`lib/backup/decrypt.ts` entschlüsselt, meldet einen falschen Schlüssel als
`BAD_PASSPHRASE` und lehnt ein verändertes Archiv ab; ein Debian 12 mit
gewöhnlichem `gnupg` entschlüsselt mit dem Kommando aus „Von Hand“.
`tests/backup/` rechnet dasselbe bei jedem Lauf mit einem echten gpg nach. Der
ganze Weg über die Oberfläche (Karte, nächtlicher Lauf, Zurückspielen eines
verschlüsselten Archivs im Stack) ist damit noch nicht durchgespielt.

### Zurückspielen

Unter „Sicherung", Reiter „Zurückspielen" (`lib/backup/restore.ts`,
das Skript des Helfers in `lib/backup/restore-script.ts`). Der Ablauf:

1. **Bereitlegen.** Ein Archiv aus dem Ordner (die Liste stammt aus dem
   letzten Lauf; ein kurzer Helfer kopiert es, denn Strix sieht den Ordner
   nicht) oder hochgeladen, etwa beim Umzug von einem anderen Server. Der
   Upload geht gestreamt auf die Platte, höchstens 512 MB: eine Sicherung ist
   ein paar MB plus die Datenbank, und die wächst vor allem mit Statistik und
   Protokoll. Es liegt immer höchstens ein Archiv bereit, in
   `/data/.restore/`, und es wird nach dem Lauf oder beim Verwerfen gelöscht.
   **Ein verschlüsseltes Archiv wird hier entschlüsselt**, vor der Prüfung
   (`lib/backup/decrypt.ts`). Erkannt wird es am Inhalt, nicht am Namen: ein
   hochgeladenes heißt, wie der Benutzer es genannt hat. Zuerst mit dem
   gespeicherten Sicherungsschlüssel. Ist keiner gespeichert oder passt er
   nicht (ein Archiv von einem anderen Server, ein inzwischen geänderter
   Schlüssel), bleibt die Datei als `archive.tar.gz.gpg` liegen, und die Seite
   fragt nach dem Schlüssel (`POST /api/backup/restore/unlock`, begrenzt auf
   zehn Versuche in 15 Minuten). Ein falscher Schlüssel ist eine Meldung, das
   Archiv wartet weiter. Ein verändertes oder abgeschnittenes lehnt gpg auch
   mit dem richtigen ab, dann wird es gelöscht. Danach liegt in
   `/data/.restore/` ein gewöhnliches `.tar.gz`, und alles Weitere ist wie bei
   einem unverschlüsselten: der Helfer des Zurückspielens kennt keine
   Verschlüsselung. Der Daten-Ordner ist dafür der richtige Ort, dort liegen
   `secrets.json` und die privaten Schlüssel ohnehin im Klartext. Den
   Sicherungsschlüssel bekommt gpg aus einer Datei (600) in einem eigenen
   Temp-Ordner: `lib/ssh.ts` gibt ein Kommando als Argument an bash, ein
   Heredoc stünde samt Inhalt in `ps`.
2. **Prüfen**, bevor irgendetwas angefasst wird (`lib/backup/archive.ts`):
   `tar -t` liest das Archiv bis zum Ende, es muss `database.sql`,
   `data/secrets.json`, `haproxy/haproxy.cfg` und `.acme.sh/` enthalten, die
   Datenbank muss mit der Schlusszeile von `pg_dump` enden, Namen außerhalb
   des Ordners, Verweise dorthin und Geräte werden abgelehnt. Die Namen tragen
   teils `./` davor (der Zwischenordner wird mit `-C … .` gepackt), teils
   nicht. Ein Archiv ohne `manifest.json` (vor 0.5) gilt mit unbekannter
   Fassung, der Zeitpunkt kommt dann aus dem Dateinamen. Die Seite zeigt
   Zeitpunkt, Fassung, Größe und Inhalt.
3. **Bestätigen** mit dem Passwort des Kontos und einem abgetippten Wort. Die
   Seite sagt vorher sichtbar, was ersetzt wird, dass alle Sitzungen enden und
   dass man sich danach mit den Konten aus der Sicherung anmeldet.
4. **Vorher sichern.** Strix sichert den aktuellen Stand über den gewöhnlichen
   Weg. Mit eingestelltem Ordner dorthin, als
   `strix-backup-…-vor-ruecksicherung.tar.gz`: die Aufbewahrung räumt nur Namen
   ohne Zusatz weg, diese Archive bleiben also, bis jemand sie löscht. Ohne
   Ordner nach `strix-before-restore.tar.gz` im Daten-Ordner (`data/strix/` auf
   dem Server), eine frühere wird ersetzt. Scheitert diese Sicherung, wird
   nicht zurückgespielt. Die herausgeschriebene Datenbank bleibt als
   `before.sql` für ein Zurückrollen liegen. Im Ordner wird sie mit dem jetzt
   gespeicherten Sicherungsschlüssel verschlüsselt (`….tar.gz.gpg`), im
   Daten-Ordner nicht. Die Seite sagt das vor dem Start.
5. **Der Helfer.** Strix startet `strix-restore` (Name des eigenen Containers mit
   `-restore` dahinter) aus dem eigenen Abbild, mit allen Volumes von Strix
   schreibend und darüber dem Docker-Socket, wie `strix-updater` beim
   Selbst-Update. Er packt das Archiv aus und legt den neuen Stand in jedem
   Volume neben den alten (`.strix-restore-new`), solange Strix noch läuft und
   nichts verändert ist. Dann der Reihe nach:
   - **Strix anhalten** (`strix-ctl stop`), Postgres läuft weiter.
   - **Datenbank einspielen** (`strix-ctl restore-db`): die Datei geht über die
     Engine nach `/tmp` im Postgres-Container, dort `psql
     --single-transaction -v ON_ERROR_STOP=1` mit `DROP SCHEMA public
     CASCADE`, `CREATE SCHEMA public`, der Datei und dem Löschen der
     Sitzungen, alles in einer Transaktion. Geleert wird das Schema, weil eine
     Sicherung aus einer älteren Fassung nicht jede Tabelle kennt; was fehlt,
     legt Strix beim Start an. Scheitert eine Zeile, ist nichts verändert.
   - **Dateien tauschen**: in `/etc/haproxy` und `/root/.acme.sh` geht der
     alte Stand nach `.strix-restore-old`, der neue hinein, alles Umbenennungen
     auf demselben Dateisystem. Dazu `secrets.json`.
   - **Prüfen** (`strix-ctl check`, `haproxy -c` im HAProxy-Container, steht er,
     in einem einmaligen Container aus seinem Abbild), dann **neu laden**
     (`strix-ctl reload`). HAProxy lädt die Konfiguration aus der Sicherung nie
     ungeprüft.
   - **Strix starten.**

   Scheitert ein Schritt nach dem Anhalten, tauscht der Helfer die Dateien
   zurück, spielt `before.sql` ein (ohne die Sitzungen zu löschen: wer
   zurückspielen wollte, bleibt angemeldet), lädt HAProxy noch einmal, falls
   es den neuen Stand schon geladen hatte, und startet Strix. Scheitert das
   Zurücktauschen selbst, bleibt `.strix-restore-old` liegen, und ein neuer Lauf
   beginnt erst, wenn es von Hand geprüft und entfernt ist.
   Wird der Helfer beendet, während er die Dateien tauscht, tauscht er sie erst
   fertig und dann zurück. Sobald er aufräumt, gilt der neue Stand.
6. **Abschluss.** Der Helfer schreibt jeden Schritt nach
   `/data/.restore/progress`, weil die Datenbank gerade ersetzt wird. Der neue
   Strix-Prozess liest die Datei beim Start (`reconcileRestore`), trägt den Lauf
   in `restore_runs` und ins Protokoll der zurückgespielten Datenbank ein, dazu
   den Lauf der Sicherung von vorher in `backup_runs`, und räumt
   `/data/.restore/` auf. Scheitert der Helfer, bevor er Strix anhält, schließt
   der laufende Prozess den Lauf, spätestens nach einer Minute (Scheduler).

**Der Schlüssel.** `encryptionKey` kommt mit `data/secrets.json` aus der
Sicherung zurück. `ENCRYPTION_KEY` aus der Umgebung gewinnt aber auch danach.
Das Manifest nennt den Fingerabdruck des Schlüssels, mit dem die Datenbank der
Sicherung verschlüsselt ist; passt der, mit dem Strix danach liefe, nicht dazu,
wird nicht zurückgespielt (die Seite sagt, welche Variable zu setzen oder zu
entfernen ist). Ohne Manifest bleibt es bei einer Warnung, falls
`ENCRYPTION_KEY` gesetzt ist. Nach dem Neustart vergleicht Strix den Schlüssel,
mit dem es läuft, noch einmal und schreibt das Ergebnis als Schritt in den Lauf.

**Der Sicherungsschlüssel danach.** Er steht in der Datenbank, und die kommt
aus dem Archiv: nach dem Zurückspielen gilt der Sicherungsschlüssel, der
gespeichert war, als das Archiv geschrieben wurde, oder keiner, wenn damals
nicht verschlüsselt wurde. Lesbar ist er, weil `secrets.json` aus demselben
Archiv kommt (die Prüfung des Schlüssels oben stellt das sicher). Ein Archiv,
das mit einem eingegebenen Schlüssel entschlüsselt wurde, ändert daran nichts:
gespeichert wird die Eingabe nicht. Die Sicherung von unmittelbar vorher trägt
dagegen den Sicherungsschlüssel von vor dem Zurückspielen. Wer beide
unterscheidet, bewahrt beide auf.

Der laufende Vorgang steht im Fenster der Läufe; auf dem Reiter steht nur eine
Zeile mit „Fortschritt ansehen“. Die Seite verliert die Verbindung, während
Strix neu startet. Das Fenster sagt das und fragt weiter, die Pille lädt neu,
sobald Strix antwortet; ohne Sitzung führt das zur Anmeldung, und danach geht das
Fenster mit dem Ergebnis wieder auf. Das Ergebnis steht außerdem auf dem Reiter.

Steht der Helfer mitten im Lauf still (Neustart von Docker), bleibt Strix
angehalten: `docker start strix`, beim Start schließt Strix den Lauf als
abgebrochen ab, und die Schritte zeigen, wie weit er kam.

#### Von Hand

Der Rückfall, wenn Strix selbst nicht mehr läuft oder der Server neu ist und
die Oberfläche nicht starten soll. Auf einem Server mit Docker, auf dem Strix
noch nicht läuft, in einem leeren Ordner mit `docker-compose.yml` (hier
`/opt/strix`):

```bash
cd /opt/strix

# 1. Das Archiv auspacken
mkdir /tmp/strix-restore
tar -xzf /srv/strix-backup/strix-backup-JJJJMMTT-HHMMSS.tar.gz -C /tmp/strix-restore

#    Ein verschlüsseltes Archiv (….tar.gz.gpg) stattdessen erst entschlüsseln:
#    read -rsp 'Sicherungsschlüssel: ' KEY && echo
#    printf '%s\n' "$KEY" | gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
#      -o /tmp/strix-backup.tar.gz -d /srv/strix-backup/strix-backup-JJJJMMTT-HHMMSS.tar.gz.gpg
#    unset KEY
#    tar -xzf /tmp/strix-backup.tar.gz -C /tmp/strix-restore && rm /tmp/strix-backup.tar.gz

# 2. Nur die Datenbank starten und einspielen
docker compose up -d --wait postgres
docker exec -i strix-postgres psql -U strix -d strix -q -v ON_ERROR_STOP=1 < /tmp/strix-restore/database.sql

# 3. Schlüssel, HAProxy und Zertifikate in den Ordner der Daten legen
mkdir -p data/strix data/haproxy data/acme
cp -a /tmp/strix-restore/data/. data/strix/
cp -a /tmp/strix-restore/haproxy/. data/haproxy/
cp -a /tmp/strix-restore/.acme.sh/. data/acme/
rm -rf /tmp/strix-restore

# 4. Starten
docker compose up -d
```

Die Namen im Archiv sind die aus dem Container (`data/`, `haproxy/`,
`.acme.sh/`), die Unterordner auf dem Server heißen `strix/`, `haproxy/` und
`acme/`: daher das Kopieren Stück für Stück. Strix darf erst starten, wenn die
Datenbank eingespielt ist, sonst legt es eine frische an.

**Zum Entschlüsseln von Hand:** erst in eine Datei, dann auspacken, nicht
`gpg … | tar`. Ob das Archiv verändert wurde, weiß gpg erst am Ende, und `tar`
hätte bis dahin schon ausgepackt. Endet gpg mit einem Fehler, die Datei
verwerfen. Das Kommando oben liest den Sicherungsschlüssel selbst
(`read -rs`, ohne Anzeige) und gibt ihn über stdin an gpg: so braucht es weder
gpg-agent noch pinentry und geht auch dort, wo `gpg -d` am fehlenden Terminal
scheitert. `printf` ist in bash eingebaut, der Schlüssel steht in keiner
Kommandozeile. Fehlt gpg auf dem Server: `apt install gnupg`.

Geprüft im November 2026 gegen den ganzen Stack: mit `install.sh --uninstall`
alles entfernt,
zurückgespielt, danach Anmeldung, Ziele und das ausgestellte Zertifikat wieder
da. Der Lauf, aus dem das Archiv stammt, steht nach dem Zurückspielen von Hand
als abgebrochen in der Historie: der Stand der Datenbank wurde mitten in ihm
herausgeschrieben. Über die Oberfläche schließt Strix ihn danach als gelungen
ab (`settleArchiveRun`).

Das Zurückspielen über die Oberfläche ist im November 2026 gegen einen eigenen
Stack unter Docker Desktop geprüft (Kopie von `scripts/verify/compose.yml`):
Konto A, Gruppe und TCP-Ziel angelegt, gesichert; dann Konto B statt A, Ziel
geändert; aus dem Ordner zurückgespielt. Danach meldete sich A an, B nicht
mehr, Ziel und `haproxy.cfg` waren die der Sicherung, HAProxy lief mit ihnen,
die Sicherung `…-vor-ruecksicherung` lag im Ordner. Ebenso geprüft: ein
beschädigtes und ein fremdes Archiv werden beim Hochladen abgelehnt und nichts
ändert sich; ein Archiv mit ungültiger Konfiguration endet am Schritt „Prüfen",
Dateien und Datenbank kommen zurück, die Sitzung bleibt; ein Archiv ohne
Manifest und ohne zwei Tabellen spielt sich ein, die Tabellen legt Strix beim
Start an; ohne Ordner landet die Sicherung von vorher in
`strix-before-restore.tar.gz` im Daten-Ordner. Der Zähler der Anmeldeversuche
liegt im Daten-Ordner und gehört nicht zur Sicherung: er bleibt beim
Zurückspielen, wie er ist.

## Ausgehende Verbindungen (Firmennetz, Firewall, Proxy)

Was der Server nach außen erreichen muss, wenn eine Firewall ausgehend nur
Freigegebenes durchlässt oder ein Proxy dazwischensteht. Außer DNS, NTP und
SMTP ist alles HTTPS auf TCP 443.

**Freigaben nach Namen, nicht nach Adressen.** Hinter fast allen Hosts stehen
CDNs (Cloudflare, CloudFront, Fastly) mit wechselnden Adressen. Eine Freigabe
nach IP veraltet ohne Vorwarnung. Die Firewall braucht Regeln nach Hostname
(FQDN, SNI) oder einen Proxy, der nach Namen filtert.

Die Liste ist aus dem Code von Strix und der
Dokumentation von Docker zusammengestellt (Stand Dezember 2026). Die Weiterleitungen von Docker Hub und GHCR sind nachgemessen.

### Allgemein

| Ziel | Port | Wer | Wofür | Nötig |
|---|---|---|---|---|
| DNS-Server des Netzes | 53 UDP und TCP | Host, alle Container | Namensauflösung | ja |
| NTP-Server des Netzes | 123 UDP | Host | Uhrzeit. Zertifikate, zweiter Faktor und Ablaufzeiten von Sperren hängen daran | ja |
| Paketquellen der Distribution, `download.docker.com` | 443 (oder 80) | `install.sh` | Docker installieren, falls es fehlt | nur bei der Installation |
| `raw.githubusercontent.com` | 443 | `install.sh`, `curl` von Hand | `install.sh` und `docker-compose.yml` holen | nur bei der Installation |

### Öffentliche Adresse des Servers (Container `strix`)

| Ziel | Port | Wofür | Nötig |
|---|---|---|---|
| `api.ipify.org`, sonst `ipv4.icanhazip.com` | 443 | Unter welcher Adresse der Server von außen gesehen wird: Vorschlag für den DNS-Eintrag der Oberfläche, und ob eine Domain im Dialog eines Ziels auf diesen Anschluss zeigt. Nur bei einer Installation aus dem Internet ohne eigene öffentliche Adresse | nein |

Gefragt wird nur bei einer Installation aus dem Internet, deren Schnittstellen
keine öffentliche IPv4-Adresse tragen, und nur im Assistenten und beim Ändern der
Adresse. Mitgeschickt wird nichts außer der Anfrage. Ohne Freigabe fehlt der
Vorschlag, und die Adresse wird von Hand eingetragen.

### Abbilder

Abbilder holt die **Docker-Engine auf dem Host**, nicht Strix: bei der
Installation, bei `docker compose pull` und bei jedem Update aus der
Oberfläche. Ob es ein neues gibt, fragt dagegen **Strix selbst** (alle sechs
Stunden, `lib/docker/registry.ts`), und zwar dieselben Hosts.

| Ziel | Port | Wer | Wofür | Nötig |
|---|---|---|---|---|
| `ghcr.io` | 443 | Docker-Engine, Strix | Abbild von Strix, Token für den anonymen Abruf | ja |
| `pkg-containers.githubusercontent.com` | 443 | Docker-Engine, Strix | Schichten der Abbilder von GHCR (`ghcr.io` leitet dorthin weiter) | ja |
| `registry-1.docker.io` | 443 | Docker-Engine, Strix | HAProxy und Postgres von Docker Hub | ja |
| `auth.docker.io` | 443 | Docker-Engine, Strix | Token für den anonymen Abruf | ja |
| `production.cloudfront.docker.com` | 443 | Docker-Engine, Strix | Schichten von Docker Hub (Weiterleitung) | ja |
| `production.cloudflare.docker.com` | 443 | Docker-Engine, Strix | Schichten von Docker Hub, je nach Ort und Zeitpunkt statt CloudFront | empfohlen |

Docker nennt die Hosts in der [Freigabeliste für Docker Desktop](https://docs.docker.com/desktop/enterprise/allow-list/),
die Engine braucht davon nur die zum Holen. Gemessen im November 2026 leitete
Docker Hub auf `production.cloudfront.docker.com` weiter; Docker hat beide
Namen schon benutzt, deshalb stehen beide hier.

### Zertifikate und DNS (Container `strix`)

| Ziel | Port | Wer | Wofür | Nötig |
|---|---|---|---|---|
| `acme-v02.api.letsencrypt.org` | 443 | Strix | Zertifikate von Let's Encrypt | mit Let's Encrypt |
| `acme-staging-v02.api.letsencrypt.org` | 443 | Strix | `STRIX_ACME_SERVER=letsencrypt_test` | nur zum Testen |
| `acme.zerossl.com` | 443 | Strix | `STRIX_ACME_SERVER=zerossl` | nur dann |
| Eigener ACME-Server | sein Port | Strix | Eintrag unter „Zertifikate“, „Ausstellung“ | nur dann |
| Der Anbieter für die Anmeldung, etwa `login.microsoftonline.com` oder `accounts.google.com` und `www.googleapis.com`, `oauth2.googleapis.com` | 443 | Strix und der Browser der Benutzer | Anmeldung über OIDC | nur dann |
| `api.cloudflare.com` | 443 | Strix | DNS-Einträge, TXT-Einträge für DNS-01 | mit Cloudflare |
| `api.hetzner.cloud` | 443 | Strix | dasselbe bei Hetzner | mit Hetzner |
| `api.hosting.ionos.com` | 443 | Strix | dasselbe bei IONOS | mit IONOS |
| `ccp.netcup.net` | 443 | Strix | dasselbe bei netcup | mit netcup |
| `api.domrobot.com` | 443 | Strix | dasselbe bei INWX | mit INWX |
| `desec.io` | 443 | Strix | dasselbe bei deSEC | mit deSEC |
| `eu.api.ovh.com`, `ca.api.ovh.com` oder `api.us.ovhcloud.com` | 443 | Strix | dasselbe bei OVHcloud | mit OVHcloud |
| `route53.amazonaws.com` | 443 | Strix | dasselbe bei Route 53 | mit Route 53 |
| `management.azure.com`, `login.microsoftonline.com` | 443 | Strix | dasselbe bei Azure DNS | mit Azure DNS |
| `api.digitalocean.com` | 443 | Strix | dasselbe bei DigitalOcean | mit DigitalOcean |
| Der acme-dns-Server, öffentlich `auth.acme-dns.io` | 443, oder der eingetragene Port | Strix | TXT-Einträge für Domains mit CNAME-Weg | mit acme-dns |
| `1.1.1.1`, `9.9.9.9` | 53 UDP und TCP | Strix (`lib/dns/delegation.ts`) | Ob der CNAME steht, wenn das eigene Netz ihn nicht zeigt | empfohlen mit einem CNAME-Weg |
| Der eigene Nameserver (primär) | 53 TCP, oder der eingetragene Port | Strix | DNS-Einträge und TXT-Einträge für DNS-01 über RFC 2136 | mit RFC 2136 |
| Die Infoblox-Appliance (Grid Master) | 443, oder der eingetragene Port | Strix | dasselbe über die WAPI | mit Infoblox |
| Die Nameserver der Zone, also die des Anbieters | 53 UDP und TCP | Strix (`lib/acme/dns-challenge.ts`) | Nach dem Setzen des TXT-Eintrags fragt Strix jeden von ihnen, ob er ihn zeigt | empfohlen für DNS-01, außer bei eigenen Nameservern |

**Port 53 nach außen beschleunigt DNS-01, nötig ist er nicht.** Strix fragt die
Nameserver der Zone selbst und meldet sich bei der Zertifizierungsstelle, sobald
alle den Eintrag zeigen, höchstens nach fünf Minuten (INWX sechs, netcup und IONOS 15). Sind sie von hier nicht zu
fragen (Firewall), wartet es stattdessen 60 Sekunden. DNS over HTTPS braucht es
nicht.

**Bei RFC 2136 und Infoblox fragt Strix nicht nach**, sondern wartet eine feste
Zeit (die „Wartezeit nach dem DNS-Eintrag" unter „Zertifikate“, „Ausstellung“,
Vorgabe 30 Sekunden). Den TXT-Eintrag muss danach die Zertifizierungsstelle selbst
auflösen können: ein ACME-Server im eigenen Netz über den Nameserver des Netzes,
Let's Encrypt nur, wenn die Zone auch im Internet ausgeliefert wird.

### Länder, Sperrlisten, Mails (Container `strix`)

| Ziel | Port | Wer | Wofür | Nötig |
|---|---|---|---|---|
| `download.db-ip.com` | 443 | Strix (`lib/geoip/fetch.ts`) | Neue Tabellen der Länder und Netzbetreiber. Strix folgt nur Weiterleitungen innerhalb von `db-ip.com` | nein, die mitgelieferte Länder-Tabelle gilt weiter, der Netzbetreiber bleibt unbekannt |
| `raw.githubusercontent.com` | 443 | Strix (`lib/geoip/network-kinds-store.ts`) | Netze von VPN-Anbietern und Rechenzentren (X4BNet), einmal am Tag. Derselbe Schalter wie die Länder-Tabelle | nur, wenn VPN oder Rechenzentren geprüft oder gesperrt werden |
| `mask-api.icloud.com`, `developers.google.com`, `www.bing.com`, `search.developer.apple.com`, `duckduckgo.com` | 443 | Strix (`lib/geoip/network-sources.ts`) | Netze von iCloud Privat-Relay und der Suchmaschinen, einmal am Tag | wie die Zeile darüber: ohne Apple und Google ließen sich diese Listen nicht einschalten |
| `www.spamhaus.org` | 443 | Strix (`lib/haproxy/blocklist-fetch.ts`) | Sperrliste „Spamhaus DROP“, einmal am Tag | nur mit dieser Liste |
| `lists.blocklist.de` | 443 | Strix | Sperrliste „blocklist.de“ | nur mit dieser Liste |
| `check.torproject.org` | 443 | Strix | Marke „Tor“ zu einer Adresse, dazu die Sperrliste „Tor-Ausgänge“ | nein, ohne sie fehlt die Marke |
| SMTP-Server | 587, 465 oder der eingetragene Port | Strix | Mails | wenn Mails eingerichtet sind |
| Syslog-Server oder HTTP-Endpunkt des SIEM | der eingetragene Port (üblich 6514, 514, 443) | Strix | Weiterleitung des Protokolls ([`protokoll.md`](protokoll.md)) | wenn sie eingerichtet ist |

**SMTP geht nicht über einen HTTP-Proxy.** Strix verbindet sich direkt mit dem
Mailserver. Ist das gesperrt, braucht es eine Freigabe in der Firewall oder
einen Mailserver im eigenen Netz.

**Die Weiterleitung des Protokolls geht ebenfalls direkt**, an Syslog wie an
einen HTTP-Endpunkt: ein SIEM steht im eigenen Netz, und Strix benutzt dafür
keinen Proxy aus der Umgebung.

### Eingehend, der Vollständigkeit halber

| Port | Wer | Wofür |
|---|---|---|
| 80 TCP | HAProxy | HTTP, Weiterleitung auf HTTPS, HTTP-01 von Let's Encrypt |
| 443 TCP | HAProxy | HTTPS |
| 443 UDP | HAProxy | HTTP/3 (QUIC) |
| 7080 TCP | Strix | Oberfläche, bis sie unter ihrer Domain erreichbar ist |
| Ports der TCP-Weiterleitungen | HAProxy | was dort eingerichtet ist |

HAProxy selbst braucht nach außen nichts außer den Zielen, zu denen es
weiterleitet. Postgres hat kein Netz.

### Durch einen Proxy

Drei Stellen, jede für sich:

**1. Die Docker-Engine** (Abbilder holen). Sie liest keine Variablen aus der
Shell, sondern aus ihrem Dienst. Als systemd-Ergänzung
`/etc/systemd/system/docker.service.d/http-proxy.conf`:

```ini
[Service]
Environment="HTTP_PROXY=http://proxy.example.org:3128"
Environment="HTTPS_PROXY=http://proxy.example.org:3128"
Environment="NO_PROXY=localhost,127.0.0.1"
```

```bash
systemctl daemon-reload && systemctl restart docker
```

Oder in `/etc/docker/daemon.json` unter `"proxies"` (`http-proxy`,
`https-proxy`, `no-proxy`), dann `systemctl restart docker`. Siehe
[Docker, „Daemon proxy configuration“](https://docs.docker.com/engine/daemon/proxy/).
Das gilt nur für die Engine, nicht für die Container.

**2. Die Container**, über eine `docker-compose.override.yml` neben
`docker-compose.yml`. Compose liest sie von selbst, und ein neues
`docker-compose.yml` überschreibt sie nicht:

```yaml
services:
  strix:
    environment:
      HTTP_PROXY: http://proxy.example.org:3128
      HTTPS_PROXY: http://proxy.example.org:3128
      NO_PROXY: localhost,127.0.0.1
      NODE_USE_ENV_PROXY: "1"
```

Danach `docker compose up -d`.

- **Strix** läuft auf Node 24 (`node:24-bookworm-slim` im `Dockerfile`). Dessen
  `fetch`, über das Strix alle eigenen Abrufe macht (Registry, Cloudflare,
  Hetzner, db-ip, Sperrlisten), beachtet `HTTP_PROXY` und `HTTPS_PROXY` **nur mit
  `NODE_USE_ENV_PROXY=1`** ([Node.js, `NODE_USE_ENV_PROXY`](https://nodejs.org/docs/latest-v24.x/api/cli.html#node_use_env_proxy1),
  seit 24.0.0, Stabilität „Active Development“). Der Docker-Socket ist ein
  Unix-Socket und geht nie über den Proxy.
- **Der ACME-Server** (auch Let's Encrypt) und ein acme-dns-Server gehen über `HTTPS_PROXY`, auch ohne
  `NODE_USE_ENV_PROXY`: Strix spricht sie über `node:https` an, weil nur dort je
  Anfrage eine eigene Zertifizierungsstelle gelten kann (`lib/outbound.ts`). Ein
  Server im eigenen Netz gehört in `NO_PROXY`.
- **Nicht über den Proxy gehen** eine Infoblox-Appliance und der eigene Nameserver:
  sie müssen direkt erreichbar sein.
- **HAProxy und Postgres** brauchen keinen Proxy.

Was am Container von Strix eingestellt ist, übernimmt ein Update aus der
Oberfläche (`recreateBody`, siehe „Updates“), die Variablen bleiben also.

**3. SMTP** geht an keinem Proxy vorbei und durch keinen hindurch, siehe oben.

**Prüfen:** „Updates“ zeigt bei jedem Bestandteil, ob die Abfrage gelang
(unbekannt heißt: kein Weg zur Registry). Ist eine Sperrliste eingeschaltet, sagt
„Schutzregeln“, Reiter „Sperrlisten“, nach „Jetzt holen“, ob die Quelle
antwortet. Von Hand (401 heißt hier: erreichbar):

```bash
docker exec strix node -e "fetch('https://ghcr.io/v2/').then(r => console.log(r.status))"
```

## Bauen

```bash
docker build -t strix .
```

**In `docs/` und in `.md`-Dateien steht nichts, was ins Abbild gehört oder ein Test
liest:** `.dockerignore` lässt sie weg, und ein Push, der nur sie ändert, baut nichts
(`paths-ignore`). Sonst startete jede Installation mit selbsttätigem Update nachts für
eine geänderte Anleitung neu.

Ohne Secret und ohne Build-Argument, das nötig wäre (`STRIX_VERSION` setzt die
Versionsangabe, sonst gilt `package.json`).

**Jeder Stand auf `main` hat seine eigene Nummer:** die aus `package.json`, hinten
hochgezählt um die Commits, seit sie dort steht. `1.0.0` ist der Commit, der sie
einträgt, der dritte danach ist `1.0.3`. So nennt „Updates“ zwei Nummern und nicht zweimal
dieselbe. Für eine größere Änderung die Nummer in `package.json` von Hand heben, als letzten
Commit vor dem Push.

 Die CI (`.github/workflows/image.yml`) baut für amd64 und arm64
und veröffentlicht nach GHCR. Jede Architektur baut auf einem Rechner ihrer Art
(`ubuntu-latest`, `ubuntu-24.04-arm`) und legt ihr Abbild unter seiner
Prüfsumme ab, der Job `merge` fasst beide unter den Namen zusammen, auch unter dem
früheren (siehe „Installationen von vor der Umbenennung“). Beide auf
einem amd64-Rechner zu bauen hieße arm64 im Emulator: das brauchte rund 18
Minuten. Ihre Tests gegen die Datenbank laufen nur, wenn
`TEST_DATABASE_URL` gesetzt ist.
