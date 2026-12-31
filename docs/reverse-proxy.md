# Der Reverse-Proxy

Jede Entscheidung des Bereichs, mit ihrem Grund. **Lies das, bevor du an
/reverse-proxy oder lib/haproxy/ etwas änderst.**

Strix verwaltet genau **ein** HAProxy: das im selben Compose-Stack. Eine Seite
(`/reverse-proxy`), drei Vorgänge: anlegen, ändern, löschen. Gegliedert nach den
Marker-Blöcken der Konfiguration, mit einer Suche über Domain, Dienst-ID und
Backend-Adresse (`matchesQuery` in `components/reverse-proxy/targetList.ts`).

### Der Aufbau

- **Eine Maschine, und zwar diese.** `localServer()` /
  `LOCAL_SERVER_ID = 'local'` (`lib/helpers.ts`) ist die eine, sie steht in
  keiner Tabelle. `sshExec` in `lib/ssh.ts` führt jedes Kommando lokal aus
  (`bash -c` im Strix-Container). „Auf der Maschine"
  heißt in diesem Dokument: in diesem Container, der `/etc/haproxy` und
  `/run/haproxy` als Volumes mit dem HAProxy-Container teilt und
  `/var/log/haproxy` und `/root/.acme.sh` selbst hält. Beide Container laufen im
  Netz des Hosts. Aufbau, Volumes und Updates stehen in
  [`betrieb.md`](betrieb.md). Läufe und Metriken tragen eine `serverId` (immer
  `local`), die Routen liefern eine Liste `proxies` mit einem Eintrag. In der
  Oberfläche gibt es keine Auswahl und keine Spalte „Maschine".
- **`haproxy` und der Reload sind Kommandos des Abbilds.** `haproxy -c -f …`
  läuft über `/usr/local/bin/haproxy` → `bin/strix-ctl.mjs` **im
  HAProxy-Container**, also mit genau der Version, die die Datei danach laden
  muss. Neu geladen wird mit `strix-reload` (`RELOAD_ARGV` in `provision.ts`):
  über den Master-Socket
  (`/run/haproxy/master.sock`), der erst antwortet, wenn der neue Prozess steht
  oder gescheitert ist; ohne Socket über `SIGHUP` an den Container. Ein
  gestopptes HAProxy wird stattdessen gestartet.
- **Die Ersteinrichtung macht Strix selbst** (`lib/bootstrap.ts`, bei jedem
  Start, nur was fehlt, nie überschreibend): Verzeichnisse, Fehlerseiten unter
  `/etc/haproxy/errors/`, ein selbst signiertes Platzhalter-Zertifikat
  (`000-strix-default.pem`, damit `crt /etc/haproxy/certs/` nie leer ist), die
  Grundkonfiguration (`lib/haproxy/base-config.ts`, nur wenn `haproxy.cfg`
  fehlt), der Ordner der Zertifikate und das Konto bei der
  Zertifizierungsstelle.
- **Vorbild der Grundkonfiguration und jedes geschriebenen Blocks** ist die
  Konfiguration, die der Betreiber von Strix produktiv fährt: TLS-Optionen,
  Timeouts, errorfiles, Umleitung auf HTTPS mit Ausnahme für ACME,
  `strict-sni`, HTTP/3 mit `alt-svc` und `limited-quic`, die globalen Header,
  dazu Healthcheck, Sperren, Wildcards und Pfad-Regeln je Ziel. Was Strix
  schreibt, soll dort genauso stehen. Bewusst anders sind zwei Zeilen im
  `global`-Block, beide wegen des Containers: kein `daemon` (HAProxy läuft im
  Vordergrund unter dem Master-Socket) und `log stdout format raw` statt
  `short` (Strix schreibt das Log selbst mit, `lib/haproxy-log.ts`). Dazu kommt
  eine Zeile mehr unter den globalen Headern:
  `http-request set-header X-Real-IP %[src]`. HAProxy setzt `X-Real-IP` nie von
  selbst und reicht eines vom Aufrufer unverändert durch. Ein Ziel, das die
  Kopfzeile liest (Konvention von nginx, Vorgabe bei Vaultwarden), glaubte ihm
  sonst die Adresse, und Anmeldebegrenzung wie IP-Sperre dort wären zu umgehen.
  Geprüft gegen HAProxy 2.4, 2.8, 3.0 und lts: mit der Zeile kommt genau eine
  Kopfzeile mit der echten Adresse an, auch wenn der Client zwei mitschickt. Eine
  bestehende `haproxy.cfg` fasst das nicht an: die Grundkonfiguration entsteht
  nur, wenn die Datei fehlt.
- **Zertifikate stellt Strix selbst aus** (`lib/acme/`), ohne ein fremdes Programm.
  Die tägliche Erneuerung stößt der Scheduler an (`lib/scheduler.ts`), siehe „Der
  ACME-Client".
- **Das Access-Log ist ein Mitschnitt.** HAProxy schreibt im Container auf
  stdout; `lib/haproxy-log.ts` folgt dem Log des Containers und schreibt es nach
  `/var/log/haproxy/haproxy.log`, einen der Orte, an denen die Auswertung sucht.
- **Postgres mit Dokumenten statt Spalten.** Hinter `lib/db` liegt je
  Collection eine Tabelle mit dem Dokument als `jsonb`
  (`lib/db/postgres-driver.ts`, siehe [`betrieb.md`](betrieb.md)). Collections des
  Bereichs: `haproxy_runs`, `haproxy_metrics`, `geoip_table`, `dns_zones`,
  `service_tokens`, `page_design`, `page_files`.
- **Service-Token ohne Bereiche.** Ein Token gilt für die Reverse-Proxy-API
  (`/api/internal/haproxy/**`), andere Teilbäume gibt es nicht. Er lässt sich an
  Adressen binden. Siehe [`reverse-proxy-api.md`](reverse-proxy-api.md).
- **Feste Kennungen**, die in `haproxy.cfg` oder auf der Platte stehen und
  zurückgelesen werden: die Gruppe `STRIX`, Cookie `STRIXSRV`, `strix_lock_<id>`,
  `/etc/haproxy/strix-lock/`, `/etc/haproxy/strix-ca/<name>.pem` (hinterlegte
  Zertifizierungsstellen, daneben `<name>.crl`), `/etc/haproxy/strix-mtls/domains.list`,
  die Abschnitte und Marken aus „Was an Port 80 und 443 dazukommt“,
  `.strix-original` / `.strix-previous`,
  `haproxy.cfg.strix-new`, dazu die der Schutzregeln
  ([`schutzregeln.md`](schutzregeln.md)). Sie zu ändern hieße, dass bestehende
  Einträge nicht mehr wiedererkannt werden: das braucht eine Umstellung in
  `lib/legacy/config.ts` ([`betrieb.md`](betrieb.md#installationen-von-vor-der-umbenennung)).

### Fünf Arten, zwei Formulare

„Ziel anlegen" führt zuerst auf eine Auswahl (`TargetKindDialog`) und erst
danach ins Formular:

| Auswahl | Was daraus wird | Wo es steht |
|---|---|---|
| **Reverse-Proxy** | Eine Domain auf ein Ziel im Backend | Dienst, `ServiceFormModal` |
| **Lastverteilung** | Eine Domain auf mehrere Ziele, mit `balance` und auf Wunsch Sitzungsbindung | Dienst, `ServiceFormModal` |
| **HTTP-Weiterleitung** | Eine Domain antwortet mit 301/302 | Dienst, `ServiceFormModal` |
| **TCP-Weiterleitung** | Ein Port dieses Servers, durchgereicht | `listen`-Abschnitt, `StreamFormModal` |
| **TLS durchreichen** | Eine Domain auf Port 443, deren Verbindung HAProxy nicht öffnet | Backend, `StreamFormModal` |

**Jede Auswahl führt auf ein eigenes Formular, das nur seine Felder zeigt.** Im
Reverse-Proxy-Formular gibt es kein Verteilverfahren, keine Gewichtung und keine
Sitzungsbindung; im Weiterleitungs-Formular keine Backend-Zeilen, keine Header,
keinen Healthcheck und keine Pfad-Regeln. EIN Formular mit einem Umschalter in
der Mitte hätte geheißen: wer eine Weiterleitung will, füllt erst Backend-Zeilen
aus und findet den Schalter danach.

**Die ersten drei sind trotzdem derselbe Eintrag** — es gibt nur einen
`CreateServiceInput`, eine Prüfung und einen Schreibweg. Unterschiedlich ist,
welche Felder ein Formular zeigt.

Daraus folgt die Regel, an der alles hängt: **was ein Formular nicht zeigt,
schickt es auch nicht.** `balance` und `sticky` behalten beim Bearbeiten ihren
gelesenen Wert im Zustand, und ein Reverse-Proxy-Formular, das ihn mitschickte,
schriebe eine Einstellung zurück, die niemand sehen konnte. Deshalb setzt das
Formular jedes Feld seiner Nicht-Sorte hart auf den neutralen Wert.

**Und deshalb muss `serviceKind` vollständig sein.** Sie entscheidet, welches
Formular beim Bearbeiten aufgeht; nennt sie einen Eintrag mit Sitzungsbindung
`proxy`, verlöre er sie beim ersten Speichern — dieselbe Sorte Verlust, gegen
die `extras` überhaupt gebaut ist. Es zählt deshalb **jede** Eigenschaft, die
nur die Lastverteilung kann, und jede für sich allein: ein benanntes Verfahren,
die Bindung, eine Gewichtung, ein zweites Ziel.

Die Art wird **nirgends gespeichert** — es gibt keine Zeile in `haproxy.cfg`, in
der sie stünde, und ein Feld dafür wäre eines, das `toCreateInput` erfinden
müsste. Wer die Verteilung aus einem Eintrag herausnimmt, findet ihn beim
nächsten Öffnen als Reverse-Proxy vor, ohne dass irgendwo etwas umgestellt
wurde.

**Der eine Weg zwischen den Formularen ist ein Knopf und kein Feld.** Im
Reverse-Proxy-Formular steht beim Bearbeiten „auf Lastverteilung umstellen";
`ServiceFormModal` lässt diese Übersteuerung zu, weil das größere Formular alles
zeigt, was das kleinere zeigt. Die Gegenrichtung gibt es nicht als Knopf und
braucht sie nicht: wer in der Lastverteilung auf ein Ziel zurückgeht und das
Verfahren leert, hat danach einen Reverse-Proxy. Ohne den Knopf wäre ein zweiter
Webserver hinter einer laufenden Domain nur über Löschen und Neuanlegen zu
haben — Domain offline, Zertifikat weg, neuer Antrag gegen das Kontingent.

**Die letzten beiden sind etwas anderes**, siehe „TCP-Weiterleitungen" und „TLS durchreichen“ weiter unten.
Sie teilen sich ein Formular: beide reichen Verbindungen durch und kennen weder Zertifikat noch
Kopfzeilen noch Pfade.

### Lastverteilung: `balance` und die Sitzungsbindung

Mehrere `server`-Zeilen sind bereits Lastverteilung — HAProxy verteilt sie
nach dem `balance` aus dem `defaults`-Block. Das Feld benennt das Verfahren:
ohne es landete eine `balance leastconn`-Zeile in `extras` und machte den
Eintrag unbearbeitbar.

- **`balance` ist ein eigenes Feld**: es gibt genau einen Wert, und er ist die
  Frage, um die es beim Verteilen geht. `null` heißt **keine Zeile** und nicht „roundrobin": was im `defaults`-Block
  steht, gilt weiter, und eine hingeschriebene Vorgabe wäre eine Behauptung über
  eine Datei, in die `config.ts` nicht sieht.
- **Der Wert kommt aus einer Allow-Liste** (`HAPROXY_BALANCE`), aus demselben
  Grund wie bei den DNS-Anbietern: er geht als Wort in eine Zeile der
  Konfiguration. Ein `balance` **mit Parameter** (`balance uri whole`) fällt
  durch und macht den Eintrag nur lesbar — der Parameter käme beim
  Neuschreiben nicht mit.
- **Die Sitzungsbindung zählt nur vollständig.** Sie besteht aus zwei Hälften,
  die zueinander gehören: `cookie STRIXSRV insert indirect nocache httponly secure`
  im Backend und `cookie <servername>` auf **jeder** server-Zeile. Die Zeile
  allein setzt einen Cookie, den niemand einlöst; die Marken allein werden nie
  gesetzt. Was halb dasteht, wird gelesen und nicht neu geschrieben.
- **Ein fremder Cookie-Name bleibt** (`stickyCookie`). Stimmt die Zeile sonst Wort
  für Wort, liest Strix sie mit jedem Namen und schreibt sie mit demselben zurück.
  Umbenennen löste jede laufende Bindung: bei einer Anwendung, die Anmeldungen im
  Arbeitsspeicher hält, wären alle abgemeldet, und niemand hätte etwas davon. Das
  Feld steht in jeder Antwort und kommt nie aus einem Request-Rumpf: der Name gehört
  der Datei (`replaceService`).
- **Die Marke ist der Servername und nichts Eigenes.** HAProxy schickt den Wert
  aus dem Cookie an den Server, der so heißt. Ein abweichender Wert wäre die
  teure Sorte Fehler: neu geschrieben stünde dort der eigene Name, und alle
  gebundenen Sitzungen wanderten still auf ein anderes Ziel. Deshalb ist ein
  fremder Wert ein `extras`-Eintrag.
- **Die Gewichtung gibt es nur hier** (`weight`, 0 bis 256). Nicht beim
  Reverse-Proxy (ein Ziel bekommt ohnehin alles), nicht bei einer Pfad-Regel
  (die verteilt nichts, sie trennt) und nicht bei einer Weiterleitung. Sie hat
  deshalb ein eigenes Ziel-Modell: `RouteServerInput` kennt kein `weight`,
  und steht auf der server-Zeile einer Regel trotzdem eines, wird es **gelesen**
  und der Eintrag ist nur noch lesbar. Wegzuschreiben wäre dieselbe Sorte
  Verlust wie bei `extras`.
  `null` heißt wieder **keine Angabe** und nicht 1, aus demselben Grund wie bei
  `balance`. Die **0** ist kein Sonderfall, den man abfangen müsste, sondern ein
  eigener Zustand: das Ziel bekommt keine neuen Verbindungen mehr, behält aber
  seine gebundenen Sitzungen — der Weg, einen Server aus dem Betrieb zu nehmen,
  ohne jemanden mitten im Klicken hinauszuwerfen.
- **Verfahren und Bindung gelten nur für das eigene Backend**, nicht für die der
  Pfad-Regeln. Eine Regel hat ein Ziel, und wo sie mehrere hat, ist die Frage
  nach dem Verfahren eine andere.
- Eine Weiterleitung schließt beides aus, ablehnend statt still: sie hat keine
  Ziele, auf die sich etwas verteilen ließe.

### Servernamen und gespeicherte Ziele

**Die Dialoge fragen keinen Servernamen mehr.** Eine Zeile ist eine Adresse
(`host:port`), der Name entsteht beim Schreiben (`serverNames` in `config.ts`,
für Dienste, Pfad-Regeln und TCP-Weiterleitungen gleich). Gelesene Namen bleiben
im Zustand des Formulars und gehen unverändert zurück: an ihnen hängt die
Sitzungsbindung (die Cookie-Marke ist der Servername, siehe oben), und ein
Umbenennen schickte gebundene Sitzungen still auf ein anderes Ziel. Eine leere
Zeile bekommt den ersten freien Namen `serverN` ab ihrer Position und nicht stur
den Namen ihrer Position. Sonst hieße nach dem Entfernen von `server1` und dem
Anhängen einer neuen Zeile die neue ebenfalls `server2`, und zwei gleich
benannte Server lehnt HAProxy ab (`tests/haproxy/server-names.test.ts`).

### Ein Ziel pausieren: `PAUSE_LINE`

Im Menü der Karte. Jedes Backend des Eintrags bekommt eine Zeile, die mit 503 und der Wartungsseite
(`strix-lock/paused.html`, geschrieben wie die Passwortabfrage) antwortet. Alles andere bleibt
stehen: Zertifikat, Sperre, Pfad-Regeln, Header.

- **Im Backend und nicht an der Weiche:** Sperren stehen im Frontend und greifen davor. Wer nicht
  hineindarf, erfährt auch nicht, dass gewartet wird.
- **503 mit `Retry-After`:** Suchmaschinen kommen wieder, statt die Seite aus dem Index zu nehmen.
- **Pausiert ist Absicht:** weder Mail noch Übersicht melden, dass das Ziel dahinter steht.
- **Nicht für die Oberfläche von Strix** (`refuseSurfaceUpdate`) und nicht für eine Weiterleitung.

### Der Healthcheck: `lib/haproxy/healthcheck.ts`

Drei Angaben am Ziel, jede mit einer Vorgabe: der Pfad (`/`), der Host (die Hauptdomain) und die
Statuscodes, die als gesund gelten (`200-499`). Ohne eigene Angabe steht in der Datei Zeichen für
Zeichen, was immer dort stand.

- **`200-499` und nicht `200-399`:** viele Anwendungen antworten auf `/` ohne Anmeldung mit 401, 403
  oder 404. Wer enger prüfen will, stellt es ein. Bis 0.6 schrieb Strix `200-399`. So eine Zeile liest
  sich heute als eigene Angabe und bleibt stehen, bis jemand sie ändert.
- **Der Pfad ist der des Ziels.** HAProxy fragt es direkt, eine Umschreibung (siehe unten) gilt dabei nicht.
- **Ein anderer Host als die Hauptdomain ist eine eigene Angabe** und bleibt, auch wenn sich die
  Hauptdomain ändert. Ohne eigene Angabe zieht er mit.
- **Unter einer Wildcard** geht der Check nur mit eigenem Host (`healthcheckPossible`).
- **Mit HTTPS zum Ziel** nennt `check-sni` denselben Namen wie der Host-Header, denn manche Server
  lehnen zwei verschiedene ab. Ein fester Name im Zertifikat (`backendVerifyHost`) geht vor.
- **Am Ziel der Oberfläche bleibt alles bei der Vorgabe** (`refuseSurfaceOptions`): ein Code, den Strix
  nicht schickt, nähme die Oberfläche aus dem Betrieb, in der man ihn zurücknehmen müsste.

Eine Pfad-Regel prüft weiter nur, ob der Port antwortet (`check` ohne `option httpchk`).

### Reserve: `server … backup`

Eine Reserve bekommt erst dann etwas, wenn keins der gewöhnlichen Ziele den Healthcheck besteht. Bei
mehreren nimmt HAProxy die erste, die antwortet (`option allbackups` schreibt Strix nicht). Für Ziele und
TCP-Weiterleitungen dieselbe Prüfung (`validateReserve`):

- **Sie braucht den Healthcheck**, bei TCP die Verbindungsprüfung. Ohne ihn hält HAProxy jedes Ziel für
  gesund, und die Reserve springt nie ein. Das lehnt Strix ab, und das Formular bietet daneben an, ihn
  einzuschalten. Steht so etwas von Hand in der Datei, bleibt es stehen und der Eintrag ist nur lesbar.
- **Mindestens ein gewöhnliches Ziel** steht daneben, und die Reserve hat kein Gewicht.
- **Sie trägt keine Marke der Sitzungsbindung.** Mit Marke bliebe jeder, der einmal auf ihr gelandet ist,
  dort, auch wenn die gewöhnlichen Ziele längst wieder antworten. Ohne Marke nimmt HAProxy den Cookie
  zurück, und der Besucher geht von selbst zurück.
- **Eine Reserve macht aus einem Reverse-Proxy keine Lastverteilung** (`serviceKind`): sie verteilt nichts.
- **An einer Pfad-Regel gibt es keine**, wie auch kein Gewicht: die Regel trennt nur.

**Dass sie eingesprungen ist, sagt `onReserve`** aus `show stat`: kein gewöhnliches Ziel ist `UP`, eine
Reserve schon. `health` bleibt dabei `partial`, daneben steht `onReserve` in API und MCP. Karte und Liste
zeigen „Läuft auf Reserve“, die Statistik nennt es über den Zahlen, die Übersicht am Ziel. Dazu die Metrik
`strix_target_on_reserve` und die Meldung `backend_on_reserve` nach zwei Prüfungen in Folge.

### Pfade umschreiben: `lib/haproxy/path-rewrite.ts`

Der Anfang des Pfads fällt auf dem Weg zum Ziel weg oder wird ersetzt, am Ziel und an jeder Pfad-Regel für
sich (`rewrite: { from, to }`). `to: "/"` heißt wegnehmen, `from: "/"` heißt davorsetzen.

```
    http-request replace-path ^/app(/+|$)(.*)$ /\2          # /app/x → /x
    http-request replace-path ^/app(/.*)?$ /shop\1          # /app/x → /shop/x
```

- **Die Zeile steht im Backend und dort zuletzt.** HAProxy wertet alle Regeln des Frontends vorher aus:
  Sperren, offene und gesperrte Pfade, Weichen, Schutzregeln und das Log sehen den Pfad, den der Besucher
  aufgerufen hat. Wer `/admin` sperrt und `/app` wegnimmt, muss also `/app/admin` sperren. Das Formular
  sagt es, sobald beides eingestellt ist.
- **Nicht in jedem Backend des Eintrags**, anders als die Zusätze: eine Pfad-Regel hat ihre eigene Angabe.
- **Nur ganze Teile:** `/app` meint `/app` und `/app/…`, nicht `/apple`, auch wenn die Weiche der Regel
  (`path_beg`) `/apple` mitnimmt.
- **`/app` ohne Schrägstrich am Ende wird `/`.** Relative Links einer Seite, die so aufgerufen wird,
  zeigen im Browser trotzdem neben den Pfad. Strix leitet nicht auf `/app/` um.
- **Mehrere Schrägstriche gehen beim Wegnehmen mit.** Aus `/app//boese.example` würde sonst
  `//boese.example`, und das lesen Anwendungen als Adresse eines anderen Servers.
- **Die Antwort bleibt, wie sie ist.** `Location`, der Pfad eines Cookies und Links im HTML nennen den
  Pfad, den das Ziel kennt. Strix ändert daran nichts: ein Muster, das Antworten umschreibt, träfe auch,
  was es nicht soll. Die Anwendung braucht dafür ihre eigene Einstellung (oft „Base URL“).
- **Nicht am Ziel der Oberfläche** (`refuseSurfaceOptions`).

### Komprimierung: `lib/haproxy/compression.ts`

Ein Schalter je Ziel, Vorgabe aus. Zwei Zeilen in jedem Backend des Eintrags, sie zählen nur zusammen.
HAProxy lässt von selbst in Ruhe, was schon gepackt ist, was `no-transform` trägt und wer es nicht kann. Die
Arten stehen einzeln da, weil HAProxy nur ihren Anfang vergleicht: `text/` träfe `text/event-stream`, und
Server-Sent Events kämen in Blöcken statt sofort. `compression offload` steht nicht da: es nähme dem Ziel
die Möglichkeit, selbst zu packen.

**Wann sie schadet:** das Ziel packt selbst (dann tut sie nichts), der Server hat kaum Rechenzeit frei, oder
eine Seite zeigt Geheimnisse neben Eingaben des Besuchers. Aus der gepackten Größe ließen sie sich dann
erraten (BREACH).

### Länder an einem Ziel: `lib/haproxy/countries.ts`

`blockedCountries` sperrt, `allowedCountries` lässt nur diese zu, nie beides. Dieselben Felder und
dieselben Zeilen gibt es für alle Ziele („Der Zugriffsschutz“), am Ziel und an einer
TCP-Weiterleitung.

| Wer | „Diese sperren“ | „Nur diese zulassen“ |
|---|---|---|
| Adresse aus einem genannten Land | abgewiesen | kommt durch |
| Adresse aus einem anderen Land | kommt durch | abgewiesen |
| öffentliche Adresse ohne bekanntes Land | kommt durch | **abgewiesen** |
| private Adresse (`PRIVATE_NETWORKS`: LAN, VPN, `100.64.0.0/10`) | kommt durch | **kommt durch** |
| Prüfung für Zertifikate, Abgleich zwischen Knoten | kommt durch | kommt durch |

- **Am Ziel stehen die Zeilen im Backend, nicht im Frontend.** Dort hinge die Regel an der Host-ACL, und
  die einer Wildcard trifft auch genaue Domains, die zu einem anderen Ziel gehören, die der Oberfläche
  eingeschlossen. Im Backend gilt sie genau für das, was dieses Ziel bekommt, und kostet Anfragen an andere
  Ziele nichts. Der Preis: an einem gesperrten Ziel sieht ein Besucher aus einem abgewiesenen Land zuerst
  die Anmeldung und erst danach 403.
- **Sie steht dort zuerst**, auch vor der Wartungsseite: wer nicht hineindarf, erfährt nicht, dass
  gewartet wird.
- **Keine Ausnahme von einer Sperre hebt sie auf.** Offene Pfade, `bypassIps` und angemeldete Adressen
  setzen Variablen, die diese Regel nicht liest. Beides gilt zugleich, auch bei TCP neben den erlaubten
  Absendern.
- **`ALWAYS_OPEN` ist ein ganzer Ausdruck und kein Anfang.** Let's Encrypt prüft aus wechselnden Ländern,
  deshalb kommt `/.well-known/acme-challenge/<Token>` immer durch, dazu `/api/sync/node` für den
  Abgleich. Mit `path_beg` wäre über `/.well-known/acme-challenge/../../` jede Seite offen. Eine
  TCP-Weiterleitung kennt keine Pfade, dort gibt es keine Ausnahme.
- **Dieser Server selbst zählt mit seiner öffentlichen Adresse.** Ruft ein Dienst hier einen anderen über
  dessen Domain auf und steht der Server in einem Land, das nicht zugelassen ist, bekommt er 403.
- **Niemand sperrt sich selbst aus** (`countryLockout`): am Ziel der Oberfläche mit der Adresse dessen, der
  ändert, auch über API und MCP und beim Zurückholen einer Fassung. An anderen Zielen sagt es das Formular.

Geprüft mit `pnpm haproxy:verify-options`: Umschreiben, Reserve samt Rückkehr und Sitzungsbindung,
Statuscodes, Komprimierung samt Live-Strom und WebSocket, Länder über IPv4, IPv6 und TCP.

### Hilfe beim Eintragen: `lib/haproxy/target-help.ts`

Das Feld „Leitet an" schlägt die Container dieses Servers vor, die einen Port veröffentlichen, und
sagt, ob unter der Adresse etwas antwortet. Container ohne veröffentlichten Port fehlen: ihre
Adresse im Docker-Netz ändert sich mit jedem Neuanlegen. Antwortet HTTPS, stellt sich ein neuer
Eintrag darauf ein. Beides ist Auskunft, speichern geht immer.

### Lange Verbindungen und `timeout tunnel`

WebSockets reicht HAProxy im HTTP-Modus ohne Zusatz durch. Was abbricht, ist die
offene Verbindung ohne Daten: ohne `timeout tunnel` gilt `timeout client` bzw.
`timeout server` aus `defaults`, in der Grundkonfiguration 50 Sekunden. Der
Schalter „Lange Verbindungen“ schreibt `TUNNEL_LINE` in die Backends eines
Ziels. In die globalen Einstellungen gehört es nicht: die stehen im Frontend,
und dort erlaubt HAProxy `timeout tunnel` nicht.

Steht `timeout tunnel` schon im `defaults`-Block, der für die Backends von Strix
gilt (der letzte vor dem ersten Backend-Block, `parseDefaultsTunnel`), meldet
`/api/haproxy/services` den Wert als `defaultsTunnel`. Der Schalter steht dann
an und gesperrt mit „Gilt schon für alle Ziele“, solange das Ziel keine eigene
Zeile hat; eingeschaltet schriebe er dieselbe Wirkung ein zweites Mal hin. Hat
ein Ziel trotzdem eine, bleibt er bedienbar, damit sie sich entfernen lässt.

### Ziele, die HTTPS sprechen

Manche Ziele sprechen selbst nur HTTPS: Proxmox auf 8006, TrueNAS, eine
Anwendung mit eigenem Zertifikat. Ohne Zusatz spricht HAProxy dort Klartext
und bekommt einen Fehler oder einen Verbindungsabbruch zurück. Das Feld dafür
heißt `backendTls` und hat drei feste Werte und einen mit Namen; geschrieben
wird es auf **jede** server-Zeile des Backends (`serverParams`,
`backendTlsParams`):

| `backendTls` | Formular | An der server-Zeile |
|---|---|---|
| `off` (Vorgabe) | HTTP | nichts |
| `insecure` | HTTPS | `ssl verify none sni req.hdr(host)` |
| `verify` | HTTPS, Zertifikat prüfen, geprüft gegen „Die CAs des Systems" | `ssl verify required ca-file @system-ca sni req.hdr(host)` |
| `ca:<name>` | HTTPS, Zertifikat prüfen, geprüft gegen eine hinterlegte Zertifizierungsstelle | `ssl verify required ca-file /etc/haproxy/strix-ca/<name>.pem sni req.hdr(host)` |

Mit Healthcheck (beim Dienst) bzw. Verbindungsprüfung (bei einer Regel) kommt
`check-sni <Hauptdomain>` dazu, siehe unten. Die Belege stehen im Handbuch der
mitgelieferten Fassung (heute 3.4,
<https://www.haproxy.org/download/3.4/doc/configuration.txt>, Abschnitt 5.2).

- **Ein Feld und nicht zwei Schalter.** „Prüfen ohne HTTPS"
  gibt es nicht, und ein Modell, das den Zustand zulässt, braucht eine Regel
  mehr, die ihn ablehnt. Die festen Werte kommen aus einer Allow-Liste
  (`BACKEND_TLS`), aus demselben Grund wie bei `balance`: die Art entscheidet
  über Wörter in der Datei. Die hinterlegte Zertifizierungsstelle steht aus
  demselben Grund **im Wert** (`ca:<name>`) und nicht in einem zweiten Feld:
  „eigene CA ohne Namen" und „Name ohne eigene CA" gibt es so nicht, und was
  heute `backendTls` durchreicht (Formular, API, MCP, Import), reicht den Namen
  mit durch. `isBackendTls` prüft beides, `backendTlsKind` gibt die Art ohne
  den Namen (für Beschriftungen).
- **Je Backend und nicht je Zeile.** Die Ziele einer Lastverteilung sind
  gleichartige Server; eine Wahl je Zeile wäre eine Spalte, die fast immer
  dieselbe Antwort hat. Gelesen wird trotzdem je Zeile
  (`HaproxyBackendServer.tls`). Stehen verschiedene Arten nebeneinander, gilt
  die der ersten Zeile, die anderen landen in `extras`, und der Eintrag ist nur
  lesbar (`readBackendTls`).
- **Eine Pfad-Regel hat ihre eigene Einstellung** (`RouteInput.backendTls`)
  und erbt nicht die des Dienstes. Eine Regel zeigt auf einen anderen Port,
  oft auf ein anderes Programm, und ob dort HTTPS gesprochen wird, ist eine
  Eigenschaft dieses Ports. Eine neue Regel beginnt mit HTTP.
- **`verify none` steht ausdrücklich da.** Ohne `verify` gilt die Vorgabe aus
  `global`, und die ist `required` („Unless "ssl_server_verify" appears in the
  global section, "verify" is set to "required" by default."). Ohne CA-Datei
  gibt es dann nichts, wogegen geprüft würde; `pnpm haproxy:verify-tls`
  prüft, dass `haproxy -c` ein nacktes `ssl` ablehnt.
- **`verify` prüft gegen die CAs des Systems, `ca-file @system-ca`.** „In
  order to use the trusted CAs of your system, the "@system-ca" parameter could
  be used in place of the cafile." Im Handbuch von 2.4 fehlt es, ab 2.6 steht
  es da (`supportsSystemCa`). Das offizielle Abbild installiert dafür
  `ca-certificates` (Dockerfile von 3.4, mit dem Kommentar „@system-ca").
  Auf einem älteren HAProxy lehnt die Vorabprüfung `verify` mit Grund ab
  (`assertTlsSupported` in `provision.ts`), und das Formular sperrt die Wahl.
- **`ca:<name>` prüft gegen eine hinterlegte Zertifizierungsstelle**, für Ziele
  mit Zertifikat aus einer internen CA (siehe „Hinterlegte
  Zertifizierungsstellen" weiter unten). Der Pfad in `ca-file` ist absolut,
  ein `ca-base` in `global` stört ihn nicht. Zurückgelesen wird nur ein Pfad
  in `/etc/haproxy/strix-ca/` mit einem Namen, den Strix vergibt
  (`caNameFromFile`); eine Zeile mit einer anderen `ca-file` wird gelesen und
  ist nur lesbar. Sonst gilt für `ca:<name>` alles, was für `verify` gilt:
  derselbe SNI, derselbe `check-sni`, derselbe feste Name
  (`backendVerifyHost`), dieselbe Reihenfolge der Wörter. Die
  Grenze 2.6 gilt hier nicht, eine `ca-file` aus einer Datei kennt jedes
  HAProxy.
- **Geprüft wird gegen die Domain der Anfrage, oder gegen einen festen Namen:
  `backendVerifyHost`.** Ohne das Feld braucht das Ziel ein Zertifikat, das die
  öffentliche Domain nennt. Bei einer internen PKI nennt es meist nur den
  eigenen Namen (`app01.intern.example`) und fiele damit durch (503). Dafür
  gibt es neben `backendTls` ein zweites, freiwilliges Feld, je Backend und
  je Pfad-Regel, im Formular „Name im Zertifikat" unter „Geprüft gegen". Mit
  ihm steht an der Stelle von `sni req.hdr(host)` ein fester SNI:

  `ssl verify required ca-file <…> sni str(app01.intern.example) check-sni app01.intern.example`

  - **`sni str(<name>)` genügt, `verifyhost` schreibt Strix nicht.** HAProxy
    prüft das Zertifikat gegen den SNI, den es schickt („the resulting name
    will also be matched against the server certificate's names").
    `verifyhost` gilt laut Handbuch nur, „when no SNI was used". Nachgemessen
    mit 2.6, 3.0 und 3.4: `sni str(<name>)` allein prüft gegen den Namen;
    `verifyhost` allein tut es bis 3.2 (die Verbindung geht ohne SNI hinaus),
    ab 3.3 aber nicht mehr, weil `sni-auto` dann die Domain der Anfrage als SNI
    schickt und gegen sie geprüft wird. Ein Wort, das nichts hinzufügt und sich
    allein je Fassung anders verhält, steht nicht in der Zeile.
  - **Der Healthcheck bekommt `check-sni <name>`** statt der Hauptdomain
    (`backendCheckSni`), auch unter einer Wildcard, wo es sonst keinen gäbe.
    Der Check prüft das Zertifikat gegen seinen SNI: mit einem falschen meldet
    HAProxy „Server presented an SSL certificate different from the expected
    one" und nimmt das Ziel aus dem Betrieb, ohne `check-sni` scheitert bei
    einem Ziel mit `strict-sni` schon der Handshake.
  - **Der Host-Header zum Ziel bleibt die Domain der Anfrage.** HAProxy fasst
    ihn nicht an, nur der SNI ist fest. `pnpm haproxy:verify-tls` prüft beides
    am selben Ziel (`sni=app01.intern.test host=mitname.test`). Ein Ziel, das
    SNI und Host-Header gegeneinander prüft, kann eine solche Anfrage
    ablehnen (Apache mit mehreren virtuellen Hosts etwa mit „Misdirected
    Request") und braucht dann einen virtuellen Host, der beide Namen trägt.
    Das ist die Stelle, an der das Handbuch sagt „SNI in HTTPS must always
    match the Host field". Nicht nachgemessen: geprüft ist hier nur gegen
    HAProxy als Ziel.
  - **Nur wo geprüft wird** (`verify`, `ca:<name>`, `backendVerifyHostFor`).
    Bei `off` und `insecure` hätte der Name keine Wirkung: `readServiceInput`
    lässt ihn dort weg, geschrieben und beanstandet wird er nicht.
  - **Ein Hostname und nichts sonst** (`isValidVerifyHost`): kleingeschrieben,
    kein Stern, kein Port, keine IP-Adresse (eine Adresse ist kein SNI, und
    HAProxy vergleicht nur mit den DNS-Namen des Zertifikats). Er steht in
    `str(…)` in der Zeile, eine Klammer oder ein Komma darin wäre ein anderer
    Ausdruck.
  - **Ein Name je Backend.** Die Ziele einer Lastverteilung brauchen damit ein
    Zertifikat, das denselben Namen nennt (ein gemeinsamer Dienstname als
    SAN). Stehen in einem Backend verschiedene, gilt der der ersten Zeile, die
    anderen landen in `extras`, und der Eintrag ist nur lesbar.
  - **Freiwillig im Typ** (`backendVerifyHost?: string | null` an
    `CreateServiceInput` und `RouteInput`): eine Eingabe von vor dem Feld
    schreibt dieselbe Datei wie vorher, und `toCreateInput` nennt es nur, wenn
    einer gesetzt ist. Gelesen (`HaproxyService`, `HaproxyRoute`) und in der
    Antwort der API steht es immer, als `null` ohne Namen.
  - **Der Dialog schlägt den Namen vor**, wenn die Ziele unter genau einem
    Hostnamen eingetragen sind (`targetHostname` in `BackendTlsPick`): dann ist
    er der naheliegende. Bei einer IP-Adresse gibt es nichts vorzuschlagen.
- **SNI ist die Domain der Anfrage, `sni req.hdr(host)`.** Das Handbuch sagt
  zu `sni`: „SNI in HTTPS must always match the Host field" und verweist für
  HTTPS auf `req.hdr(host)`. Die Hauptdomain als fester SNI wäre bei einem
  Eintrag mit mehreren Domains falsch: ein Ziel mit einem Zertifikat je Domain
  (Caddy, Traefik, nginx mit mehreren `server`-Blöcken) gäbe für jede Domain
  das der Hauptdomain heraus, und mit `verify` scheiterte die Prüfung für alle
  anderen. Mit `verify` wird das Zertifikat gegen diesen Namen geprüft („the
  resulting name will also be matched against the server certificate's
  names"). Das Ziel braucht also ein Zertifikat für die öffentliche Domain;
  eins nur für `pve.lan` passt zu „HTTPS" ohne Prüfung. Leerlaufende
  Verbindungen teilt HAProxy nur zwischen Anfragen mit demselben SNI („the SNI
  is assigned to the connection name for "http-reuse""), das kostet bei vielen
  Domains auf einem Ziel ein paar Verbindungen mehr. Ab 3.3 setzt HAProxy
  dasselbe von selbst (`sni-auto`, `req.hdr(host),field(1,:)`); geschrieben
  wird es trotzdem, weil 2.6 bis 3.2 das nicht tun. Das `field(1,:)` (Port
  abschneiden) fehlt mit Absicht: die Host-ACL trifft nur Domains ohne Port,
  eine Anfrage mit `Host: x:8443` kommt hier nie an.
- **Der Healthcheck läuft von selbst über TLS**, aber ohne SNI. „When this
  option is used, health checks are automatically sent in SSL too unless there
  is a "port" or an "addr" directive", also kein `check-ssl`. Aber: „When
  "sni" or "alpn" are set on the server line, their value is not used for
  health checks", und ein Check ist keine Anfrage, `req.hdr(host)` gibt es
  dort nicht. Ein Ziel, das ohne SNI kein Zertifikat herausgibt (Caddy lehnt
  den Handshake ab), fiele durch, und HAProxy nähme ein funktionierendes Ziel
  aus dem Betrieb. Deshalb `check-sni <Hauptdomain>` (`backendCheckSni`): der
  HTTP-Healthcheck schickt sie ohnehin als Host-Header. `check-sni-auto` gibt
  es erst ab 3.3 und nur für den HTTP-Check, nicht für die TCP-Prüfung einer
  Regel. Ist die Hauptdomain eine Wildcard, gibt es keinen Namen und keinen
  `check-sni`. Für ihn gilt die Regel des Host-Headers im Healthcheck: ein
  `check-sni` mit einer anderen Domain würde beim Speichern still
  umgeschrieben, also ist er ein `extras`-Eintrag; ändert sich die
  Hauptdomain, zieht er mit.
- **Kein `alpn h2`.** Ohne ALPN spricht HAProxy HTTP/1.1 mit dem Ziel; „ALPN
  is required to connect to HTTP/2 servers", und nötig ist es für die Fälle
  hier nicht. Eine Zeile mit `alpn` ist nur lesbar.
- **Gelesen wird nur die ganze Folge**, Wort für Wort in der Reihenfolge, in
  der `serverParams` sie schreibt: `check`, `weight`, `cookie`, die
  HTTPS-Wörter, `check-sni`. Für HAProxy ist die Reihenfolge beliebig, hier
  nicht, aus demselben Grund wie bei den übrigen Parametern. Was davon
  abweicht (`ssl` allein, `verify none` ohne SNI, `verifyhost`, ein fester
  SNI ohne Prüfung oder mit einem Namen, den `isValidVerifyHost` nicht nimmt,
  ein `check-sni`, der nicht zum festen Namen passt, eine andere Reihenfolge),
  bleibt in `extras`
  (`tests/haproxy/backend-tls.test.ts` hält die Varianten fest).
- **Nicht bei TCP-Weiterleitungen.** Dort reicht HAProxy durch, was kommt; ob
  dahinter TLS gesprochen wird, macht der Client mit dem Ziel aus. Ein `ssl`
  auf einer server-Zeile eines `listen`-Abschnitts ist ein `extras`-Eintrag.
- **Nicht bei einer Weiterleitung**: sie hat keine Ziele. Die Prüfung lehnt
  es ab, `readServiceInput` setzt es dort auf `off` wie `balance`.
- **Die Art eines Eintrags (`serviceKind`) hängt nicht daran.** HTTPS gibt es
  im Reverse-Proxy- und im Lastverteilungs-Formular gleich.
- **Die Karte** trägt an jeder Zeile mit HTTPS ein Schild „HTTPS" mit
  `LockKeyhole`, an einer Regel das Symbol im Chip. Bewusst nicht das Schloss
  der Sperre: das sagt etwas darüber, wer hereinkommt, dieses darüber, wie
  HAProxy weiterspricht.
- **Der Import** (`lib/haproxy/import.ts`, `readServerTls`) übernimmt `ssl`
  auf einer server-Zeile, wenn sich das Ziel danach verhält wie vorher:
  - `verify none` mit beliebigem oder ohne `sni` wird `insecure`. Geprüft wird
    nichts, der SNI wählt nur das Zertifikat; weicht er von `req.hdr(host)`
    ab, steht ein Hinweis am Eintrag.
  - `verify required ca-file @system-ca` mit SNI aus dem Host
    (`req.hdr(host)`, auch mit `,field(1,:)` oder `,lower`) wird `verify`.
    Ohne `sni` oder mit festem prüfte HAProxy den Namen anders als Strix
    danach, und ein Ziel, das heute durchkommt, fiele durch: ein Grund, kein
    Hinweis.
  - `verify required ca-file /etc/haproxy/strix-ca/<name>.pem` mit SNI aus dem
    Host wird `ca:<name>`. Ob die Datei auf dieser Maschine liegt, prüft die
    Vorabprüfung beim Anlegen (`assertCasPresent`). Eine `ca-file` an einem
    anderen Ort ist ein Grund: die Datei gehört Strix nicht, und der Hinweis
    sagt, wo sie hinterlegt wird.
  - `verify required` mit einem festen SNI (`sni str(<name>)`), mit oder ohne
    `verifyhost <derselbe Name>`, wird `backendVerifyHost`. Nur `verifyhost`
    ohne `sni` ebenso, mit dem Hinweis, dass Strix den Namen jetzt als SNI
    schickt (siehe oben, ab 3.3 prüfte die Zeile sonst gegen die Domain der
    Anfrage). Ein Grund bleiben: zwei verschiedene Namen (`sni str(a)
    verifyhost b`), `verifyhost` neben einem SNI aus dem Host (Anfragen und
    Healthcheck würden gegen zwei Namen geprüft), ein anderer SNI-Ausdruck,
    verschiedene Namen in einem Backend, `verifyhost` bei `verify none`.
  - `ssl` ohne `verify` gilt nach `ssl-server-verify none` in `global` als
    `insecure`, sonst lädt HAProxy die Zeile nicht.
  - `check-ssl` und `check-sni` entfallen: das eine ist bei `ssl` die
    Vorgabe, das andere schreibt Strix selbst (`backendCheckSni`).
  - `alpn`, Client-Zertifikate (`crt`) und alles Weitere
    bleiben ein Grund. HTTP und HTTPS gemischt in einem Backend auch, und
    `ssl` an einer TCP-Weiterleitung.

### Gruppen

**Welche Gruppen es gibt, sagt die Datei und nicht der Code.** Eine Gruppe ist
ein Marker-Paar im Frontend (`# BEGIN AUTO <NAME> SERVICES` …
`# END AUTO <NAME> SERVICES`) und eines dahinter (`… BACKENDS`); `parseScopes`
liest sie aus `haproxy.cfg`. Der Name im Marker ist die Kennung, Beschriftung
und Adressteil werden daraus abgeleitet (`scopeLabel`/`scopeSlug`) und nirgends
gespeichert — zwei Quellen für denselben Namen wären genau dann verschieden,
wenn jemand in der Datei einen Block umbenennt. `INTERNE-TOOLS` heißt „Interne
Tools" und steht unter `/reverse-proxy?gruppe=interne-tools`. Eine Tabelle mit eigenen
Schreibweisen gibt es nicht: eine Gruppe heißt so, wie sie im Marker steht.
Aus `STRIX`, der Gruppe der Einrichtung, wird so „Strix". Der Adressteil ist klein.

**Eine frische Installation hat keine Gruppe.** Die Grundkonfiguration
(`base-config.ts`) bringt keine mit. Ohne Gruppe lässt sich kein Ziel anlegen, aber
danach fragt die Oberfläche nicht: „Ziel anlegen“ legt die erste mit an
(`withGroup` in `useTargetActions.tsx`, `STANDARD`). Gehört `STANDARD` der Oberfläche, weil deren Ziel von Hand
dort entstand, ist es die nächste freie (`STANDARD_2`). Von Gruppen spricht die Oberfläche
erst, wenn jemand selbst eine angelegt hat (`visibleGroups`), auswählen lassen sie sich ab zwei. `STANDARD` allein zählt
nicht, und die Gruppe der Oberfläche steht dort nie, solange nur deren Ziel darin liegt. Eine einzelne eigene Gruppe zählt: sie nur ab zwei zu zeigen,
sah nach einem Update aus, als wäre sie weg.

**Ein neues Ziel ist zwei Felder:** Domain und „Leitet an“ (`simple` in
`ServiceFormModal.tsx`). `https://…` im zweiten Feld stellt HTTPS zum Ziel mit ein.
DNS und Zertifikat melden sich nur, wenn etwas zu entscheiden ist. Die vier Schritte
stehen hinter „Weitere Einstellungen“, Lastverteilung, Weiterleitung und TCP-Port
hinter dem Verweis darunter.

- **Angelegt wird mit einem Lauf** (`POST /api/haproxy/scopes`). Vorabgeprüft
  wird, **bevor** der Lauf startet — sonst hinterließe ein Tippfehler eine Zeile
  in der Historie statt einer Meldung im Formular. Die Antwort trägt eine Liste
  `runs` mit genau einem Eintrag.
- **Der neue Block schließt an den LETZTEN Marker seiner Art an.** Der
  SERVICES-Teil muss im Frontend bleiben, der BACKENDS-Teil außerhalb.
- **Die erste Gruppe liest ihre Stelle am Marker der globalen Einstellungen ab**
  (`firstScopeAnchor`). Gibt es keinen Marker, an den sich anschließen ließe,
  sagt `# Globale HTTPS-Settings`, in welchem Frontend die Dienste liegen: der
  SERVICES-Teil kommt dort vor `default_backend` samt dem Kommentar darüber,
  eingerückt wie das Frontend, der BACKENDS-Teil hinter das Frontend, vor den
  nächsten Abschnitt samt seiner Überschrift (in der Grundkonfiguration: vor
  `backend acme_challenge`). Eine so angelegte Gruppe ist vollständig und
  entfernbar, und das Entfernen stellt die Datei Zeichen für Zeichen wieder her.
  Fehlt auch dieser Marker, ist das eine Meldung und keine Vermutung darüber,
  wo im Frontend ein Block hingehört.
- **Entfernt wird nur, was Strix angelegt hat**: BEGIN **und** END in
  beiden Teilen und nichts als Leerzeilen dazwischen (`removable`). Ein
  vorgefundener Block ohne BEGIN fängt nirgends sichtbar an — sein Anfang ist
  „hinter dem Marker davor", und das ist im Frontend der ganze Kopf mit `bind`
  und den globalen Zeilen. Dazu muss die Gruppe leer sein, und das wird im Lauf
  noch einmal geprüft: zwischen Anzeige und Vorgang liegt Zeit, in der jemand
  einen Eintrag angelegt haben kann.
- **Umbenennen gibt es nicht.** Der Name steht im Marker, in der Adresse der
  Seite und in jeder Historienzeile; ihn zu ändern hieße, drei Dinge gleichzeitig
  umzuschreiben, von denen eines (die Historie) gar nicht geändert werden darf.
- **Einträge außerhalb aller Marker sind keine Gruppe.** Strix fasst sie nicht
  an, also gibt es für sie keine eigene Seite. Dass es sie gibt, bleibt trotzdem
  sichtbar — die Übersicht nennt ihre **Anzahl** (`unmanagedCount`) und listet
  sie nicht. Ganz wegzulassen wäre ein stiller blinder Fleck, und der fällt erst
  auf, wenn eine Domain doppelt vergeben wird.

### Das Ziel der Oberfläche ist geschützt

Die Einrichtung legt die Gruppe `STRIX` und darin das Ziel `strix` an: die Domain
der Oberfläche auf den Port von Strix. Wer dieses Ziel entfernt, ihm die Domain
nimmt oder seine Gruppe abräumt, sperrt sich aus. Die Oberfläche, in der sich
das rückgängig machen ließe, ist danach nicht mehr erreichbar. Deshalb lehnt
Strix das ab (`lib/haproxy/protected.ts`, rein, `tests/haproxy/protected.test.ts`).

- **Geschützt ist das Ziel, über das die Adresse von Strix läuft**: das, dessen
  Domains den Host aus `publicUrl` (Einstellungen) treffen, exakt oder über eine
  Wildcard des Ziels (`ownsDomain`, die Semantik der ACL). Treffen zwei, gilt
  die obere Weiche, wie bei HAProxy. Ist `publicUrl` leer oder trägt kein Ziel
  die Domain, ist nichts geschützt.
- **An `publicUrl` und nicht am Namen.** Ein Name sagt nichts darüber, worüber
  die Oberfläche läuft: wer das Ziel von Hand angelegt oder umbenannt hat, wäre
  ungeschützt, und ein beliebiges Ziel namens `strix` wäre unlöschbar. Die
  Konstanten `SETUP_SCOPE` und `SETUP_SERVICE_ID` kommen in der Regel nicht vor.
- **Drei Absagen** (jeweils `409` mit der Adresse und dem Ausweg im Text): das
  Ziel entfernen, das Ziel so ändern, dass es die Domain aus `publicUrl` nicht
  mehr trägt, und die Gruppe entfernen, in der es liegt. Alles andere bleibt
  möglich: Server, Healthcheck, weitere Domains, Sperren, auch der Umzug in eine
  andere Gruppe und, über die API, ein neuer Name. Der Schutz der Gruppe folgt
  dem Ziel.
- **Unter „Ziele“ steht es nicht** (`isSurface`), auch nicht in den Zahlen der Übersicht: es
  gehört Strix. Bearbeitet wird es über „Ziel bearbeiten“ unter „Allgemein, Adresse von
  Strix“. API und MCP nennen es weiter, mit `surface: true`.
- **Wer die Oberfläche aufrufen darf, steht unter „Zugriff“** (`SurfaceAccessCard.tsx`),
  denn dort sucht man es. Es ist dieselbe Sperre wie im Dialog des Ziels, über dieselbe
  Route. **Niemand sperrt sich damit selbst aus** (`refuseSurfaceLockout`, auch im Dialog):
  fehlt die eigene Adresse in der Liste, lehnt die Route ab. Ausgenommen sind private
  Adressen: über einen Tunnel berichtigt man eine falsche Liste. API und MCP prüfen es
  nicht, die Adresse eines Skripts sagt nichts darüber, wer die Oberfläche braucht.
- **Die Sperre auf Adressen trifft API und MCP dort nicht** (`API_EXEMPT`, `withOpenApi`): von wo ein
  Key gilt, steht am Key. Die Ausnahme ist ein ganzer Ausdruck ohne Punkte und kein `path_beg`, sonst
  käme `/api/mcp/../../login` an der Sperre vorbei. Ein Pfad der API mit anderen Zeichen in der
  Kennung bliebe gesperrt. Ziele von vor 0.13.1 bekommen sie mit der nächsten Änderung, die Karte
  unter „Zugriff“ sagt es.
- **In die Gruppe der Oberfläche legt niemand von Hand an**
  (`refuseSurfaceScopeEntry`): kein neues Ziel, keine TCP-Weiterleitung, kein
  Umzug hinein, auch nicht über Import, API oder MCP. Was schon darin liegt,
  bleibt änderbar. „Ziel anlegen“ und die
  Dialoge bieten die Gruppe nicht an. Nur die Einrichtung legt dort an: sie ruft
  die Vorabprüfung ohne `SurfaceProtection` auf.
- **Der Ausweg** steht in jeder Meldung: unter „Allgemein" die Adresse von Strix
  ändern. Danach trifft kein Ziel mehr die alte Adresse, und der Schutz greift
  dort nicht mehr. Die Einrichtung lässt sich nicht erneut öffnen und ist kein
  Ausweg.
- **`provision.ts` liest die Einstellungen nicht**, wie bei `exposure`. Die
  Routen lesen `publicUrl` und geben es als `SurfaceProtection` mit:
  `precheckDelete`, `precheckUpdate`, `precheckScope(…, 'remove', …)` und über
  `RunOptions.protection` an den Lauf, der im Lock noch einmal prüft. Der Runner
  hat keine Vorgabe: ein Lauf `delete`, `update` oder `scope-remove` ohne die
  Angabe scheitert, statt still ohne Schutz zu laufen. Das gilt für die
  Sitzungs-Routen und für `/api/internal/haproxy/**` gleich.
- **Die Einrichtung ist die eine Ausnahme.** Sie ändert die Domain des Ziels
  selbst und setzt `publicUrl` erst im letzten Schritt neu. Dafür gibt sie
  ausdrücklich `WITHOUT_SURFACE_PROTECTION` mit (`lib/setup/run.ts`, nur dort).
  Die Regel selbst kennt keine Ausnahme.
- **Die Oberfläche zeigt den Stand, statt einen Knopf anzubieten, der
  scheitert.** `/api/haproxy/services` trägt je Proxy `surface` (Ziel, Gruppe,
  Host, Adresse oder `null`). „Gruppe entfernen" steht gesperrt da und nennt den
  Grund, wie bei jeder nicht leeren Gruppe. Der Bearbeiten-Dialog prüft mit derselben Funktion wie die
  Route (`refuseSurfaceUpdate`) und sperrt das Speichern, solange die Domain
  fehlt. Die interne API nennt es am Eintrag als `surface: true`.

### Die Datei ist die Wahrheit

**Es gibt keine Collection dahinter.** `/etc/haproxy/haproxy.cfg` ist die
Wahrheit; die Seite liest sie bei jedem Aufruf. Eine Spiegelung
in der Datenbank wäre eine zweite Quelle, die genau dann falsch ist, wenn jemand
die Datei von Hand angefasst hat — also in dem Moment, in dem man sie am
dringendsten braucht. Der Preis ist eine Probe je Aufruf (`probeProxy`: Datei
lesen, Version, Zertifikate, Stats-Socket), deshalb
fragt die Seite nicht im Sekundentakt.

Die Seite „Ziele“ pollt alle 20 Sekunden, und zwar wegen des
Zustands an jedem Ziel: die Konfiguration ändert sich nicht im
Minutentakt, ob ein Ziel antwortet, schon. Eine Farbe, die eine Minute alt sein
darf, sagt über ein totes Backend nichts mehr — der Ausweg wäre F5, und den soll
es nicht geben.

**Eine Gruppe ist ein Filter und keine eigene Seite** (`?gruppe=<slug>`). Bis 0.11 hatte jede ihre
Seite: wer ein Ziel suchte, musste die Gruppe kennen, und Liste und Gruppenseite konnten
Verschiedenes. `[scope]/page.tsx` leitet alte Adressen weiter. Alle Wege zu einem Ziel nehmen
`targetHref` (`lib/haproxy/target-links.ts`, `?dienst=<id>`), dafür muss niemand die Gruppe kennen.

**Was über ein Ziel lief** (24 Stunden, `GET /api/haproxy/stats/targets`) zählt die Datenbank zusammen
(`lib/db/metrics-query.ts`), nicht Strix: bei fünfzig Zielen wären es siebzigtausend Zeilen je Abfrage.
Die Abschnitte der Pfade zählen beim Ziel mit (`trafficOf`), ein Ziel, dessen Verkehr über Pfade
läuft, sähe sonst unbenutzt aus. Die Statistik eines Dienstes zeigt nur seinen eigenen Abschnitt.
Antwortzeiten wiegen an beiden Stellen nach Anfragen.

**Gezählt wird ehrlich** (`countTargets`): „5 von 7 geprüften“ nennt nur, was HAProxy wirklich prüft.
Pausierte, ungeprüfte und Weiterleitungen sind weder erreichbar noch gestört.

**Das Verfahren steht im Code und nicht als Shell-Skript neben HAProxy.** Was
ein Skript tut, lässt sich nicht testen, sondern nur ausprobieren, und seine
Antwort ist Text für einen Menschen, nicht Struktur für eine Oberfläche.
`lib/haproxy/config.ts` ist deshalb rein —
Konfigurationstext rein, Konfigurationstext raus, keine Importe — und
`tests/haproxy/config.test.ts` rechnet jede Einfügung an echtem
Konfigurationstext nach.

- **Eingefügt wird vor `# END AUTO … `, und jeder Eintrag trägt
  `# AUTO: <id>`.** Was Strix angelegt hat, erkennt es an den Markern wieder;
  was jemand von Hand danebengeschrieben hat, bleibt lesbar stehen. Die Gruppe
  sagt nur, vor welchem Marker der Block landet.
- **Die Dienst-ID ergibt sich aus der Hauptdomain** (`serviceIdFor`): klein
  geschrieben, alles außer `a-z0-9` wird zu einem `_`, höchstens 48 Zeichen,
  eine Wildcard bekommt `wildcard_` davor (`*.example.org` und `example.org`
  sind oft zwei Einträge nebeneinander, und der zweite hieße sonst
  `example_org_2`). Als Feld im Formular war sie eine Frage, auf die fast jeder
  mit einer Abwandlung der Domain geantwortet hat.
  **Vergeben wird sie auf dem Server**, in der Vorabprüfung, die die Datei
  ohnehin liest (`assignServiceId` in `precheckCreate`): nur dort steht, was
  schon vergeben ist. Belegt ist eine ID, wenn ACL (`host_`, `lock_`, `pass_`),
  ein Abschnitt (`frontend`, `backend`, `listen`) oder der Name einer Pfad-Regel
  des neuen Eintrags sie schon tragen, und zwar mit derselben Funktion, mit der
  `addService` ablehnt (`serviceNameConflict`). Dann kommt ein Zähler dran
  (`_2`, `_3`, gekürzt wird davor). Zwischen Vorabprüfung und Schreiben liegt
  die Zertifikatsausstellung, also Minuten; ein zweiter Dialog läse in der Zeit
  dieselbe Datei. Deshalb merkt sich der Prozess vergebene, noch nicht
  geschriebene IDs (`reservedIds` in `provision.ts`, im Prozess wie der Lock,
  mit 30 Minuten Ablauf für einen Lauf, der gar nicht erst startet). Die
  Antwort der Route nennt die vergebene ID (`serviceId`), die Pille und die
  Historie tragen sie.
  **Danach ändert sie sich nicht**, auch nicht mit der Hauptdomain. Sie
  benennt ACL, Weiche und Backend, den Cookie der Passwortsperre und jede Zeile
  der Historie; sie mitzuziehen hieße, all das umzubenennen. Der
  Bearbeiten-Dialog zeigt sie nur lesend. Die interne API nimmt `id` weiter an
  (siehe [`reverse-proxy-api.md`](reverse-proxy-api.md)), und die Einrichtung
  gibt `strix` fest mit.
  Eine TCP-Weiterleitung hält es genauso, nur aus dem Port: `tcp_5432`
  (`assignStreamId`).
- **Der Bereich einer Zeile ergibt sich aus dem nächsten Marker DARUNTER**, nicht
  aus einem Zustand beim Lesen. Das ist die Semantik des Einfügens und stimmt
  auch ohne `# BEGIN`-Marker und bei vertauschten Blöcken.
- **Geprüft wird, bevor eingesetzt wird.** Die neue Datei geht als
  `haproxy.cfg.strix-new` daneben und durch `haproxy -c -f`; erst danach
  Backup und `cp`. Wer erst schreibt und dann prüft, hat ein Fenster mit
  ungültiger Konfiguration und einen Rollback-Pfad, der selbst scheitern kann.
  So kann nur noch der Reload danebengehen, und dann kommt das Backup zurück.
- **`cp` und nicht `mv`**: der Zielinode bleibt derselbe, also Besitzer, Rechte
  und Kontext der Datei.
- **Zwei Riegel gegen den zweiten Schreiber.** Ein Lock im Prozess gegen Strix
  selbst (es darf genau eine Instanz laufen, das setzt auch der Scheduler
  voraus), und ein
  SHA-256-Vergleich unmittelbar vor dem Einsetzen gegen alle anderen. Zwischen
  Lesen und Schreiben liegt die Zertifikatsausstellung, also Minuten. Wer in der
  Zeit ein `vim` offen hatte, behält seine Änderung: es wird abgebrochen, nicht
  überschrieben.
- **Eine belegte Domain wird abgewiesen, bevor ein Zertifikat beantragt wird.**
  HAProxy nimmt zwei ACLs mit derselben Domain klaglos an und schickt den Verkehr
  an die erste — eine fremde Seite verschwindet dann, ohne dass irgendwo ein
  Fehler steht. Und ein Fehlversuch bei Let's Encrypt zählt gegen ein Kontingent.
- **Beim Löschen wird das PEM VOR der Prüfung beiseitegelegt.** HAProxy lädt
  `/etc/haproxy/certs` als Ganzes, und ein leeres Verzeichnis hinter `crt …`
  lässt es beim nächsten Start scheitern. Wer erst reloadet und dann löscht,
  merkt das nicht heute, sondern beim nächsten Neustart von HAProxy. (Zusätzlich
  liegt das Platzhalter-Zertifikat aus `lib/bootstrap.ts` im Verzeichnis; die
  Reihenfolge gilt trotzdem, sie kostet nichts.)
- **Was nicht dem Namensschema folgt, wird angezeigt und nicht angefasst.**
  Löschbar ist ein Eintrag nur, wenn ACL (`host_<id>`), Weiche und Backend so
  heißen, wie sie hier vergeben werden, jeweils genau einmal vorkommen und im
  Marker-Block stehen, und keine fremde Regel das Ziel nur ausnimmt
  (`… if { path_beg /admin } !host_<id>`: sie schützt die anderen). Sonst nähme das Entfernen etwas mit, wovon der Eintrag
  nichts weiß — und beim Reverse-Proxy ist das die Sorte Fehler, die eine fremde
  Domain offline nimmt.
- **Bearbeiten hat eine strengere Bedingung als Löschen: `editable`.** Ändern
  heißt hier entfernen und aus der Eingabemaske neu schreiben. Was die Maske
  nicht kennt — `balance leastconn`, eine `http-request`-Regel, ein `check inter
  2s fall 3` auf der server-Zeile, ein abweichendes Timeout — käme dabei nicht
  wieder mit. Der Parser sammelt solche Zeilen als `extras`, und ein Eintrag mit
  `extras` ist nur lesbar. Ein Werkzeug, das beim Ändern einer IP still eine
  Rate-Limit-Regel löscht, ist schlimmer als eines, das diesen einen Eintrag
  nicht anfassen kann. Löschen bleibt erlaubt: dabei geht der Block ohnehin
  komplett weg, und das steht im Bestätigungsdialog.
  Die Rücklese-Muster in `config.ts` sind das Gegenstück zu `renderBackendBlock`.
  Wer das eine erweitert, erweitert das andere — `tests/haproxy/edit.test.ts`
  rendert dafür jede Kombination aus Zusätzen und Healthcheck und besteht darauf,
  dass sie danach bearbeitbar ist und `toCreateInput` exakt die Eingabe
  zurückgibt; `tests/haproxy/routes.test.ts` tut dasselbe für die Pfad-Regeln.
  Die Healthcheck-Gruppe zählt dabei nur vollständig. Ein anderer Host als die
  Hauptdomain ist eine eigene Angabe und bleibt beim Speichern stehen.
- **Ändern ist EIN Schreibvorgang, kein Löschen-und-Anlegen.** Die neue
  Konfiguration entsteht in einem Text (`replaceService`), wird in einem
  `haproxy -c` geprüft und mit einem Reload gültig. Zwei Vorgänge wären zwei
  Reloads mit einer Lücke dazwischen, in der die Domain nicht erreichbar ist —
  und bei einem Fehlschlag im zweiten dauerhaft. `replaceService` entfernt
  deshalb ZUERST: erst danach sind ID, ACL-Name und Domains wieder frei, sonst
  meldete jede Änderung, die den Namen behält, einen Konflikt mit sich selbst.
- **Das Zertifikat wird nur angefasst, wenn es muss** (`certificateChanged`).
  Eine geänderte Backend-IP hat damit nichts zu tun. Die Reihenfolge zählt
  allerdings mit und nicht nur die Menge: die erste Domain ist die Hauptdomain,
  nach ihr heißt die PEM-Datei. Ändert sie sich, wird das alte Zertifikat samt
  Erneuerungseintrag abgeräumt — sonst blieben zwei Einträge für überlappende
  Domains stehen, die sich gegenseitig die Challenge wegnehmen. Und zwar erst
  **nach** dem erfolgreichen Reload: vorher gelöscht wäre es der Fall, in dem
  das Rollback auf eine Datei zeigt, die es nicht mehr gibt.
- **Pfad-Regeln: dieselbe Domain, ein anderer Port.** Der Fall ist Coolify —
  Oberfläche auf 8000, Terminal auf 6002, Live-Ansicht auf 6001, alles unter
  einer Domain. Eine Regel ist eine ACL (`path_<id>_<name>`, `path_beg`), eine
  Weiche und ein eigener Backend-Block (`<id>_<name>`); die Namen sind abgeleitet,
  weil die Konfiguration keine Kennung kennt und sich sonst beim Löschen nicht
  sagen ließe, welche der dreißig ACLs im Frontend dazugehört.
  **Die Weichen der Regeln stehen VOR der des Dienstes.** HAProxy nimmt die erste
  passende, und die Weiche ohne Pfadbedingung passt immer — stünde sie oben,
  liefe keine Regel darunter, und `haproxy -c` sieht daran nichts Falsches. Eine
  vorgefundene Konfiguration in dieser Reihenfolge wird deshalb **gelesen und
  nicht geändert**: das stillschweigend zu reparieren wäre eine
  Verhaltensänderung, die niemand angefordert hat.
  **Ein längerer Pfad steht vor dem kürzeren, unter dem er liegt** (`orderRoutes`): `/api` davor nähme `/api/v2`
  jede Anfrage. Geordnet wird, was aus Formular, API und MCP kommt (`readServiceInput`), und nur, wo es etwas
  ändert. Eine vorhandene Datei bleibt, wie sie ist, bis jemand das Ziel speichert. Nehmen zwei Regeln einander
  Pfade weg, gibt es keine richtige Reihenfolge, und Strix lehnt ab.
  **Was mitgelöscht wird, wird gelesen und nicht aus dem Namen geraten.**
  `removeService` fragt den Parser, welche Weichen an derselben Host-ACL hängen.
  Ein Namenspräfix als Regel nähme einem Dienst „coolify" beim Löschen einen
  eigenständigen Dienst „coolify_ui" mit. Umgekehrt macht eine **fremde** Weiche
  auf dieser ACL den Dienst unlöschbar: die ACL ginge mit, und HAProxy startet
  danach nicht mehr.
  **Über der ganzen Gruppe steht EIN `# AUTO: <id>`**, nicht einer je Block.
  Die Backends eines Dienstes gehören zusammen; ein Kommentar je Block las sich
  beim Nachsehen von Hand wie drei einzelne Dienste, die zufällig ähnlich
  heißen. Fürs Wiederfinden reicht der eine: die Blöcke trennt HAProxy ohnehin
  am Schlüsselwort `backend`, und was zum Dienst gehört, sagt der Parser und
  nicht der Kommentar.
  **Eine Regel bekommt kein `option httpchk`, nur `check`.** Eine
  WebSocket-Strecke antwortet auf ein `GET /` nicht mit 200; ein HTTP-Check
  nähme sie dauerhaft aus dem Betrieb. Steht dort trotzdem einer, ist der
  Eintrag nur lesbar.
- **Eine Weiterleitung ist ein Backend aus einer Zeile** (`redirect`,
  `redirectLine`). Der Fall: eine Domain, die nicht mehr selbst bedient wird —
  eine alte Schreibweise, ein umgezogenes Projekt, eine gekaufte Domain, die auf
  die Hauptseite zeigen soll. Ohne diese Sorte Eintrag bräuchte das einen
  Server, der nichts tut, als 301 zu antworten.
  **Sie steht im Backend und nicht als `redirect … if host_<id>` im Frontend.**
  Damit bleibt alles andere unverändert: Weiche, Host-ACL, die Sperre auf
  Adressen, Anlegen, Löschen, die Einfügereihenfolge, das Zertifikat. Eine
  zweite Sorte Frontend-Zeile hätte jede dieser Stellen um einen Sonderfall
  erweitert — und der Sonderfall wäre genau der, den beim Löschen niemand mehr
  wiederfindet.
  **Ein Zertifikat braucht sie trotzdem.** Die Weiterleitung antwortet über
  HTTPS, und der Browser prüft das Zertifikat, bevor er die Antwort liest.
  **Sie schließt Ziele, Pfad-Regeln, Zusätze und Healthcheck aus**, und zwar
  ablehnend statt still: alle vier setzen ein Backend mit Servern voraus. Bei
  den Zusätzen kommt dazu, dass HAProxy die Weiterleitung selbst beantwortet,
  und auf solche Antworten wirken `http-response`-Regeln nicht. Ein
  vorgefundener Block mit beidem wird gelesen, ist aber nur lesbar — ein
  Speichern ließe eine der beiden Hälften weg.
  **Zwei Entscheidungen bleiben, weil sie wirklich zwei sind.** `location` gegen
  `prefix` ist der Unterschied zwischen „von hier geht es dorthin" (`/preise` →
  `/`) und „diese Seite ist umgezogen" (`/preise` → `/preise`); die falsche
  Wahl fällt erst auf, wenn jemand einen alten Link öffnet. Und 302 gegen 301:
  Vorgabe ist 302, weil ein Browser sich eine 301 merkt und die alte Adresse
  danach gar nicht mehr aufruft — eine falsch gesetzte 301 nimmt man nicht
  zurück, ohne dass jeder Besucher seinen Cache leert.
  **Die Zieladresse ist eng geprüft** (`isValidRedirectUrl`), und der Grund
  steht in der Datei und nicht in der Shell: ein `#` darin machte den Rest der
  Zeile zum Kommentar, aus `code 301` würde nichts, und die Weiterleitung stünde
  ohne Code da. Leerzeichen trennen Argumente, ein Anführungszeichen bricht die
  Zeile auf.
- **Zusätze statt Presets: jeder ist EINE Zeile (die Komprimierung zwei) in JEDEM Backend des
  Eintrags**, auch in denen der Pfad-Regeln: feste Header der
  Antwort (`http-response set-header`), feste Header der Anfrage
  (`http-request set-header`), der Schalter „Lange Verbindungen"
  (`TUNNEL_LINE`, `timeout tunnel 1h`) und zwei Schalter der Schutzregeln, die
  Bot-Prüfung (`BOT_LINE`) und die Ausnahme von der Verhaltensprüfung
  (`CALM_LINE`), siehe [`schutzregeln.md`](schutzregeln.md). Geschrieben werden
  sie in der Reihenfolge Timeout, Schutzregeln, Anfrage, Antwort (der Weg einer
  Anfrage), zwischen Verfahren und Healthcheck (`addonLines`).
  **Warum keine Presets mehr.** Ein Preset war eine feste Liste Zeilen, die es
  nur ganz oder gar nicht gab („Nextcloud" = zwei Header, „Coolify" = das
  Timeout). Wer nur einen der beiden Header wollte oder einen dritten, hatte
  einen Eintrag, den Strix nicht mehr anfassen konnte. Einzelne Zeilen lassen
  sich einzeln zurücklesen, und damit fällt die Bedingung „vollständig oder gar
  nicht" weg.
  **Warum nur diese.** Ein Zusatz kommt nur dazu, wenn er sich als genau
  eine Zeile ausdrücken lässt, die sich eindeutig und verlustfrei zurücklesen
  lässt. Alles mit Bedingung, Ausdruck oder mehreren Zeilen bleibt eine fremde
  Zeile in `extras`, und der Eintrag ist nur lesbar.
  **Der Wert ist Text, kein Ausdruck** (`headerLine`). `set-header` nimmt ein
  Log-Format: `%[src]` würde zur Adresse des Besuchers, `%T` zur Uhrzeit. Und
  die Zeile geht durch den Parser der Konfiguration, der in Anführungszeichen
  `$NAME` durch eine Umgebungsvariable ersetzt und den Backslash als
  Maskierung liest. Ein Wert aus einem Formular soll so ankommen, wie er
  eingetippt wurde, deshalb wird `%` zu `%%`, und `"`, `$` und `\` bekommen
  einen `\` davor. Geprüft gegen HAProxy 2.4, 3.0 und 3.4 mit Werten wie
  `C:\pfad`, `a\ b`, `ende\`, `q\"x`, `\$HOME`, `50%` und `%[src]`: jeder kam
  Zeichen für Zeichen so beim Empfänger an. Erlaubt ist druckbares ASCII;
  Namen sind Tokens (Buchstaben, Ziffern, Bindestrich), Header der Übertragung
  (`Content-Length`, `Transfer-Encoding`, `Connection` …) sind ausgeschlossen,
  ein Name steht je Richtung höchstens einmal da (`set-header` ersetzt, der
  zweite überschriebe den ersten), höchstens 20 je Richtung
  (`validateHeaderRule`).
  **Zurückgelesen wird nur, was `headerLine` genau so geschrieben hätte**
  (`readHeaderLine`). Eine Zeile, die sich so nicht verlustfrei lesen lässt,
  bleibt fremd und unangetastet: ein `%[src]` von Hand, eine Zeile mit `if`,
  ein Wert ohne Anführungszeichen. Als Header gelesen stünde dort nach dem
  Speichern `%%[src]`, und aus der Adresse des Besuchers würde der Text
  „%[src]".
  **Bestehende Presets sind damit nur noch das, was sie in der Datei immer
  waren**: die Nextcloud-Zeilen werden als zwei Header der Antwort gelesen, die
  Coolify-Zeile als der Schalter, und ein Speichern ohne Änderung schreibt
  dieselben Zeilen Zeichen für Zeichen wieder hin
  (`tests/haproxy/addons.test.ts` hält eine Datei aus der Preset-Zeit fest).
  Die interne API nimmt `preset` weiter an und übersetzt es in genau diese
  Zusätze (`readServiceInput`); ein ausdrücklich genannter Header gewinnt.
  Gemeldet wird `preset` nirgends mehr, auch der Filter „Alle Presets" ist weg.
  **Keine Vorschläge im Dialog.** Es gab eine Zeit lang Knöpfe, die feste
  Header einfügten (Nextcloud, `X-Frame-Options`, `X-Robots-Tag: noindex`).
  Sie gaben eine Auswahl vor, die zu den wenigsten Zielen passte. Header trägt
  man von Hand ein; daneben steht ein Verweis, wo man nachliest
  (`HEADER_REFERENCES`: OWASP Secure Headers Project für die Antwort, MDN für
  die Anfrage).
  **Ein Header gleichen Namens im Frontend ist zweierlei**
  (`parseGlobalHeaders`, geprüft gegen 2.4, 2.8 und 3.0): `http-request`-Regeln
  laufen erst im Frontend, dann im Backend, ein Header der Anfrage am Ziel
  ersetzt also den globalen. `http-response`-Regeln laufen andersherum, ein
  Header der Antwort am Ziel wird vom Frontend wieder überschrieben und kommt
  nie an. Der Dialog sagt das an der Zeile, und zwar sichtbar: bei der Antwort
  hat der Eintrag sonst keine Wirkung, ohne dass es jemand merkt.
  **Der Schalter und kein Feld für die Dauer**: ohne `timeout tunnel` fallen
  WebSocket, Terminal und Live-Ansicht nach `timeout client` aus dem
  `defaults`-Block und reißen mitten in der Arbeit ab. Ein Feld für den Wert
  wäre eine Frage mehr im Formular, auf die niemand eine andere Antwort hat
  als „lange".
- **Das Konto bei der Zertifizierungsstelle ist eine Einrichtung und keine
  Nebenwirkung eines Klicks auf „Anlegen".** Es entsteht beim Start
  (`lib/bootstrap.ts` → `ensureAcme` in `lib/acme/index.ts`), zusammen
  mit dem Frontend und der Challenge-Weiterleitung auf Port 8888 aus der
  Grundkonfiguration. Fehlt der Ordner der Zertifikate oder `/etc/haproxy/certs` trotzdem
  (die Einrichtung ist gescheitert; die Übersicht `/dashboard` zeigt den
  Zustand), sagt
  die Oberfläche das und der Knopf legt nichts an (`acmeReady`). **Die
  DNS-Zugangsdaten** gibt ein Mensch ein, unter
  „Zertifikate", Reiter „Ausstellung", siehe „Wildcards".
- **Die Sicherungen der Konfiguration werden aufgeräumt** (`BACKUP_KEEP`, zehn).
  Jeder Schreibvorgang legt ein `haproxy.cfg.backup-<stamp>` an, und sonst
  räumt sie niemand weg. Aufgeräumt wird **nach** dem erfolgreichen Reload und
  best effort: vorher wäre es eine Handlung an Dateien, auf die das Rollback im
  selben Vorgang noch zeigen können muss. Zwei Fallen stecken im Befehl, und
  beide enden **still** in einem Aufräumen, das nie etwas tut: der ganze
  Ausdruck durch `shellEscape` macht aus dem Muster einen Dateinamen mit einem
  Sternchen darin, und `xargs` ohne `-0` trennt an Leerzeichen. Deshalb ist
  `pruneBackupsCommand` rein, und `tests/haproxy/prune.test.ts` lässt eine echte
  Bash ihn über ein Temp-Verzeichnis laufen.

### TCP-Weiterleitungen: `lib/haproxy/streams.ts`

Ein Port dieses Servers, durchgereicht an ein Ziel dahinter: eine Datenbank,
ein SSH-Sprungpunkt, ein SMTP-Relay. In der Konfiguration ist es ein
`listen`-Abschnitt in `mode tcp`, und das ist der Grund für die eigene Datei.

**Ein Dienst in `config.ts` ist eine Domain.** Er besteht aus Host-ACL, Weiche
und Backend, er braucht ein Zertifikat, er kann verdeckt werden (`shadowedBy`),
und die Reihenfolge seines Blocks trägt Bedeutung. Davon gilt hier nichts. Beides
in denselben Typ zu zwingen hieße, an jeder Stelle in `config.ts` ein
`if (stream)` einzuziehen — in der Domainprüfung, in der Einfügereihenfolge, im
Zertifikatspfad, im Sperrpfad.

Geteilt werden dafür die Marker-Blöcke: eine TCP-Weiterleitung liegt im
**BACKENDS**-Teil ihrer Gruppe, dem einzigen der beiden, der außerhalb des
Frontends liegt — ein `listen` innerhalb eines `frontend` wäre keine gültige
Konfiguration. Sie steht deshalb in derselben Liste, und `scopeMarkers`/`scopeResolver` sind aus `config.ts` exportiert
statt hier ein zweites Mal geschrieben.

- **Der Name ist die Zeile `description`** und damit wie alles andere nur in
  `haproxy.cfg`. Ohne Namen steht keine Zeile da. Die Kennung hängt nicht an ihm:
  umbenennen ändert weder Statistik noch API. Geschrieben wird er mit `quoted`
  (`lib/haproxy/blocks.ts`), sonst setzte HAProxy `$HOME` ein.
- **Der Port ist die einzige Stelle, an der `haproxy -c` nicht reicht.** Die
  Prüfung liest die Datei, sie **bindet keine Sockets**. Ein doppelt vergebener
  Port kommt also durch und scheitert erst beim Reload — also dann, wenn die
  Konfiguration schon eingesetzt ist. Deshalb zwei Prüfungen, die es sonst
  nirgends gibt: `bindConflict` gegen **jede** `bind`-Zeile der Datei (auch die,
  die dieses Modul nie schreiben würde, denn für den Konflikt zählt der Port und
  nicht die Form der Zeile) und `parseListeningPorts` gegen `ss -Hltn`. Beide
  laufen im Formular **und** noch einmal im Lauf innerhalb des
  Locks: nur im Formular wäre es eine Momentaufnahme von vorhin, nur im Lauf käme
  die Antwort zu spät, um im Feld zu stehen. (`ss` läuft im Strix-Container. Es
  sieht die Ports des Servers, weil beide Container im Netz des Hosts laufen,
  `network_mode: host` in `docker-compose.yml`.)
- **Eine leere `ss`-Ausgabe heißt unbekannt, nicht frei.** Es lauscht immer
  etwas, mindestens Strix selbst; leer
  heißt, `ss` fehlt. Als
  „alle Ports frei" gelesen ginge die Prüfung still durch. Der Vorgang läuft
  trotzdem weiter, mit dem, was die Datei hergibt — behauptet wird nur nichts.
- **Vier Ports sind gesperrt** (`RESERVED_PORTS`), jeder mit seinem Grund
  daneben: 22 (SSH, der Zugang zum Server), 80, 443 und
  8888 (die ACME-Challenge, ohne die sich kein Zertifikat mehr erneuern lässt).
- **Die Firewall macht dieser Vorgang nicht auf, und das steht im Formular.** Er
  schreibt eine Zeile in `haproxy.cfg` und lädt HAProxy neu, mehr nicht. Eine
  Firewall, die den Port verwirft, sieht davon nichts: `haproxy -c` geht durch,
  der Reload geht durch, die Karte steht grün — und von außen kommt trotzdem
  niemand an. Strix fasst weder nftables noch die Firewall eines Anbieters
  an; beides ist eine Einrichtung und keine Nebenwirkung eines Klicks, dieselbe
  Überlegung wie beim Konto bei der Zertifizierungsstelle. Also steht der Satz dort, wo der Port eingetragen
  wird, und noch einmal im Tooltip der Karte: nach dem Anlegen ist sie das
  Einzige, was man noch sieht, und „HAProxy lauscht" ist nicht dasselbe wie „von
  außen erreichbar".
- **Die Absenderliste gehört dem Eintrag**, wie die erlaubten Adressen eines Ziels. Die
  Regel steht inline (`tcp-request connection reject if !{ src … }`) und
  `connection` statt `content`: die Entscheidung hängt allein an der Quell-IP,
  also soll sie fallen, bevor ein Byte gelesen wird. **Leer heißt offen**, und
  die Karte sagt das mit einer roten Marke: bei einem Dienst hinter einem
  Zertifikat ist „offen für alle" der Normalfall, bei einem durchgereichten Port
  ist es die Sorte Entscheidung, die man trifft, ohne sie zu treffen.
- **`option tcplog` steht immer drin.** Ohne die Zeile gilt der `defaults`-Block,
  und dort steht `option httplog` — ein HTTP-Format für einen Abschnitt ohne
  HTTP. HAProxy meldet das bei jedem Start als Warnung und schreibt danach Zeilen
  mit leeren Feldern. Ein Abschnitt ohne die Zeile ist deshalb nur lesbar.
- **`balance uri` fehlt in der Auswahl** (`STREAM_BALANCE`), und das ist kein
  Versehen: es liest den angefragten Pfad, und den gibt es in `mode tcp` nicht.
  HAProxy lehnt die Datei ab. Eine Auswahl, die eine Möglichkeit anbietet, die
  danach abgelehnt wird, ist keine.
- **Ein Abschnittsname gilt über `frontend`, `backend` und `listen` hinweg.**
  `addStream` **und** `addService` prüfen deshalb gegen alle drei. Nur gegen die
  eigene Sorte zu prüfen ließe einen Dienst entstehen, der so heißt wie eine
  TCP-Weiterleitung daneben, und HAProxy lehnt die Datei als Ganzes ab.
- **Ein `listen` in `mode http` wird angezeigt und nicht angefasst.** Es ist
  keine TCP-Weiterleitung, aber ganz wegzulassen wäre ein blinder Fleck — und
  der fällt erst auf, wenn jemand denselben Port ein zweites Mal vergibt.
  Dieselbe Überlegung wie bei `unmanagedCount`, und die zählt sie mit.
- **Der Vorgang ist derselbe wie beim Dienst, nur ohne Zertifikat**: Lock,
  Prüfsumme, `haproxy -c`, Backup, `cp`, Reload, bei einem Fehlschlag zurück. Es
  gibt keine Domain, über die sich eine Challenge führen ließe, und was durch den
  Port geht, entschlüsselt dieser Proxy gar nicht. Geändert wird in **einem**
  Schreibvorgang: zwei Reloads hätten eine Lücke dazwischen, und bei einer
  durchgereichten Datenbankverbindung heißt das abgebrochene Sitzungen.
- **Eine Gruppe lässt sich nicht entfernen, solange eine darin steht.**
  `removeScope` bekommt die Kennungen als Parameter (`alsoOccupiedBy`), weil
  `config.ts` sie nicht selbst lesen kann: `streams.ts` liest seinerseits aus
  `config.ts`, und ein Import-Kreis wäre das Gegenteil dessen, was die Trennung
  erreicht. Der Aufrufer, der beides gelesen hat, ist `provision.ts`.
- **Die Historie trägt eigene Aktionen** (`stream-create`/`-update`/`-delete`).
  „wer hat einen Port nach draußen aufgemacht" wiegt schwerer als „wer hat eine
  Domain umgehängt" und soll sich einzeln suchen lassen. In `domains` steht bei
  ihnen der Port, in `targets` die Ziele, und die Absenderliste steht im
  Audit-Text: „Port 5432 offen" und „Port 5432 für zwei Adressen" sind zwei
  verschiedene Vorgänge.
- **Gelesen werden sie zusammen mit den Diensten** (`/api/haproxy/services`
  liefert beide): dieselbe Datei, dieselbe Probe. Geschrieben wird getrennt
  (`/api/haproxy/streams`), weil sich dort die Vorgänge unterscheiden.

Was es hier **nicht** gibt und auch nicht geben soll: Zertifikat, DNS-Eintrag,
Pfad-Regeln, Header, Sperre einzelner Domains. Alle fünf setzen HTTP voraus.
Die Kennung des `listen`-Abschnitts ergibt sich aus dem Port (`tcp_5432`), wie
die Dienst-ID aus der Domain, und bleibt, wenn sich der Port ändert.

### Was an Port 80 und 443 dazukommt: `lib/haproxy/listeners.ts`

Drei Funktionen ändern die `bind`-Zeilen selbst: Client-Zertifikate, TLS durchreichen und das
PROXY-Protokoll von einem Load Balancer davor. Die nächsten drei Abschnitte sagen, was jede tut. Hier
steht, wie sie in die Datei kommen.

- **Erst alles heraus, dann hinein, was gilt.** `plainListeners` liefert die Datei, wie sie ohne die
  Zusätze wäre, `syncListeners` setzt sie nach den Zielen von heute wieder ein. `syncEdge` ruft beides vor
  jeder Prüfung (`prepareConfig`). Ist nichts eingeschaltet, kommt Zeichen für Zeichen dieselbe Datei
  heraus, auch nach dem Ausschalten.
- **Die ursprüngliche Zeile steht als Kommentar darüber** (`# STRIX SNI: bind :443 …`), wie bei der Probe auf
  anderen Ports. Einen zweiten Merker gibt es nicht.
- **Wer `bind`-Zeilen liest, vergleicht oder schreibt, rechnet ohne die Zusätze**: der Abgleich mit der
  Grundkonfiguration, die Fristen (`base-settings.ts`), die Probe auf anderen Ports. Der Block des
  PROXY-Protokolls steht vor den `bind`-Zeilen, weil die Sperre auf Benutzer ihre Zeilen hinter die letzte setzt.
- **Von Hand geänderte Blöcke bleiben stehen.** Eine eigene Regel mit `expect-proxy` zeigt Strix an und ändert
  sie nicht. Weichen die Blöcke fürs Durchreichen von dem ab, was Strix schreibt, bricht jeder Vorgang ab und nennt
  die Zeile (`assertUntouched`): herausnehmen und neu einsetzen löschte die Änderung sonst still. Verglichen wird mit
  dem, was dieselben Funktionen aus den gelesenen Namen und Ports noch einmal schrieben. Auch ein Ziel, dessen
  `sni_<id>` nicht mehr lesbar ist, hält auf: es fiele sonst aus der Verteilung.

**Gemessen** mit 400 Zielen (800 Domains) und HAProxy 3.4.11 auf vier Kernen:

| | `haproxy -c` | Anfragen je Sekunde | neue Verbindungen je Sekunde |
|---|---|---|---|
| ohne Zusatz | 211 ms | 13 500 | 1 860 |
| 50 Ziele mit Client-Zertifikat | 246 ms | 13 500 | 1 890 |
| PROXY-Protokoll | 213 ms | 13 800 | 1 770 |
| 50 Ziele durchgereicht | 211 ms | 10 800 | 1 010 |

TLS durchreichen kostet also alle anderen Ziele etwas: jede Verbindung geht einmal mehr durch HAProxy. Deshalb
gibt es das Frontend davor nur, solange ein Ziel es braucht. Die Seite rechnet weiter schnell: `syncEdge` braucht
unter einer Millisekunde, wenn nichts eingeschaltet ist, und 70 mit allem.

**Geprüft** mit `pnpm haproxy:verify-edge` (2.8, 3.0 und die mitgelieferte Fassung, HTTP/1.1, HTTP/2, HTTP/3),
`pnpm haproxy:verify-config` und `tests/haproxy/listeners.test.ts`.

### Client-Zertifikate: `lib/haproxy/client-cert.ts`

Ein Ziel lässt nur herein, wer ein Zertifikat einer hinterlegten Zertifizierungsstelle vorzeigt (`clientCert`,
„Pflicht“), oder es fragt danach und lässt auch ohne durch („freiwillig“). Auf Wunsch bekommt das Ziel den Namen
aus dem Zertifikat (CN) in einer Kopfzeile. Die Stellen sind dieselben wie für die Prüfung der Ziele
(„Hinterlegte Zertifizierungsstellen“), dort hängt auch die Sperrliste.

- **Gefragt wird je Domain, nicht je Port.** An der `bind`-Zeile gälte `verify` für jede Website, und jeder
  Browser zeigte überall ein Fenster zur Auswahl eines Zertifikats. Deshalb steht es je Name in
  `/etc/haproxy/strix-mtls/domains.list` (`crt-list`), vor dem Ordner der Zertifikate.
- **Die Liste ist abgeleitet** aus den Zielen, den Dateien im Ordner der Zertifikate und den Sperrlisten.
  Strix schreibt sie vor jeder Prüfung und jedem Neuladen neu, auch wenn nur ein Zertifikat erneuert wurde. Lässt
  sie sich nicht schreiben, gilt die Prüfung als gescheitert: HAProxy nähme die alte klaglos.
- **Am Ende jedes Vorgangs passt sie zur gültigen `haproxy.cfg`** (`derived` in `provision.ts`, angeglichen unter der
  Sperre). Geprüft wird mit der Liste der neuen Fassung. Nach einer Vorschau, einer Absage oder einem Rückweg lüde der
  nächste Start sonst die falsche, und nennt sie eine gelöschte Datei, startet HAProxy nicht. Dasselbe gilt für
  `strix-identity/users.map` und die Seite der Bot-Prüfung in `strix-shield`. Die Listen der Länder und die
  Sperrlisten hängen an keiner Fassung.
- **Jede Datei, die den Namen abdeckt, steht darin.** HAProxy wählt je Art des Schlüssels ein Zertifikat. Mit
  nur einem Eintrag käme ein Besucher mit der anderen Art an der Frage vorbei. Genaue Domains anderer Ziele unter
  einer geschützten Wildcard stehen ohne Zusatz da, sonst würden auch ihre Besucher gefragt. Ein Name aus einer
  Zertifikatsdatei, den kein Ziel nennt, steht mit der Frage der Wildcard darin: HAProxy nähme sonst diese Datei, ohne
  zu fragen.
- **Mehrere Zertifizierungsstellen brauchen ein HAProxy, das TLS-Sitzungen dazwischen trennt** (`isolatesSessions`):
  ab 3.4.4, 3.3.14, 3.2.23, 3.0.27, 2.8.28 und 2.6.33 („isolate TLS session resumption per authentication policy“ im
  Changelog). Vorher setzte es eine Sitzung mit dem Zertifikat der einen Stelle auch an einem Ziel der anderen fort,
  ohne neu zu prüfen. Strix lehnt dort die zweite Stelle ab. Mit einer gibt es das Problem nicht.
- **SNI und Host müssen übereinstimmen, sonst 421.** Geprüft wird das Zertifikat zu dem Namen, unter dem die
  Verbindung entstand. Ohne Vergleich öffnete jemand eine Verbindung zu einer offenen Domain und fragte darin nach
  der geschützten. 421 und nicht 403: ein Browser benutzt eine Verbindung für mehrere Domains, wenn ihr Zertifikat
  sie abdeckt, und baut auf 421 eine neue auf.
- **Die Regeln stehen im Backend**, auch in dem jeder Pfad-Regel. Im Frontend träfe die Bedingung einer Wildcard
  auch genaue Domains, die zu anderen Zielen gehören.
- **Eigene Zeilen „vor dem Ziel“ laufen vor dieser Prüfung**, sie stehen im Frontend. Antwortet eine davon selbst,
  bekommt die Antwort auch, wer ohne Zertifikat über eine andere Domain kommt. Das sagt `customWarnings`.
- **Die Kopfzeile fällt aus jeder Anfrage heraus**, in jeder Schreibweise (`strip-headers.ts`, dieselbe Regel wie
  bei den Benutzern), und wird nur mit geprüftem Zertifikat gesetzt. Steuerzeichen im Namen fallen weg.
- **HTTP/3:** Browser zeigen dort kein Zertifikat. Bei „Pflicht“ kommt die Verbindung nicht zustande und der
  Browser weicht auf HTTP/2 aus. Bei „freiwillig“ antwortet HAProxy ohne Zertifikat mit 421, dann fragt der Browser
  über HTTP/2.
- **Das Ziel der Oberfläche fragt nur freiwillig** (`refuseSurfaceLockout`): mit Pflicht käme auch der Browser nicht
  mehr hinein, der es zurücknehmen will.
- **Die Prüfung für Zertifikate über HTTP-01 läuft auf Port 80** und ist nicht betroffen.
- **Vor dem Ablauf** der Stelle (30 Tage) und der Sperrliste (das letzte Drittel ihrer Laufzeit, höchstens sieben
  Tage) kommt eine Meldung (`backend_ca_expiring`), dazu `client_certificates` in `GET /api/internal/health` und
  `strix_client_ca_expiry_timestamp_seconds`. Nach dem Ablauf lehnt HAProxy jedes Zertifikat dieser Stelle ab.

**Sperrlisten (CRL): `lib/haproxy/crl.ts`.** Eine Datei `<name>.crl` neben der Zertifizierungsstelle. Fehlt die Liste
einer Zwischenstelle, ist sie abgelaufen oder von einer anderen Stelle, lehnt OpenSSL **jedes** Zertifikat ab, und
`haproxy -c` sagt nichts dazu. Deshalb prüft Strix vor dem Schreiben Unterschrift, Laufzeit und ob jede Stelle der
Datei ihre Liste hat. Node liest keine Sperrlisten, die nötigen Felder liest ein kleiner Leser für DER. Ein Skript
tauscht nur die Liste aus, mit `replace: true` und ohne `certificate`. Wird die Stelle ersetzt und die alte Liste passt
nicht mehr, lehnt Strix ab.

### TLS durchreichen: `lib/haproxy/passthrough.ts`

Ein Ziel, das sein TLS selbst macht: HAProxy liest nur den Namen, den der Browser beim Aufbau nennt (SNI), und
reicht die Verbindung unverändert weiter. Das Zertifikat liegt am Ziel. Im Modell ist es eine TCP-Weiterleitung mit
`domains` statt eines eigenen Ports, in der Datei ein Backend `tls_<domain>` in seiner Gruppe. Seine Domains stehen
darin als ACL `sni_<id>`, die keine Regel benutzt.

- **Vor `public_https` steht ein TCP-Frontend `strix_sni`**, aber nur, solange es ein solches Ziel gibt. Es
  übernimmt Port 443 und gibt alles Übrige über `strix_https` an `public_https`, über einen Unix-Socket und mit dem
  PROXY-Protokoll. Dort kommt jeder mit seiner echten Adresse an: Statistik, Sperren, Länder und Raten rechnen wie
  vorher.
- **Ein Unix-Socket und kein Port auf 127.0.0.1**: HAProxy glaubt dort jeder Adresse, die im PROXY-Protokoll
  steht. Er liegt im `chroot` und gehört dem Benutzer von HAProxy. Mit `chroot auto` (ab 3.3) ist der Ordner leer,
  dann lehnt Strix das Durchreichen ab: einen abstrakten Socket öffnete jedes Programm auf dem Server.
- **Der genauere Name gewinnt.** Unter einer durchgereichten Wildcard gehen genaue Domains anderer Ziele weiter an
  diese (`nameRules`). Eine Domain steht nur an einem Ziel, das prüfen beide Seiten.
- **HTTP/3 läuft über UDP und bleibt an `public_https`.** Eine durchgereichte Domain gibt es darüber nicht: fragt
  jemand über eine Verbindung zu einer anderen Domain nach ihr, bekommt er 421 und baut eine neue auf.
- **Was es dabei nicht gibt**, zeigt das Formular nicht: Zertifikat, Sperre auf Benutzer oder Passwort, Kopfzeilen,
  Pfade, Bot-Prüfung, Fehlerseiten. Auch die Schutzregeln, die Länder für alle Ziele und die Ratenbegrenzung greifen
  nicht, sie stehen in `public_https`. Es gelten die Regeln am Ziel: erlaubte Adressen, angemeldete Adressen, Länder.
  In einem Backend heißen sie `tcp-request content`, `connection` lehnt HAProxy dort ab.
- **Sein Zertifikat holt sich das Ziel selbst**, über DNS-01 oder TLS-ALPN-01. HTTP-01 geht nicht: Port 80 beantwortet
  Strix.
- **Die Domain der Oberfläche lässt sich nicht durchreichen** (`refuseSurfacePassthrough`), auch nicht unter einer
  Wildcard, wenn das Ziel der Oberfläche selbst nur eine weitere hat.
- **Der DNS-Eintrag** entsteht auf Wunsch beim Anlegen, wie bei den anderen Zielen. Beim Entfernen bleibt er stehen.
- **In Log und Statistik zählt jede Verbindung einmal.** `strix_https` schreibt kein Log, und `parseStatRows` lässt
  die Zwischenstation weg.
- **Einschalten, ändern und neu laden verlieren keine Verbindung.** Beim Entfernen des letzten Ziels dieser Art
  reißen unter Last einzelne ab, die gerade erst entstehen (1 bis 6 von rund 8 000): sie stehen noch zwischen den beiden
  Frontends, wenn der alte Prozess den inneren Socket schließt.

### PROXY-Protokoll

**Vom Load Balancer davor** (`proxyProtocolFrom`, Einstellungen, HAProxy). Steht vor Strix ein Load Balancer, der
Verbindungen auf TCP-Ebene weitergibt, sähe HAProxy nur dessen Adresse. Mit `expect-proxy layer4 if { src … }`
nimmt es die echte aus dem PROXY-Protokoll, Fassung 1 und 2, auf Port 80 und 443.

- **Nur von eingetragenen Adressen.** Von jeder anderen ist die Zeile ein kaputter Anfang, und die Verbindung endet.
  Netze größer als /8 (IPv6: /16) lehnt Strix ab: jeder darin gäbe sich eine beliebige Adresse. Ebenso alles, was
  `::ffff:0:0/96` berührt: darin liegt jede IPv4-Adresse.
- **Von den eingetragenen wird es verlangt.** Schickt der Load Balancer es noch nicht, kommt über ihn nichts mehr an.
  Kommt der Aufrufer selbst von dort oder fällt eine Adresse weg, warnt die Seite und will ein Ja
  (`proxyProtocolWarning`), API und MCP antworten mit 409 bis `confirmProxyProtocol: true`. Dasselbe beim Zurückholen
  einer Fassung, die eine andere Liste hat. Ganz ausschließen lässt es
  sich nicht: Strix und der Load Balancer lassen sich nur nacheinander umstellen.
- **HTTP/3 kennt kein PROXY-Protokoll.** Über UDP kommt weiter die Adresse, von der das Paket stammt.
- Unter „Offene Verbindungen“ fehlen Verbindungen des Load Balancers, zu denen gerade keine Anfrage läuft: wer
  dahintersteht, weiß nur HAProxy.

**Zum Ziel** (`sendProxy`, je Ziel und je Pfad-Regel, auch an TCP-Weiterleitungen): `send-proxy` oder
`send-proxy-v2` an der server-Zeile. Das Ziel muss es erwarten, sonst beantwortet es keine Anfrage. Der Healthcheck
schickt es von selbst mit, auch über HTTPS, mit eigenem Pfad und an einer Reserve. Am Ziel der Oberfläche lehnt Strix
es ab (`refuseSurfaceOptions`): es selbst versteht das PROXY-Protokoll nicht.

### Der DNS-Eintrag zum Ziel

Liegt eine Domain des Dienstes in einer Zone, die unter `/dns` eingerichtet ist, bietet
der Dialog an, den passenden Eintrag gleich mit zu setzen: einen CNAME auf die Zone
selbst, deren A-Eintrag von Hand auf diesen Server zeigt. Angelegt wird er **vor** dem
Zertifikat (HTTP-01 prüft über die Domain); beim Löschen des Ziels fragt der
Bestätigungsdialog, ob er mitgeht — vorbelegt auf ja, und nur, wenn Strix ihn
selbst gesetzt hat. Alles Weitere, samt der Tabelle der vier Zustände des Schalters, steht
in [`dns.md`](dns.md).

Das ist **nicht** dasselbe wie die DNS-Zugangsdaten weiter unten: die liegen in
`account.conf` und dienen nur dem Nachweis für Zertifikate (DNS-01). Der Zugang unter `/dns`
liegt verschlüsselt in `dns_zones` und legt Einträge an. Zwei Zugänge, zwei Zwecke, zwei Orte,
aber derselbe Code dahinter (`lib/dns/provider.ts`).

### Wildcards

Eine Wildcard ist eine Domain wie jede andere, nur mit `*.` davor — kein eigener
Typ, kein Schalter daneben. Sie steht in derselben Liste, in derselben ACL und im
selben Zertifikatsantrag, und alles, was über `domains` läuft (Suche, Sperrliste,
`toCreateInput`), läuft unverändert weiter.

**In der Konfiguration sind es zwei ACL-Zeilen mit demselben Namen**
(`hostAclLines`): eine mit `-i` für die exakten Domains, eine mit `-m end -i` für
die Wildcards. Zwei, weil `-i` je Zeile genau einen Vergleichsmodus hat; HAProxy
verodert gleichnamige ACLs. Der führende Punkt ist der Riegel und nicht Kosmetik:
`-m end -i .kunde.example` trifft `a.kunde.example`, aber weder `kunde.example` noch
`fremdekunde.example`. Die exakte Zeile steht zuerst, und das ist Bedingung fürs
Zurücklesen — eine andere Reihenfolge käme beim Speichern umsortiert heraus, und
die erste Domain benennt die PEM-Datei: aus einer geänderten Backend-IP würde ein
neuer Zertifikatsantrag. `aclCanonical` erzwingt beides.

**Die Reihenfolge im SERVICES-Teil bedeutet etwas.** Solange jede Domain exakt
ist, schließen die ACLs einander aus, und es gewinnt nicht die erste, sondern
die passende. Mit Wildcards gilt das nicht. Ein Eintrag `*.kunde.example`, danach
angelegt `app.kunde.example`: ein neuer Block am Ende landete darunter, seine Weiche käme nie zum Zug,
und `haproxy -c` sieht daran nichts Falsches — dieselbe Falle wie bei den Weichen
der Pfad-Regeln, nur zwischen Diensten statt innerhalb eines. Der Block hat
deshalb eine Invariante, die `insertServiceBlock` beim Einfügen herstellt: exakte
Blöcke zuerst, dann die Wildcards, unter den Wildcards das **engere** Muster
zuerst (längeres Suffix = engeres Muster). **Repariert wird nichts**: eine
vorgefundene Datei in falscher Reihenfolge wird gelesen und nicht umsortiert, aber
der verdeckte Eintrag trägt `shadowedBy` und die Karte sagt es. Ein Eintrag, der
dasteht, ein Zertifikat hat und trotzdem nicht antwortet, ist sonst nirgends
sichtbar.

**Die Sperre einer Wildcard trifft auch die genauen Domains darunter.** Sperren stehen im
Frontend und greifen vor jeder Weiche: ist `*.kunde.example` gesperrt, hält dieselbe Bedingung
(`-m end`) auch Besucher von `app.kunde.example` auf, obwohl das ein eigenes Ziel ist. An der
Datei ändert Strix daran nichts, denn oft ist es so gemeint. Es sagt es: das Ziel trägt
`lockedBy` (die Kennungen der sperrenden Ziele), steht in der Liste unter „Gesperrt" mit der
Marke „Über Wildcard gesperrt", und der Lauf, mit dem es dazu kommt, nennt es in einem Schritt
(`noteWildcardLocks`). Wer das nicht will, sperrt statt der Wildcard einzelne Domains. Dasselbe gilt für eine
Domain, die am Ziel der Wildcard einzeln gesperrt ist und später ein eigenes Ziel bekommt: die Regel bleibt am
ersten Ziel stehen und hält auch am neuen auf (`locksReaching`).

**Zwei Deckungsregeln, die nicht dieselbe sind.** `-m end` in der ACL trifft jede
Tiefe (`a.b.kunde.example` auch), ein Zertifikat `*.kunde.example` deckt genau **eine**
Ebene ab. Deshalb `domainCovers` (ACL-Semantik, `config.ts`) neben `certCovers`
(Zertifikatssemantik, `certs.ts`). Sie zusammenzulegen ergibt genau einen von zwei
Fehlern: entweder wird für einen Host kein Zertifikat beantragt, den es nicht
abdeckt (Warnung im Browser), oder bei jedem Anlegen eins, das schon da ist
(Kontingent bei Let's Encrypt). Wer eine tiefere Ebene braucht, legt sie als
eigenen Eintrag an — die Einfügereihenfolge sorgt dafür, dass er die Wildcard
schlägt.

**Die DNS-Zugangsdaten für Zertifikate stehen in `account.conf`, eingegeben werden sie
unter „Zertifikate", Reiter „Ausstellung".** HTTP-01 stellt keine Wildcard aus, das lässt
Let's Encrypt nicht zu; es braucht DNS-01 und damit Zugriff auf die Zone. Gelesen werden sie
bei jedem Antrag und jeder Erneuerung (`dnsAccess` in `lib/acme/dns-challenge.ts`). In
`account.conf` und nicht in der Datenbank, weil sie dort schon lagen, als acme.sh noch
ausstellte: so musste keine bestehende Installation etwas neu eingeben, und eine Kopie in der
Datenbank wäre eine zweite Quelle für ein Geheimnis, die niemand anfasst, wenn rotiert wird.
Der Token steht nie im Protokoll, und zurück kommt nur, welche Anbieter eingerichtet sind.

**Welcher Anbieter eingerichtet ist, wird abgeleitet und nicht hinterlegt**
(`configuredHooks`): eingerichtet ist, wessen Zugangsdaten vollständig dastehen. Die
Kennungen (`dns_cf`, `dns_aws`, `dns_nsupdate` und die übrigen in [`dns.md`](dns.md)) und das Wort „Hook"
im Code sind die von acme.sh, weil sie so in den Erneuerungseinträgen und in der API stehen.
Andere Anbieter, die jemand früher von Hand in acme.sh eingerichtet hat, gehen seit 0.9 nicht
mehr: der Antrag scheitert mit einer Meldung, die den Anbieter und die möglichen nennt.
Der gewählte Hook ist ein Parameter des **Vorgangs** und **nicht** Teil von
`CreateServiceInput`: er steht in keiner Zeile von `haproxy.cfg` und wäre dort ein
Feld, das `toCreateInput` erfinden müsste.

**`DNS_PROVIDERS` ist eine Allow-Liste.** Nicht der Wert ist die Einfallstelle,
sondern der
**Name**: er geht in einen regulären Ausdruck in einem Kommando, das als root
läuft. Der Wert
wird trotzdem geprüft, und zwar eng: er liegt als `KEY='wert'` in der Datei, die sich
auch eine ältere Fassung von Strix noch als Shell-Text einliest. Es sind dieselben
Anbieter wie im Bereich „DNS": ein weiterer ist ein Eintrag in `DNS_PROVIDERS` und einer in
`lib/dns/provider.ts`. Die Namen der Felder sind die von acme.sh, so gilt auch, was ein
übernommener Server mitbringt. `dnsAccess` liest sie allgemein zurück, nur RFC 2136 und Infoblox haben eigene Zeilen.
Bevor etwas abgelegt wird, zeigt Strix den Zugang dem Anbieter vor
(`lib/dns/access-check.ts`): lehnt er ab, bleibt stehen, was vorher galt. Antwortet er nicht,
wird gespeichert, und die Oberfläche sagt, dass er ungeprüft ist.

**Zwei Anbieter passen nicht in „je Feld eine `SAVED_`-Zeile"**, und beschreiben
deshalb selbst, was aus dem Formular wird (`build`, `validate`, `access` am
Eintrag in `DNS_PROVIDERS`). Ihre Felder zeigt `components/dns/CredentialFields.tsx`
(Text, Geheimnis, Auswahl, PEM), ihre Prüfung steht in `lib/dns/access.ts`, je
Feld so eng, wie die Stelle es verlangt, an der der Wert landet.

- **RFC 2136 (`dns_nsupdate`)**: Name, Verfahren und Geheimnis des TSIG-Schlüssels
  stehen in `/root/.acme.sh/strix-nsupdate.key` (Rechte 600, in der Form von
  `tsig-keygen`, zurückgelesen von `parseTsigKey`). In `account.conf` stehen
  `SAVED_NSUPDATE_SERVER`, `SAVED_NSUPDATE_SERVER_PORT` und `SAVED_NSUPDATE_KEY`
  mit dem Pfad der Datei. Die Zone zu einem Namen findet Strix, indem es den
  genannten Nameserver fragt. So gilt ein Schlüssel für jede Zone, die er ändern darf.
- **Infoblox (`dns_infoblox`)**: `Infoblox_Creds` (`benutzer:passwort`),
  `Infoblox_Server` und `Infoblox_View` stehen **ohne** `SAVED_` in `account.conf`
  (`plainNames`), so hat acme.sh sie angelegt. `SAVED_Infoblox_WAPI` hält die
  WAPI-Fassung fest. Sie gilt seit 0.9 auch für Zertifikate. Das Passwort darf alles
  außer Leerzeichen, Apostroph, Backslash und Umlauten, weil es als `'…'` in der
  Datei steht.
- **Dateien neben `account.conf`** (`credentialFiles`): ihr Inhalt geht über
  stdin wie der Token, geschrieben wird unter `umask 077` neben das Ziel und
  dann umbenannt. Beim Setzen entstehen sie vor der Zeile, die auf sie zeigt,
  beim Entfernen gehen sie nach ihr. Sie liegen im Volume der Zertifikate und damit
  in jeder Sicherung.
- **Die Zertifizierungsstelle der Appliance** (`Infoblox_CA`, wahlweise) liegt als
  `/root/.acme.sh/strix-trust/infoblox.pem` im Volume. Ihr vertraut Strix bei jeder
  Anfrage an die Appliance und an den ACME-Server (`lib/acme/http.ts`), zusätzlich zu
  den öffentlichen Stellen. `TRUST_SYNC` legt sie außerdem in den Bestand des
  Containers, nach dem Speichern und bei jedem Start (`ensureAcme`), weil ein neuer
  Container sie sonst nicht kennt.

`tests/haproxy/dns-credentials.test.ts` lässt eine echte Bash das Schreiben nachrechnen
(auch, dass ein Passwort mit `"`, `$`, `&`, `|` und `` ` `` unverändert ankommt),
`pnpm acme:verify` stellt mit diesen Zugangsdaten ein ganzes Zertifikat über BIND und Pebble
aus. Gegen eine echte Infoblox-Appliance lief nichts davon.

**Geschrieben wird synchron und nicht als abgekoppelter Lauf.** Jeder andere
Schreibvorgang am Reverse-Proxy dauert Minuten (Zertifikat, `haproxy -c`, Reload);
dieser fasst HAProxy gar nicht an. Eine Lauf-Zeile, eine Pille unten rechts und
ein Abgleich beim Start wären Apparat für einen Vorgang, der fertig ist, bevor die
Pille erscheint. Der Lock läuft trotzdem mit — nicht wegen HAProxy, sondern
weil zwei gleichzeitige Speichervorgänge dieselbe Datei lesen. Drei Dinge am
Kommando (`writeCredentialsCommand`) enden sonst **still** im Schaden, und
`tests/haproxy/dns-credentials.test.ts` lässt eine echte Bash sie nachrechnen: der
Wert geht über **stdin** und nie als Argument (sonst steht der Token in `ps`);
gelesen und geschrieben wird in **einem** Kommando (dazwischen
könnte sonst ein anderer in dieselbe Datei schreiben); und es ist `cat >` und nicht `mv`, damit der Zielinode und mit ihm die
600er-Rechte bleiben. Dazu die Falle von `grep -v`: Exit 1 heißt „keine Zeile
übrig" und ist der Normalfall, ein blindes `|| true` daneben verschluckte den
echten Fehler und ließe eine **leere** `account.conf` stehen.

**Der Rückabgleich ist nicht optional.** Zurückgegeben wird, was danach aus der Datei
zu lesen ist (`configuredHooks`), und nicht, was gerade geschickt wurde. Ein Token, der
ankommt, aber unter einem Namen steht, den niemand liest, wäre sonst ein grüner Haken ohne
Deckung und fiele erst beim ersten Wildcard-Antrag auf.

**Ohne Zugang zur Zone geht es über einen CNAME**, der einmal von Hand angelegt wird und
in eine angebundene Zone oder zu einem acme-dns-Server zeigt ([`dns.md`](dns.md), „Delegation").
Bis 1.0 gab es das bewusst nicht: zwei Wege zur selben Sache sind zwei, die man beim
Fehlersuchen auseinanderhalten muss. Bei vielen Anbietern gibt es aber gar keinen Zugang, und
die Prüfung sagt genau, was fehlt.

**Die Grenze, die daraus folgt und die man kennen muss:** `account.conf` hält je
Anbieter genau einen Zugang (`SAVED_CF_Token`). Zwei Tokens desselben Anbieters gehen also
nicht. Der zweite überschreibt den ersten, und die Erneuerung des ersten Zertifikats liefe
danach mit dem falschen Token, sichtbar erst zwei Monate später. Ein Token je Anbieter, der alle nötigen
Zonen abdeckt (bei Cloudflare ein Token über mehrere Zonen), ist deshalb keine
Bequemlichkeit, sondern die Bedingung. Für RFC 2136 heißt das: ein Nameserver
und ein Schlüssel für alle Zonen, für Infoblox: eine Appliance, ein Benutzer,
eine View. Der Bereich „DNS" kennt die Grenze nicht, dort trägt jede Zone
ihren eigenen Zugang.

**Ist genau ein Hook eingerichtet, steht er im Dialog vorausgewählt** und die
Auswahl trägt kein „Bitte wählen". Abgeleitet und nicht in den Zustand
geschrieben: die Hook-Liste kommt mit der Probe, und ein Wert, den ein
Effekt nachziehen müsste, stünde genau einen Render lang falsch da. Die Route
verlangt ihn in dem Fall auch nicht: fehlt `dnsHook`, nimmt sie den einen.

**Ein Wildcard-Zertifikat gehört nicht EINEM Dienst.** „Ein Zertifikat entsteht
und vergeht mit seinem Dienst" trägt hier nicht: `app.kunde.example` und
`api.kunde.example` sind zwei
Einträge auf einem Zertifikat, und genau dafür nimmt man Wildcards. Den ersten zu
löschen nähme dem zweiten das PEM weg, und auffallen würde es nicht beim
Löschen, sondern beim nächsten Start von HAProxy — dieselbe Sorte Fehler, wegen
der das PEM vor der Prüfung beiseitegelegt wird und nicht danach. Die Wahrheit
über die Zertifikate liegt deshalb da, wo auch die über die Konfiguration liegt:
auf der Platte (`lib/acme/store.ts`, keine Collection). Daraus folgt
beides von selbst — **ausgestellt wird nur, was noch nicht da ist**
(`findCertificateFor`, spart einen Lauf gegen das Kontingent und einen zweiten
Erneuerungseintrag auf überlappende Domains), und **abgeräumt wird nur, was kein
übrig bleibender Dienst mehr braucht** (`certificateUsers`, geprüft **vor** dem
Beiseitelegen). Im Zweifel bleibt das Zertifikat stehen: ein überzähliges kostet
einen Erneuerungseintrag, ein fehlendes nimmt eine fremde Domain offline.

**Ein neuer Antrag überschreibt kein geteiltes Zertifikat.** Eintrag und PEM heißen nach der
ersten Domain. Wer unter der Wildcard `example.org` samt `*.example.org` ein Ziel für
`example.org` und `example.net` anlegte, ersetzte sie früher durch eines für genau diese zwei,
und jedes Ziel darunter stand ohne da. Für welche Namen beantragt wird und wie das Ergebnis
heißt, entscheidet deshalb `certificateRequest` (`certs.ts`):

- Braucht noch jemand, was unter dem ersten Namen liegt, gibt die nächste freie Domain den
  Namen. Eine Wildcard zählt dabei als gebraucht, auch wenn noch kein Ziel darunter liegt.
- Fällt ein Name weg, den kein Ziel mehr trägt, muss das alte Zertifikat weg: seine Erneuerung
  scheiterte an diesem Namen. Was andere Ziele daran brauchen, kommt mit in den neuen Antrag.
- Namen unter einer Wildcard derselben Liste werden nicht mit beantragt, Let's Encrypt lehnt
  beide zusammen ab.
- Ein abgelaufenes Zertifikat gilt nicht als vorhanden, auch ein selbst ausgestelltes nicht.

**Ausgestellt heißt nicht ausgerollt.** Nimmt HAProxy ein frisches Zertifikat nicht an,
führt Strix eines, das in `/etc/haproxy/certs` nicht liegt. Als „vorhanden" gezählt, entstünde
das Ziel beim zweiten Versuch ohne PEM, und HAProxy lieferte ein fremdes aus. `issueAndDeploy`
rollt ein solches vorhandenes Zertifikat deshalb aus (`deployCertificate`), statt ein zweites zu
beantragen oder stillschweigend nichts zu tun. Einträge ohne Ausstellungsdatum zählt
`findCertificateFor` nicht: der Eintrag entsteht schon beim Antrag (`rememberRequest`), damit
sich ein gescheiterter wiederholen lässt.

**Eingesetzt wird mit Rückweg** (`installCertificates`): Kette und Schlüssel gehen in eine
Zwischendatei neben dem Verzeichnis und werden dann umbenannt, HAProxy sieht also nie eine
halbe Datei. Danach `haproxy -c` und Neuladen. Scheitert eins davon, liegt wieder die vorige
Datei da. Die tägliche Erneuerung nimmt denselben Weg für alle Zertifikate zusammen, mit einem
Neuladen (`deployRenewed`).

**Der PEM-Name ist die Hauptdomain** (`pemFileName`), bei einer Wildcard mit einem
Unterstrich statt des Sterns: ein Stern im Dateinamen ist in jedem Shell-Muster ein Zeichen zu
viel.

**Der Healthcheck verträgt keine Wildcard als Hauptdomain, solange kein eigener Host
gesetzt ist — und das ist eine Bedingung, keine Meldung.** Er schickt `hdr Host <domains[0]>`, und `*.kunde.example`
ist als Host-Header kein gültiger Name: das Ziel antwortete mit 404, und HAProxy
nähme ein funktionierendes Backend aus dem Betrieb. Dieselbe Überlegung, aus der
eine Pfad-Regel gar kein `option httpchk` bekommt.

Ein Fehler aus `validateCreateInput` („stell eine echte Domain an den Anfang
oder schalte den Healthcheck ab") wäre eine Aufforderung, genau das zu tun, was
das Formular auch selbst kann, und er stünde im Weg, während jemand tippt.
Stattdessen `healthcheckPossible`: der Schalter geht aus und wird
gesperrt, mit dem Grund daneben — sichtbar und nicht still —, und
`readServiceInput` zieht ihn beim Normalisieren ebenfalls zurück, damit Formular
und Route dieselbe Eingabe gleich behandeln. Der Zustand des Schalters bleibt dabei
erhalten: wer die Hauptdomain wieder auf eine echte ändert, findet ihn so vor, wie
er ihn gesetzt hat. Eine leere Domainliste heißt „nichts spricht dagegen" und nicht
„unmöglich", sonst stünde der Schalter beim Öffnen des Dialogs gesperrt da.

**Eine Adresse unter der eigenen Wildcard lässt sich einzeln sperren.** „Gehört
zum Eintrag" heißt bei `*.kunde.example` mehr als „steht in der Liste"
(`ownsDomain`) — ein Dienst auf der Wildcard bedient `intern.kunde.example`, und genau
die zu sperren ist ein Anwendungsfall. Eine Prüfung „alle Domains
gesperrt" über die **Länge** beider Listen wäre deshalb falsch: `domains: ['*.kunde.example']` und
`lockedDomains: ['intern.kunde.example']` sind beide einelementig und meinen das
Gegenteil voneinander — über die Länge gegangen wäre der ganze Dienst gesperrt
statt einer einzigen Adresse. `locksEveryDomain` vergleicht die Mengen.

### Interne Installation: DNS-01 für jedes Zertifikat

Eine Installation ist entweder **öffentlich** oder **intern** (`exposure` in den
Einstellungen, gewählt in der Einrichtung, umschaltbar unter „Zertifikate, Ausstellung").
Intern heißt: Let's Encrypt erreicht den Server nicht. HTTP-01 scheiterte dort
bei jeder Domain, und jeder Fehlversuch zählt gegen das Kontingent. Also geht
dort **jedes** Zertifikat über DNS-01, nicht nur die Wildcard.

- **Die Regel steht an einer Stelle** (`lib/haproxy/challenge.ts`,
  `planChallenge`): DNS-01, wenn eine Wildcard dabei ist **oder** die
  Installation intern ist und kein eigener ACME-Server Strix über Port 80
  erreicht, sonst HTTP-01; bei „nur hochladen" nie ein Antrag. Sie ist rein, und
  `tests/haproxy/challenge.test.ts` rechnet jede Kombination aus Art, Wildcard,
  HTTP-Schalter, Herkunft und Zahl der Hooks nach.
- **Was die Regel braucht, ist ein Wert** (`ChallengeChoice`: Art, Hook,
  Herkunft der Zertifikate, ACME-Server, HTTP-Schalter). Die Routen bauen ihn mit
  `challengeFor(settings, dnsHook)` aus den Einstellungen; der HTTP-Schalter
  zählt dort nur mit eigenem Server (`challengeChoice`), damit ein Schalter, der
  von früher noch an steht, Let's Encrypt nicht für erreichbar erklärt.
- **`provision.ts` liest die Einstellungen nicht.** Die Art kommt als Parameter
  des Vorgangs herein (`ChallengeChoice`: `exposure` und der gewählte Hook),
  aufgelöst in den Routen, weitergereicht vom Runner. Mitten in einem Vorgang,
  der HAProxy schreibt, wird keine Datenbank gefragt, und die Regel bleibt ohne
  sie prüfbar. Der Runner hat dafür **keine Vorgabe**: ein Lauf, der ein
  Zertifikat ausstellen kann und die Angabe nicht trägt, scheitert, statt auf
  einer internen Installation still HTTP-01 zu versuchen.
- **Der Hook ergibt sich, wenn es nur einen gibt.** Ist genau einer
  eingerichtet, wird er genommen, ohne dass der Aufrufer ihn nennt. Sind es
  mehrere, muss er gewählt sein: welcher Anbieter die Zone führt, lässt sich
  nicht raten. Ein genannter Hook, der nicht eingerichtet ist, wird abgelehnt,
  auch wenn genau ein anderer da wäre. Das gilt für Wildcards genauso, und für
  `/api/internal/haproxy/services` wie für die Oberfläche.
- **Steht für jeden Namen ein CNAME bereit**, ist der Hook `dns_delegation`, egal was
  eingerichtet oder gewählt ist. Fehlt er für einen und gibt es keinen Anbieter, nennt die
  Vorabprüfung den Namen.
- **Ohne Hook sagt die Vorabprüfung, was fehlt**: bei einer internen
  Installation, dass sie intern ist und unter Reverse-Proxy, Einstellungen die
  DNS-Zugangsdaten fehlen, und welche Wege ohne sie bleiben (eigener
  ACME-Server über Port 80, hochgeladenes Zertifikat). Eine Meldung über
  Wildcards wäre dort falsch.
- **Erst wenn kein Antrag ginge, wird nachgesehen, ob schon eins daliegt**
  (`assertIssuable`). Eine Wildcard von früher oder ein hochgeladenes
  Zertifikat ist dann der Unterschied zwischen „geht" und „geht nicht". Vorher
  nachzusehen läse in jeder Vorabprüfung jedes Zertifikat, und
  `issueAndDeploy` sieht vor dem Antrag ohnehin nach. Der Dialog weiß es aus
  `presentCertificates` (die Domains jeder gültigen PEM-Datei,
  `readPemCoverage`) und verlangt dann keinen Hook.
- **Das Formular zeigt die Auswahl nur, wenn es etwas zu wählen gibt.** Ohne
  Wildcard steht in einer internen Installation ein Satz („das Zertifikat wird
  über DNS ausgestellt") und die Auswahl erst ab zwei Hooks. Sonst ginge sie bei
  jedem Ziel auf und zeigte immer denselben Eintrag. Was das Formular nicht
  zeigt, schickt es nicht: ohne Auswahl bleibt `dnsHook` leer, und die Route
  nimmt den einen Hook selbst. Die Art kennt das Formular aus
  `/api/haproxy/services` (`exposure` je Proxy).
- **Die Erneuerung bleibt unberührt.** Der Weg steht je Zertifikat in
  dessen Erneuerungseintrag. Wer die Art umstellt, ändert nur
  künftige Anträge: ein über HTTP-01 ausgestelltes Zertifikat wird weiter über
  HTTP-01 erneuert. Das steht auch neben dem Schalter.
- **Auch HTTP-01 wartet auf das DNS** (`awaitNames` in `lib/acme/http-challenge.ts`). Legt Strix den Eintrag einer
  neuen Domain selbst an, steht er nicht sofort überall, und die Zertifizierungsstelle antwortete sonst mit
  „NXDOMAIN“. Beantragt wird, wenn die Nameserver der Zone ihn zeigen, höchstens anderthalb Minuten später. War er
  eben erst da und fehlt der Zertifizierungsstelle trotzdem, gibt es nach einer Minute genau einen zweiten Versuch.
- **Bei einem eigenen Nameserver und bei Infoblox wartet Strix, statt
  nachzusehen.** Nach dem Setzen des TXT-Eintrags fragt Strix sonst jeden
  Nameserver der Zone, bis alle ihn zeigen (siehe „Der ACME-Client"). Eine Zone im
  eigenen Netz ist so oft nicht zu finden. Für Hooks mit `fixedWait`
  (`dns_nsupdate`, `dns_infoblox`) gibt `planChallenge` deshalb eine Wartezeit
  mit (`wait`). Der Wert ist eine Einstellung (`Settings.dnsWait`, 5 bis 900,
  Vorgabe 30), einzustellen bei den DNS-Zugangsdaten, sobald einer der beiden Hooks
  eingerichtet ist (`components/reverse-proxy/DnsWaitSetting.tsx`), und über
  `PATCH /settings`. Wer weitere Nameserver hat, die die Zone erst nachladen,
  erhöht ihn. Er steht als `Le_DNSSleep` im Erneuerungseintrag des Zertifikats:
  die Erneuerung wartet so lange, wie beim Ausstellen galt.

**Hetzner ist `dns_hetznercloud`** mit `HETZNER_TOKEN` (ein Token aus der
Hetzner-Konsole, Lesen und Schreiben). Die frühere DNS-Konsole mit `dns_hetzner` gibt es
nicht mehr. Neben dem Token können weitere `SAVED_*`-Zeilen von acme.sh stehen (API-Adresse,
TTL). Beim Entfernen gehen sie mit (`alsoSaved`).

### Der ACME-Client: `lib/acme/`

Bis 0.8 stellte acme.sh aus. Ein Shell-Skript, das sich selbst Kommandos merkt und seine
Ausgabe als Text liefert, brauchte je Eigenheit eine Umgehung, und eine neue Fassung davon
konnte das Ausstellen über Nacht kaputt machen. Seit 0.9 spricht Strix ACME (RFC 8555) selbst.

| Datei | Was |
|---|---|
| `index.ts` | Einrichten, Konto anmelden, ausstellen. Der Einstieg für alles andere |
| `client.ts` | Das Protokoll: signierte Anfragen, Konto, Antrag, Prüfungen, External Account Binding |
| `csr.ts` | Der Zertifikatsantrag als DER |
| `http.ts` | Die Anfragen, mit den eigenen Zertifizierungsstellen |
| `http-challenge.ts` | HTTP-01: lauscht nur während einer Prüfung auf `127.0.0.1:8888`, dorthin leitet HAProxy |
| `dns-challenge.ts` | DNS-01: TXT-Eintrag setzen, warten, entfernen, über die Anbieter aus `lib/dns/` oder am Ziel eines CNAMEs (`lib/dns/delegation.ts`) |
| `store.ts` | Konten, Schlüssel und Zertifikate auf der Platte |
| `renew.ts` | Die tägliche Erneuerung |

- **Das Ablageformat ist das von acme.sh geblieben**, im Ordner `/root/.acme.sh`: je
  Zertifikat ein Ordner (`<domain>_ecc`, bei RSA ohne Endung) mit Schlüssel, Kette und
  `<domain>.conf` mit `Le_…`-Zeilen, je Zertifizierungsstelle ein Konto unter `ca/`, dazu
  `account.conf`. So braucht eine bestehende Installation keinen Umzug, wer auf eine ältere
  Fassung zurückgeht, findet alles vor, und Sicherung und Abgleich tragen dieselben Dateien.
  Der Pfad bleibt, weil das Compose-File auf dem Server steht und nicht im Abbild: dort ist
  das Volume eingehängt.
- **Außer bei eigenen Nameservern fragt Strix die Nameserver der Zone**, jeden einzeln, bis alle
  den TXT-Eintrag zeigen, höchstens fünf Minuten, bei INWX sechs, bei netcup und IONOS 15
  (`visibleLimitMs` in `PROVIDER_RULES`). Wer auf einen Lauf mit Zertifikat wartet, nimmt
  `CERTIFICATE_RUN_MS`: das längste davon und fünf Minuten für den Rest. Die Zertifizierungsstelle fragt dieselben,
  und sieht einer den Eintrag noch nicht, ist die Prüfung gescheitert und nicht vertagt. Wer
  dreimal nicht antwortet, zählt nicht. Ist keiner zu fragen (Port 53 gesperrt), wartet Strix
  60 Sekunden.
- **Ein Antrag nach dem anderen**, über alle Bündel von Next hinweg: zwei für dieselbe Domain
  nähmen sich gegenseitig den TXT-Eintrag weg.
- **Der Schlüssel ist P-384 und entsteht bei jeder Ausstellung neu.** Was als RSA angelegt
  wurde, bleibt RSA.
- **Kennt der Server das gemerkte Konto nicht mehr**, meldet Strix sich mit demselben
  Schlüssel neu an und stellt den Antrag noch einmal.
- **Erneuert wird nach zwei Dritteln der Laufzeit**, täglich um 03:17, mit denselben Domains,
  beim selben Server, auf demselben Weg. Ein Fehler hält die übrigen nicht auf. Bei 90 Tagen
  Laufzeit bleiben 30, an denen es jeden Tag wieder versucht wird. Nahm HAProxy ein erneuertes
  Zertifikat nicht an, versucht der nächste Lauf nur das Einsetzen, bei kurz gültigen der
  stündliche. Lehnt HAProxy mehrere zusammen ab, setzt Strix jedes einzeln ein: ein kaputtes
  hält die übrigen nicht auf. Auf einem Folgeknoten
  erneuert niemand, dort kommen die Zertifikate mit dem Abgleich.
- **Zehn Minuten nach dem Start läuft derselbe Durchgang noch einmal**: ein Server, der nachts
  aus ist, erreicht 03:17 nie. Was höchstens vier Tage gilt (ein eigener ACME-Server stellt oft
  für 24 Stunden aus), wird stündlich geprüft.
- **Scheitert eine Erneuerung und trägt das Zertifikat zusätzliche Namen, die kein Ziel mehr
  nennt**, folgt ein zweiter Versuch ohne sie.
- **Ein TXT-Eintrag, den ein abgebrochener Versuch stehen ließ, gilt weiter** und wird danach
  entfernt. Die Zertifizierungsstelle verlangt für denselben Antrag wieder denselben Wert.
- **`node:https` und nicht `fetch`**, weil nur dort je Anfrage eine eigene
  Zertifizierungsstelle gelten kann. `HTTPS_PROXY` und `NO_PROXY` gelten trotzdem
  ([`betrieb.md`](betrieb.md), „Durch einen Proxy").

**Geprüft** gegen Pebble, BIND und acme-dns mit `pnpm acme:verify` (Docker): HTTP-01, DNS-01 mit
Wildcard, CNAME in eine angebundene Zone und zu acme-dns, RSA, ein vergessenes Konto und
External Account Binding. Ohne Docker prüfen
`tests/acme/` das Lesen und Schreiben der Dateien und die Erneuerung.

### Ein Zertifikat ohne Ziel

`issueCertificate` (`provision.ts`) stellt ein Zertifikat aus, ohne dass ein
Ziel dazu entsteht. Der Fall ist die Wildcard aus der Einrichtung:
`example.org` samt `*.example.org` wird einmal ausgestellt, und jedes Ziel
darunter findet es danach vor (`findCertificateFor`), statt ein eigenes zu
beantragen.

- **Derselbe Antrag, dasselbe Ausrollen.** Es ist `issueAndDeploy`, wie beim
  Anlegen eines Ziels, nur ohne die Konfiguration: `haproxy.cfg` nennt kein
  einzelnes Zertifikat, HAProxy lädt das Verzeichnis. Auch hier wird erst nachgesehen und nur beantragt, was fehlt.
- **Ein abgekoppelter Lauf wie die anderen** (`action: 'certificate'`), mit
  Vorabprüfung (`precheckCertificate`), Schritten und einer Zeile in der
  Historie. In `serviceId` steht die Hauptdomain, in `domains` alle.
- **Die Basis steht vorn, die Wildcard dahinter.** Die erste Domain benennt
  Erneuerungseintrag und PEM-Datei, und `example.org.pem` ist der Name, den man
  beim Nachsehen erwartet.
- **Abgeräumt wird es wie jedes andere:** es bleibt, solange ein Ziel es
  braucht (`certificateUsers`). Braucht es keines, steht es auf der
  Zertifikatsseite mit leerer Spalte „Benutzt von" und lässt sich dort löschen
  (siehe „Die Zertifikatsseite").
- Eine eigene Route dafür gibt es nicht. Aufgerufen wird es aus der Einrichtung
  (`lib/setup/run.ts`).

### Hochgeladene Zertifikate: `lib/haproxy/cert-upload.ts`

Nicht jede Installation kann über ACME ausstellen: eine interne ohne
DNS-Anbieter mit API erreicht Let's Encrypt weder über HTTP noch über DNS, und
manche Netze haben eine eigene CA ohne ACME. Dann bringt der Betreiber das
Zertifikat mit, auf der Zertifikatsseite (`POST /api/haproxy/certificates`) oder
im letzten Schritt des Assistenten.

- **Die Platte ist die Wahrheit, auch hier.** Ein hochgeladenes Zertifikat ist
  eine PEM-Datei in `/etc/haproxy/certs`, die Strix nicht ausgestellt hat
  (`uploadedCertificates`: alles außer dem Platzhalter und den Dateien, die
  `pemFileName` für ein ausgestelltes Zertifikat ergibt). Keine
  Collection, aus demselben Grund wie bei `haproxy.cfg`. Die Folge: eine Datei,
  die jemand von Hand dorthin gelegt hat, zählt als hochgeladen. Sie verhält sich
  genauso (niemand erneuert sie, ersetzt und entfernt wird sie auf der Seite),
  und eine eigene Markierung wäre eine zweite Quelle.
- **Gelesen wird je Datei nur das erste Zertifikat** (`certListingCommand`,
  `awk` hört nach dem ersten Block auf). Der Schlüssel verlässt die Datei beim
  Auflisten nie.
- **Geprüft wird vor dem Schreiben, mit node:crypto** (`inspectUpload`):
  lesbar, nicht verschlüsselt (HAProxy fragt nach keinem Passwort), Schlüssel
  passt (`checkPrivateKey`), das Zertifikat davor hat das der Domain ausgestellt
  (`checkIssued`), gültig ab jetzt und nicht abgelaufen, Namen aus den SANs
  (der CN nur ohne SANs). Erst nach dem Neuladen zu merken, dass der Schlüssel
  nicht passt, hieße ein `haproxy -c`, das an der ganzen Konfiguration
  scheitert statt an diesem Zertifikat. Geschrieben wird eine normalisierte
  Datei: Zertifikat, Kette, Schlüssel als PKCS#8. Das Zertifikat zum Schlüssel
  kommt nach vorn, HAProxy liest das erste als das der Domain. Der Schlüssel darf
  auch im Feld des Zertifikats stehen (eine fertige PEM-Datei für HAProxy).
- **Der Name folgt `pemFileName`**: die Hauptdomain (der CN, wenn er unter den
  SANs ist, sonst der erste SAN), der Stern wird zum Unterstrich.
- **Synchron und ohne Lauf** (`uploadCertificate`, `removeUploadedCertificate`).
  Es wird nichts beantragt, der Vorgang dauert Sekunden. Der eigentliche Grund
  ist der Schlüssel: ein Lauf trägt seine Angaben in `haproxy_runs`, bis er
  startet; der Schlüssel stünde in der Datenbank. So geht er aus der Anfrage
  über stdin in die Datei (`withStdin`, `umask 077`, danach `chmod 600`) und
  nirgends sonst hin. Im Protokoll stehen Datei, Domains, Ablauf und
  Aussteller.
- **Dieselben Riegel wie an `haproxy.cfg`**: der Lock, die bisherige Datei als
  Rückweg, `haproxy -c` vor dem Neuladen, und scheitert eins davon, kommt der
  alte Stand zurück. **Die Zwischendateien liegen in `/etc/haproxy`, nicht in
  `/etc/haproxy/certs`**: HAProxy lädt das Verzeichnis als Ganzes, jede Datei
  darin wäre beim nächsten Neuladen ein Zertifikat. Scheitert auch der
  Rückweg, bleiben die Sicherungen (`strix-upload*.strix-previous`) liegen.
- **Ersetzen nur ausdrücklich** (`replace`: der Dateiname der Zeile). Eine
  vorhandene Datei gleichen Namens wird sonst nicht überschrieben. Was die
  bisherige Datei für ein Ziel abgedeckt hat, muss das neue abdecken oder ein
  anderes Zertifikat (`strandedServices`), sonst stünde das Ziel nach dem
  Neuladen mit dem Platzhalter da. Abgelehnt wird auch ein Upload unter dem
  Namen eines selbst ausgestellten Zertifikats: die nächste Erneuerung schriebe darüber.
- **Entfernen nur, wenn kein Ziel es braucht**, und „brauchen" heißt: eine
  Domain eines Ziels deckte danach kein anderes Zertifikat ab. Strenger als
  `certificateUsers`, weil es hier um einen Klick auf der Seite geht und nicht
  um das Ende eines Dienstes.
- **Ein Ziel nimmt sein hochgeladenes Zertifikat nicht mit.** `deleteService`
  und der Wechsel der Hauptdomain in `updateService` lassen eine hochgeladene
  Datei stehen und sagen es im Lauf. Vorher wurde eine PEM-Datei ohne Erneuerungseintrag
  beim Löschen gelöscht: bei einem hochgeladenen Zertifikat wäre das ein
  Verlust, den niemand von selbst wiederherstellt.
- **`findCertificateFor` sieht nur gültige** (`uploadedCoverage`). Ein
  abgelaufenes hochgeladenes Zertifikat deckt nichts ab, sonst beantragte Strix
  für die Domain nie wieder eins. Beantragt Strix dann eins mit derselben
  Hauptdomain, ersetzt es die hochgeladene Datei; der Lauf
  sagt das.
- **Erinnerung vor dem Ablauf**: das Ereignis `certificate_expiring` meldet ein
  hochgeladenes Zertifikat schon 30 Tage vorher (`UPLOAD_WARN_DAYS`, ACME: 14),
  weil ein neues erst bei der CA beantragt werden muss. Übersicht und Seite
  zeigen es ebenso.

**„Nur hochladen" als Art der Installation** (`certificateSource: 'upload'`,
unter „Zertifikate, Ausstellung" oder im Assistenten): Strix beantragt dann nie selbst.
`planChallenge` sagt für jede Domain „erst hochladen", und weil
`assertIssuable` vorher nachsieht, geht ein Ziel genau dann, wenn ein
vorhandenes Zertifikat es abdeckt. Der Dialog sagt das vor dem Speichern, mit
dem Weg zur Zertifikatsseite. Was schon ausgestellt ist, wird weiter erneuert:
die Erneuerung fragt diese Einstellung nicht.

### Hinterlegte Zertifizierungsstellen: `lib/haproxy/backend-ca.ts`

Ein Ziel im eigenen Netz trägt meist ein Zertifikat aus einer internen CA. Die
CAs des Systems kennen sie nicht, also blieb für solche Ziele nur „HTTPS ohne
Prüfung". Auf der Zertifikatsseite, Reiter „Zertifizierungsstellen"
(`?bereich=zertifizierungsstellen`), hinterlegt der Betreiber das Zertifikat
der CA unter einem Namen, und ein Ziel wählt sie unter „HTTPS, Zertifikat
prüfen" bei „Geprüft gegen" aus (`backendTls: 'ca:<name>'`, siehe „Ziele, die
HTTPS sprechen"). Nennt das Zertifikat des Ziels nur dessen internen Namen,
kommt der in das Feld „Name im Zertifikat" darunter (`backendVerifyHost`). Das ist die andere Richtung als alles Übrige auf der Seite:
dort stehen Zertifikate, die HAProxy Besuchern ausliefert, hier
Vertrauensanker, gegen die es selbst prüft. Dieselbe Stelle taugt auch für die
Client-Zertifikate der Besucher, mit einer Sperrliste daneben (siehe
„Client-Zertifikate“).

- **Die Platte ist die Wahrheit, auch hier.** Eine Zertifizierungsstelle ist
  eine Datei `/etc/haproxy/strix-ca/<name>.pem`. Keine Collection, aus demselben
  Grund wie bei den hochgeladenen Zertifikaten. Der Ordner liegt unter
  `/etc/haproxy`, weil HAProxy nur den sieht. Eine Datei, die jemand von Hand
  dorthin legt, zählt genauso; eine, deren Name keiner ist, den Strix vergibt,
  wird nicht gezeigt und nicht angefasst (`listedCas`).
- **Der Name ist eine feste Kennung.** Kleinbuchstaben, Ziffern, Bindestriche,
  höchstens 40 Zeichen (`isValidCaName`). Eng, weil er Dateiname wird und als
  Wort in jeder server-Zeile steht, die ihn benutzt: kein Punkt, kein
  Schrägstrich, kein Leerzeichen. Umbenennen gibt es nicht, es hieße, jede
  Zeile umzuschreiben, die ihn nennt.
- **In der Datei stehen nur Zertifikate.** `inspectCaUpload` lehnt einen
  privaten Schlüssel ab, bevor etwas auf die Platte geht: der Schlüssel einer
  CA gehört nicht auf einen Reverse-Proxy. Deshalb darf die Liste den ganzen
  Inhalt lesen (`caListingCommand`, anders als `certListingCommand`, das nach
  dem ersten Zertifikat aufhört), die Datei hat die Rechte 644, und die API
  darf hochladen (siehe unten).
- **Geprüft wird vor dem Schreiben, mit node:crypto.** Lesbares PEM, ein
  Zertifikat oder ein Bündel (Root und Zwischenstellen hintereinander, die
  Reihenfolge ist HAProxy gleich), höchstens 300 KB. Abgelehnt wird, womit
  HAProxy nichts erfolgreich prüfen könnte:
  - **ein abgelaufenes Zertifikat**, auch eines unter mehreren im Bündel, mit
    seinem Namen in der Meldung. Der früheste Ablauf ist der der ganzen Datei
    (`earliest`), die Liste zeigte die Stelle sonst ab dem ersten Tag als
    abgelaufen und die Erinnerung käme täglich.
  - **das Zertifikat eines Servers, das eine CA ausgestellt hat** (weder CA
    noch selbst signiert): OpenSSL vertraut ihm nicht als Anker. Die Meldung
    nennt die Stelle, deren Zertifikat stattdessen gebraucht wird.
  - Ein **selbst signiertes Zertifikat eines Servers** (CA:FALSE, wie eine
    Appliance es mitbringt) geht dagegen, mit einem Hinweis: HAProxy nimmt
    dann genau dieses Zertifikat an. `pnpm haproxy:verify-tls` zeigt das.
  - Eine **selbst signierte Root der Fassung 1** hat keine Erweiterungen, also
    kein `CA:TRUE`. Sie gilt trotzdem als CA, wie bei OpenSSL
    (`X509_check_ca`). `X509Certificate` nennt die Fassung nicht, `isVersion1`
    liest sie aus dem DER.
  Geschrieben wird eine normalisierte Datei: jedes Zertifikat einmal, als PEM,
  ohne den Text drumherum.
- **Synchron und ohne Lauf**, wie die hochgeladenen Zertifikate
  (`uploadBackendCa`, `removeBackendCa` in `provision.ts`): es wird nichts
  beantragt. Dieselben Riegel: der Lock, die bisherige Datei als Rückweg
  (`strix-ca.pem.strix-previous`, **neben** dem Ordner: was darin liegt und
  `.pem` heißt, ist eine Zertifizierungsstelle), `haproxy -c` vor dem Neuladen.
- **Neu geladen wird nur, wenn `haproxy.cfg` die Datei nennt** (`caReferenced`).
  HAProxy liest eine `ca-file` beim Laden der Konfiguration. Eine neue, die noch
  kein Ziel benutzt, ändert nichts an dem, was läuft. Wird eine benutzte
  ersetzt, lädt HAProxy neu, und Ziele, deren Zertifikat die neue Datei nicht
  bestätigt, antworten danach mit 503: der Dialog sagt das vor dem Klick und
  nennt die Ziele.
- **Ersetzen nur ausdrücklich** (`replace: true`). Ein vergebener Name wird
  sonst nicht überschrieben (409): wer unter ihm eine andere CA ablegt,
  ändert, wem die Ziele vertrauen, die ihn nennen.
- **Entfernen nur, wenn `haproxy.cfg` die Datei nirgends nennt**, geprüft im
  Lock und am Text der Datei, nicht an der Liste der Ziele. Mit einer
  `ca-file`, die fehlt, lädt HAProxy die **ganze** Konfiguration nicht mehr
  („unable to load CA file", geprüft von `pnpm haproxy:verify-tls`), und das
  fiele beim nächsten Neuladen auf, nicht heute. Deshalb zählt auch eine Zeile
  von Hand, die die Datei nennt. Kommentare zählen nicht.
- **Ein Ziel, das eine Stelle nennt, die nicht hinterlegt ist, wird vor dem
  Lauf abgelehnt** (`assertCasPresent`, 409 mit dem Weg zum Hinterlegen) und im
  Lauf unter dem Lock noch einmal: dazwischen kann sie jemand entfernt haben.
  `validateCreateInput` prüft nur die Form des Namens, es sieht die Platte nicht.
- **„Benutzt von"** sind die Ziele, die im Backend, in einer Pfad-Regel oder bei
  ihren Besuchern gegen die Stelle prüfen (`caUsers`), mit Link zum Bearbeiten wie bei den
  Zertifikaten. Der Knopf zum Entfernen steht nur an einer unbenutzten.
- **Der Fingerabdruck steht ganz da** (SHA-256 je Zertifikat der Datei). Er
  beantwortet die Frage, um die es bei einer Root geht: ist es die richtige.
  Im Protokoll (`haproxy_ca_uploaded`, `haproxy_ca_removed`) stehen Name,
  Inhaber, Ablauf und Fingerabdruck, nie der Inhalt.
- **Erinnerung vor dem Ablauf**: das Ereignis `backend_ca_expiring` meldet eine
  Stelle 30 Tage vorher (`CA_WARN_DAYS`), aber nur, wenn ein Ziel sie benutzt.
  Eine Datei, gegen die niemand prüft, lässt nichts ausfallen. Die Liste
  markiert den Ablauf in jedem Fall.
- **API und MCP** (`lib/haproxy/ca-actions.ts`, `/api/internal/haproxy/certificate-authorities`,
  `list_certificate_authorities`, `upload_certificate_authority`,
  `delete_certificate_authority`): dieselben Funktionen wie die Seite. Hochladen
  geht hier, anders als bei den Zertifikaten der Domains. In der Datei steht
  kein Geheimnis, und ein Key kann ein Ziel ohnehin auf „nicht prüfen"
  stellen: eine Zertifizierungsstelle zu hinterlegen gibt ihm nichts, was er
  nicht hatte. Der Fall dafür ist ein Skript, das eine interne Root auf
  mehrere Installationen verteilt.
- **Die Sicherung nimmt sie mit**: sie liegt unter `/etc/haproxy`.
- Die Namen der hinterlegten Stellen stehen in der Antwort von
  `/api/haproxy/services` (`backendCas`), neben `presentCertificates`: der
  Dialog eines Ziels braucht sie für die Auswahl und fragt nicht selbst.

### Ein eigener ACME-Server: `lib/acme-server.ts`, `lib/certificate-settings.ts`

Für die ganze Installation, nicht je Ziel: eine Directory-URL (etwa step-ca im
eigenen Netz), wahlweise mit External Account Binding, und der Schalter „Dieser
ACME-Server erreicht Strix über HTTP (Port 80)". Eingestellt unter „Zertifikate, Ausstellung"
oder im Assistenten (`PUT /api/settings/certificates`, `/api/setup/certificates`).

- **Der Server geht als Wert in jeden Antrag** (`ChallengeChoice.acmeServer`).
  `acmeServer()` in `lib/acme/index.ts` ist nur noch die Vorgabe
  (`STRIX_ACME_SERVER`, sonst Let's Encrypt); die Einstellung steht davor
  (`effectiveAcmeServer`). `provision.ts` liest die Einstellungen weiter nicht.
- **Die Adresse ist eng geprüft** (`validateAcmeDirectory`): nur `https://`,
  nur `[A-Za-z0-9._~:/-]`. Sie steht als `Le_API='…'` im Erneuerungseintrag jedes
  Zertifikats, und den liest eine ältere Fassung von Strix nach einem Rückschritt
  noch als Shell-Text.
- **Gespeichert wird erst, wenn Strix ein Konto bei ihm hat**
  (`registerAcmeAccount`). Eine falsche Adresse, ein Zertifikat des Servers, dem
  Strix nicht vertraut, oder ein abgelehnter EAB-Schlüssel fallen beim
  Speichern auf und nicht beim ersten Ziel in einem Lauf. Das ist der
  Rückabgleich dieser Einstellung.
- **EAB: der HMAC-Schlüssel wird nirgends abgelegt.** Gebraucht werden Key-ID und
  Schlüssel genau einmal, bei der Anmeldung. Danach reicht der Schlüssel des Kontos.
  In der Datenbank, im Protokoll und auf der Platte steht der HMAC-Schlüssel nicht,
  zurück an den Browser geht nichts.
- **Der HTTP-Schalter** gilt nur mit eigenem Server und nur intern: öffentlich
  ist HTTP-01 ohnehin der Weg. Typisch ist eine CA im selben Netz, die Strix über
  Port 80 erreicht wie Let's Encrypt einen öffentlichen Server. Wildcards gehen
  auch dann nur über DNS-01 (RFC 8555).
- **Ein Wechsel ändert nur künftige Anträge.** Der Server steht je Zertifikat
  im Erneuerungseintrag (`Le_API`), und erneuert wird dort, auch wenn die
  Einstellung längst auf einen anderen zeigt. Wer alle Zertifikate beim neuen
  Server will, muss sie neu ausstellen lassen; einen Knopf dafür gibt es nicht.
  Sonst laufen die alten beim bisherigen Server weiter, solange er erreichbar
  ist. Ist der alte Server weg, scheitert deren Erneuerung, und
  das Ereignis `certificate_renewal_failed` meldet es. Das steht auch auf der
  Seite „Zertifikate", Reiter „Ausstellung", neben dem Schalter.
- **Vertrauen in die eigene CA**: den ACME-Server prüft Strix gegen die öffentlichen
  Stellen, den Bestand des Containers und den Ordner `strix-trust` neben den
  Zertifikaten (`lib/acme/http.ts`). Eine CA, deren Wurzel dort fehlt, scheitert bei
  der Anmeldung. Ein Feld dafür gibt es beim ACME-Server nicht. Die CA, die bei den
  Zugangsdaten von Infoblox hinterlegt wird, liegt allerdings in diesem Ordner:
  stammt der ACME-Server von derselben Stelle, vertraut Strix ihm damit auch.

### Die Zertifikatsseite: `/reverse-proxy/zertifikate`

**Zwei Reiter** (`AreaTabs`): „Zertifikate" und „Zertifizierungsstellen"
(`?bereich=zertifizierungsstellen`, `CertificateAuthoritiesPanel`, siehe
„Hinterlegte Zertifizierungsstellen"). Der zweite lädt selbst und hat seinen
eigenen Knopf „Hinterlegen"; „Hochladen" im Kopf der Seite gilt nur dem ersten.

Im ersten Reiter: was Strix ausgestellt hat und was hochgeladen ist, mit den abgedeckten Domains, dem
Erneuerungstermin oder Ablauf und den Diensten, die es benutzen. **Was ausgestellt
ist, entsteht und vergeht mit einem Dienst und lässt sich hier nur löschen,
wenn es niemand hält.** Ein gebrauchtes hier zu löschen hieße, dem
Reverse-Proxy das PEM unter einer laufenden Domain wegzuziehen, und das fiele
beim nächsten Start von HAProxy auf, nicht heute. **Hochgeladene entstehen
dagegen nur hier**, also werden sie hier hochgeladen, ersetzt und entfernt
(siehe „Hochgeladene Zertifikate").

Die Spalte, für die es die Seite gibt, ist „Benutzt von": leer heißt, das
Zertifikat ist entweder von Hand ausgestellt oder von einem gelöschten Dienst
übrig. Beides wäre sonst unsichtbar; automatisch aufgeräumt wird es nicht. Steht dort ein Dienst, ist sein Name der Weg zu ihm
(`?dienst=<id>` unter „Ziele“ öffnet den Bearbeiten-Dialog). Aufgelöst wird der
Link erst nach dem Laden: vorher ist „gibt es nicht" nicht dasselbe wie „noch nicht
gelesen". Die Adresse wird vorher aufgeräumt, sonst öffnet ein Reload denselben
Dialog erneut.

**„Benutzt von" heißt: HAProxy liefert es diesem Ziel aus**
(`certificateUse`, `servedCertificate` in `certs.ts`, `servedFiles` in
`cert-upload.ts`). Nicht: es deckt eine Domain des Ziels ab. HAProxy lädt das
Verzeichnis als Ganzes und wählt per SNI zuerst ein Zertifikat mit genau dem
Namen, erst danach eine Wildcard. Ein Ziel mit eigenem Zertifikat unter
`*.kunde.example` bekommt das eigene, und die Wildcard bedient es nicht.
Vorher zählte die Seite jedes abdeckende Zertifikat: das eigene **und** die
Wildcard standen beim Ziel, und es sah aus, als schriebe Strix jedes Ziel unter
beide. Gezählt wird außerdem nur, was HAProxy überhaupt lädt: ein nie
ausgestellter Antrag (Spalte „Erneuerung": „Nie ausgestellt") und ein
ausgestelltes, aber nicht ausgerolltes Zertifikat („Nicht ausgerollt") haben
keine Datei und bedienen niemanden. Bei gleichen Namen gewinnt die erste
Datei in Byte-Reihenfolge, so liest HAProxy das Verzeichnis. Ein Ziel auf einer
Wildcard benutzt dazu jedes genaue Zertifikat darunter, dessen Name bei ihm
landet (erster Eintrag der Datei, dessen ACL den Namen trifft, wie
`shadowedBy`).

Für `certificateUsers` beim Löschen gilt das **nicht**: dort bleibt ein
Zertifikat stehen, solange es einen übrig bleibenden Dienst auch nur abdeckt.
Im Zweifel bleibt es stehen; die Seite dagegen soll zeigen, was ist.

**Ein ausgestelltes Zertifikat, das niemand hält, lässt sich hier löschen**
(`DELETE /api/haproxy/certificates?domain=<Hauptdomain>`,
`removeAcmeCertificate`, Knopf in der Zeile; ab zwei Kandidaten auch
„Unbenutzte löschen", das dieselbe Route je Zertifikat nacheinander aufruft).
Der Fall: ein Ziel ist gelöscht, sein Zertifikat blieb wegen einer Wildcard
oder eines zweiten Ziels stehen, oder ein Antrag ist übrig, der nie
durchkam. Automatisch aufgeräumt wird weiter nichts.

- **„Hält" ist beides** (`certificateKeepers` in `certs.ts`): ein Ziel bekommt
  es ausgeliefert („Benutzt von", `certificateUse`), **oder** es deckt eine
  Domain eines Ziels ab (`certificateUsers`, dieselbe vorsichtige Regel wie
  beim Löschen eines Dienstes). Nur das Erste hieße: die Wildcard über Zielen
  mit eigenem Zertifikat ginge weg, und fiele eins dieser Zertifikate später
  weg, stünde das Ziel ohne da. Nur das Zweite übersähe den Dienst auf
  `*.kunde.example`, dem HAProxy ein genaues Zertifikat darunter ausliefert.
  Steht „Benutzt von" leer und das Zertifikat hält trotzdem jemand, sagt das
  ein „i" in der Zelle, mit den Zielen.
- **Ein nie ausgestellter Antrag hält niemand.** Er hat kein Zertifikat und
  deckt nichts ab (`findCertificateFor` übergeht ihn ohnehin). Typisch ist die
  gescheiterte Wildcard aus der Einrichtung, unter der längst Ziele mit eigenem
  Zertifikat stehen; mit „deckt ab" bliebe sie für immer. Eine Datei unter
  seinem Namen ist hochgeladen und bleibt.
- **Geprüft wird im Lock**, nicht in der Oberfläche: zwischen zwei Takten der
  Seite kann ein neues Ziel genau dieses Zertifikat gefunden haben. Auch ein
  laufender „Erneut beantragen"-Lauf hält den Lock, das Löschen sieht danach
  das ausgestellte Zertifikat.
- **Erst die Datei, dann der Eintrag.** Eine ausgestellte PEM-Datei geht neben das
  Verzeichnis (`strix-acme-old.pem.strix-previous`), dann `haproxy -c` und
  Neuladen (`checkAndReload`, scheitert es, kommt sie zurück). Danach entfernt
  `forgetCertificate` den Ordner des Zertifikats samt Schlüssel. Die Datei lässt
  sich zurücklegen, ein vergessener Eintrag nicht. Ohne Datei (nie ausgestellt,
  nicht ausgerollt) wird nicht neu geladen.
- Protokoll: `haproxy_certificate_removed` wie bei einem hochgeladenen.

**Ein nie ausgestellter Antrag lässt sich hier noch einmal stellen**
(`POST /api/haproxy/certificates/issue`, Knopf in der Zeile). Typisch ist
die Wildcard aus der Einrichtung, deren Nachweis scheiterte: der Eintrag steht ohne
Zertifikat in der Liste. Der Knopf gilt nur für
Einträge ohne Ausstellungsdatum und nur mit deren Domains: Ausgestelltes erneuert
Strix von selbst, und beliebige Zertifikate ohne Ziel sind nicht der Zweck der
Seite. Es ist derselbe Lauf wie aus dem Assistenten (`action: 'certificate'`).

**Ziele mit eigenem Zertifikat wechseln danach nicht von selbst auf die
Wildcard**, und das ist Absicht: ihr Zertifikat ist gültig, wird erneuert, und
HAProxy liefert es vor der Wildcard aus. Auf die Wildcard käme ein Ziel nur,
wenn sein eigenes Zertifikat abgeräumt wird; das macht Strix nicht ungefragt.
Ein Ziel neu zu speichern ändert daran nichts (`certificateChanged`: gleiche
Domains, kein Antrag).

Eine eigene Route und kein Feld auf `/api/haproxy/services`, weil sie jedes
Zertifikat von der Platte liest: die Übersicht pollt im
Minutentakt, diese Seite alle zwei Minuten und nur, wenn sie offen ist.

### Was für alle Dienste gilt: `/reverse-proxy/einstellungen` und `/zugriff`

**Zwei Seiten, eine Komponente** (`components/reverse-proxy/ProxySettings.tsx`):
„HAProxy" (`/reverse-proxy/einstellungen`: HTTPS, Grundkonfiguration, Fassungen)
und „Zugriff" (`/zugriff`: der Zugriffsschutz). „Zugriff" liegt nicht unter `/reverse-proxy/`: dort verdeckte es
eine Gruppe, die so heißt. Die DNS-Zugangsdaten für Zertifikate stehen unter
„Zertifikate", Reiter „Ausstellung" (`AcmeCredentialsCard.tsx`). Der gewählte
Reiter steht als `?bereich=` in der Adresse, alte Adressen leitet
`next.config.ts` weiter; ein alter Link auf `#grundkonfiguration` öffnet den
Reiter auch. Reiter, Adresse und Punkt
kommen aus `components/AreaTabs.tsx`, den auch andere Seiten nehmen. HTTPS-Zeilen und
Zugriffsschutz gehen in EINEM Vorgang in die Datei, deshalb steht ihr Speichern
oben in der Kopfzeile, und ein Reiter mit ungespeicherten Änderungen trägt
einen Punkt.

Was keinem Dienst gehört, sondern HAProxy als Ganzem: der Block unter
`# Globale HTTPS-Settings` im Frontend (HSTS, die `X-Forwarded-*`-Header,
`X-Real-IP`) und der Zugriffsschutz (eigener
Abschnitt weiter unten). Sie stehen deshalb auf einer
eigenen Seite und nicht im Dienst-Dialog.

Eine Umleitung für unbekannte Domains (`backend default_404`) gehört bewusst
nicht dazu: der Fehlerfall wird mit einer eigenen Fehlerdatei bedient (in der
Grundkonfiguration: `http-request deny deny_status 404` im
`backend default_404`, die Seite dazu nennt der `defaults`-Block). Ein Feld, das
eine Zeile überschreibt, die sonst niemand über Strix pflegt, wäre nur ein Weg,
sie versehentlich zu ändern.

- **Der Marker ist die Bedingung, nicht der Block.** Fehlt
  `# Globale HTTPS-Settings`, wird nichts angeboten: einen Block anzulegen hieße
  raten, an welche Stelle des Frontends er gehört, und eine `http-request`-Regel
  an der falschen Stelle wirkt auf die falschen Dienste.
- **Der Block ist Text, keine Schalter.** Ein Formular aus Schaltern für HSTS
  und die bekannten Zeilen müsste bei allem daneben (`X-Content-Type-Options`,
  ein eigenes `X-Forwarded-For`) den ganzen Block **unbearbeitbar** machen — nach
  derselben `extras`-Regel wie bei einem Dienst. Bei einem Dienst trägt die Regel:
  die Maske kennt Domains, Ziele und Zusätze, und was daneben steht, ist die
  Ausnahme. Hier ist es umgekehrt. Der Block ist die Stelle, an der ein Betreiber
  gerade die Zeile hinschreibt, die kein Formular vorhersieht; ein Werkzeug, das
  dann für ALLE Zeilen zumacht, ist genau dort keins mehr. Also wird nicht
  gedeutet: eine Zeile je Feld, gelesen wie sie dasteht, zurückgeschrieben wie sie
  eingegeben wurde. Geprüft wird sie von `haproxy -c` — die
  einzige Stelle, die HAProxy-Syntax wirklich kennt, und sie läuft ohnehin.
  Abgelehnt werden nur zwei Formen, und zwar vorab: ein Kommentar und eine Zeile,
  die einen neuen Abschnitt beginnt (`backend …`). Beide beenden den Block beim
  nächsten **Lesen**, und alles darunter stünde dann außerhalb — das fängt kein
  `haproxy -c`, weil die Datei dabei gültig bleibt. Ein leerer Block ist etwas
  anderes als ein fehlender Marker: `httpsLines: []` heißt bearbeitbar, `null`
  heißt, es gibt keine Stelle für die Zeilen.
**Wer an ein gesperrtes Ziel darf, steht am Ziel** (`allowedIps`). In der Datei
sind das zwei Zeilen je Ziel, `acl allow_<id> src …` (ab 40 Adressen mehrere, HAProxy
liest höchstens 64 Wörter je Zeile) und
`http-request deny deny_status 403 if host_<id> !allow_<id>`, umgelegt am
Schloss auf seiner Karte oder im Dialog unter „Zugriff". Beides schreibt
denselben vollständigen Eintrag und läuft über denselben abgekoppelten Vorgang.

**Bis 0.11 gab es EINE Liste für alle Ziele**, die Admin-IPs (`acl admin_ips` am
Kopf des Frontends). Sie nahm ihre Adressen außerdem von Länder- und
Ratensperre und von den Schutzregeln aus. Wer an ein Ziel darf, ist aber je Ziel
eine andere Frage. Bestehende Dateien tragen die Liste noch, und der Umstieg darf
niemanden aussperren und niemandem etwas öffnen:

- **Gelesen** wird ein so gesperrtes Ziel, als stünden die Adressen an ihm selbst.
- **Umgestellt** wird die ganze Datei mit dem ersten Vorgang nach dem Update
  (`settleAdminIps` in `stageAndCheck`), geprüft und mit Rückweg wie jede Änderung.
- **In den Schutzregeln** werden sie zu „Adressen ohne Prüfung" (`parseShield`).
- **Bei Ländern und Ratenbegrenzung** gibt es keinen Ersatz. Die Ausnahme bleibt
  stehen, bis jemand „Zugriff" speichert (`formerExempt`, die Seite sagt es), denn
  erst dabei prüft `lockoutReason`, ob sich jemand selbst aussperrt.
- Benutzt eine eigene Regel `admin_ips`, bleibt die ACL dafür stehen.

**Im Dialog ist der Zugriff eine Karte mit einer Frage**: Offen, Benutzer,
Adressen oder Passwort. Was die Antwort braucht, steht darunter und nur dann: bei
„Adressen" die Liste (`IpAllowList`, vorbelegt mit der Adresse des Aufrufers), bei
„Passwort" das Feld, und bei mehr als einer Domain „Für welche Domains"
mit „Alle Domains" als Vorgabe. Das Schloss in der Domainzeile ist nur noch
ein Kennzeichen. Das Modell dahinter sind `lockedDomains`, `allowedIps`,
`passwordLock` und `userLock`, und ein Eintrag behält beim Öffnen seine Art, auch
wenn ihre Voraussetzung inzwischen fehlt. „Offen" schickt keine gesperrte Domain, was
auch immer in der Auswahl noch steht.

**Ob ein Ziel antwortet, sagt HAProxy selbst.** Die Farbe der Healthcheck-Marke
auf der Karte (grün erreichbar, gelb teilweise, rot keins) kommt aus `show stat`
über den Stats-Socket — dessen Pfad aus derselben
Konfiguration gelesen wird, die ohnehin schon im Speicher liegt
(`parseStatsSocket`). Geraten wird er nicht: `/run/haproxy/admin.sock` und
`/var/run/haproxy.sock` sind beide üblich, und wer rät, findet bei der Hälfte
der Installationen nichts und hielte das für „alles unten" (die
Grundkonfiguration von Strix schreibt `/run/haproxy/admin.sock`; gelesen wird
der Pfad trotzdem aus der Datei, sie darf von Hand geändert sein). Fehlt der
Socket, antwortet er nicht, oder trägt kein Server ein `check`, bleibt die Marke **farblos** statt
grün — und ihr Tooltip sagt, woran es liegt — und ein Server mit `no check` zählt in `serviceHealth` gar nicht
mit. Gerechnet wird über alle Backends des Eintrags, auch die der Pfad-Regeln:
ein totes Terminal-Backend ist ein Teil des Dienstes, der nicht antwortet.

Was hier über die Sperre auf Adressen steht, gilt für die Passwortsperre
genauso, soweit es um die Domains geht. Was an ihr anders ist, steht im nächsten
Abschnitt.

**Gesperrt sind DOMAINS, nicht Einträge** (`lockedDomains`). Ein Dienst bedient
oft `kunde.example` und `intern.kunde.example`, und gesperrt gehört nur die zweite — über
die Host-ACL ginge das nicht, die trägt beide. Sind alle Domains gemeint, tut es
trotzdem die Host-ACL; für einen
Teil kommt eine zweite ACL `lock_<id>` mit genau den gesperrten dazu. EIN Feld
und kein Schalter daneben: „gesperrt" ist keine eigene Tatsache neben „diese
Domains", sondern dieselbe. `lock_<id>` geht beim Löschen immer mit — auch wenn
der Eintrag gerade keine Teil-Sperre hat, denn eine ACL aus einem früheren Stand
bliebe sonst als Karteileiche stehen.

Drei Dinge daran fallen sonst erst beim nächsten Start von HAProxy auf, und dann
steht alles:

- **Eine Regel ohne ihre ACL ist „unknown acl", und die ganze Datei wird
  abgelehnt.** Deshalb geht die Deny-Regel beim Löschen des Dienstes mit — auch
  eine fremde, die jemand von Hand auf dieselbe Host-ACL geschrieben hat.
- **Eine ACL muss VOR ihrer ersten Verwendung stehen.** `allow_<id>` steht deshalb
  direkt vor ihrer Regel.
- **Sperren ohne Adressen wird abgewiesen**, bevor irgendetwas geschrieben wird.
  Sonst scheiterte erst das `haproxy -c` des Vorgangs, mit einer Meldung, die
  nicht sagt, woran es liegt.

`403` und nicht `404`: „gibt es, darfst du nicht" ist die Wahrheit, und ein 404
schickt einen ausgesperrten Kollegen in die falsche Fehlersuche.
- Geschrieben wird über denselben Weg wie ein Dienst (Lock, Prüfsumme, `haproxy -c`,
  Backup, Reload) und als derselbe abgekoppelte Lauf, nur mit
  `action: 'settings'` und ohne Zertifikat.

### Der Zugriffsschutz: Adressen, Länder, Ratenbegrenzung

Drei Sperren für jeden Dienst, auf `/zugriff` unter
„Zugriffsschutz" und im selben Speichern wie die HTTPS-Zeilen (`protection` in
`GlobalSettings`). In der Datei ein Block unter `# Zugriffsschutz` im
HTTPS-Frontend, geschrieben von `protectionLines` (`config.ts`):

```
    # Zugriffsschutz
    acl strix_blocked_ips src 203.0.113.7 198.51.100.0/24
    http-request deny deny_status 403 if strix_blocked_ips
    acl strix_blocked_countries src -f /etc/haproxy/strix-geo/CN.lst -f /etc/haproxy/strix-geo/RU.lst
    http-request deny deny_status 403 if strix_blocked_countries !{ path_reg ^/([.]well-known/acme-challenge/[A-Za-z0-9_-]+|api/sync/node)$ }
    stick-table type ipv6 size 100k expire 20s store http_req_rate(10s)
    http-request track-sc1 src
    http-request deny deny_status 429 if { sc_http_req_rate(1) gt 300 }
```

- **Länder sperren oder nur bestimmte zulassen**, eins von beiden (`blockedCountries`,
  `allowedCountries`). Beim Zulassen heißt die ACL `strix_allowed_countries`, nennt dazu die privaten Netze,
  und die Regel ist verneint. Was für private Adressen und unbekannte Länder gilt, steht unter „Länder an
  einem Ziel“, es ist dieselbe Funktion (`countryLines`).
- **Bis 1.0 stand hinter der Ländersperre keine Ausnahme.** So ein Block liest sich weiter und bleibt stehen,
  bis jemand etwas am Zugriffsschutz ändert. Das Formular schickt den Schutz bei jedem Speichern mit,
  geschrieben wird er nur, wenn er danach ein anderer ist (`sameProtection`).
- **Nur im HTTPS-Frontend.** Im HTTP-Frontend liegt die ACME-Prüfung, und
  Let's Encrypt prüft von Rechnern in mehreren Ländern aus: eine Ländersperre
  dort ließe HTTP-01 scheitern. Wer über HTTP kommt, landet per Umleitung ohnehin
  vor der Sperre.
- **Wo der Block steht:** hinter der letzten
  `bind`-Zeile des Frontends mit dem Marker der HTTPS-Einstellungen
  (`protectionAnchor`). Nicht die letzte `bind`-Zeile der Datei: die kann zu
  einer TCP-Weiterleitung gehören. Damit steht er vor jeder Regel der Dienste
  und vor den Kopfzeilen der HTTPS-Einstellungen.
- **Ausnahmen gibt es keine.** Wer an ein gesperrtes Ziel darf, steht am Ziel und hat
  mit diesem Block nichts zu tun. Zu Dateien von vor 0.12 siehe oben, `formerExempt`.
- **Er zählt nur vollständig** (`parseProtection`), wie die Passwortsperre:
  gelesen wird ein Kandidat, und er gilt erst, wenn er neu geschrieben Zeile für
  Zeile so dasteht. Ein von Hand geänderter Block ist `protection: null`, wirkt
  weiter, wird nicht überschrieben, und ein Speichern mit Feld wird abgelehnt.
- **Höchstens 64 Wörter je Zeile** liest HAProxy, eine längere lehnt es ab. Lange
  Listen gehen auf mehrere Zeilen mit demselben ACL-Namen (40 Adressen, 20 Länder je
  Zeile), die HAProxy verodert. Domains, Pfade, Benutzer und Absender eines Eintrags
  stehen in einer Zeile, dort begrenzt die Prüfung ihre Zahl (`wordsOverLimit`).
- **Die Ratenbegrenzung zählt in einer `stick-table` des Frontends selbst**,
  über `sc1` (die Passwortsperre zählt über `sc2`). Zeiträume 10 s, 1 min,
  10 min, Ablauf das Doppelte. Ein zweites `stick-table` im selben Frontend,
  von Hand geschrieben, lehnt `haproxy -c` ab. Vorschlag beim Einschalten:
  300 Anfragen in 10 Sekunden, weil eine Seite beim ersten Laden leicht hundert
  Dateien holt und mehrere Menschen hinter einem Anschluss eine Adresse teilen.
- **Die Länder kommen als Dateien, eine je Land** (`/etc/haproxy/strix-geo/XX.lst`,
  `lib/geoip/networks.ts`), erzeugt aus der GeoIP-Tabelle von Strix als
  CIDR-Netze, IPv6 höchstens /64 (die Tabelle führt nur die oberen 64 Bit).
  Keine Map aller Bereiche: die hielte die ganze Welt im Speicher von HAProxy,
  auch für ein einziges Land, und welche Länder gesperrt sind, stünde nicht
  lesbar in `haproxy.cfg`. Größen mit dem Datensatz 2026-08: DE rund 51 000 Netze
  (0,9 MB), US rund 310 000 (5,8 MB, gut 2 s zum Erzeugen).
- **Die Dateien müssen liegen, bevor `haproxy -c` läuft.** `stageAndCheck` legt
  sie vor jeder Prüfung an (`ensureGeoBlockFiles`), sobald die Konfiguration auf
  sie zeigt, verglichen über die Prüfsumme. Geschrieben wird über
  `sh -c 'cat > "$1"'`, nicht `tee`: das gäbe Megabytes auf stdout zurück.
  Aufgeräumt wird nicht. Scheitern danach Prüfung oder Neuladen, merkt sich Strix das und
  holt es beim nächsten Abgleich nach, auch bei den Sperrlisten.
- **Eine neue GeoIP-Tabelle kommt sofort an:** nach Abruf, Upload und
  Zurücksetzen ruft `followGeoipChange` (`lib/geoip/follow.ts`) abgekoppelt
  `refreshGeoBlockFiles`. Hat sich eine Liste geändert, wird geprüft und neu
  geladen. Ein Fehler steht im Log und macht den Import nicht ungültig.
- **Ein Land, das die Tabelle nicht kennt, wird vorab abgelehnt**
  (`assertCountriesKnown`, auch an einem Ziel), sonst gäbe es eine leere Liste: eine Sperre,
  die nichts sperrt, oder eine Zulassung, mit der niemand durchkommt. Ohne Tabelle gibt es
  keine Regel nach Land.
- **Niemand sperrt sich selbst aus.** Die Oberfläche läuft über dasselbe
  HAProxy. Die Route `/api/haproxy/settings` lehnt mit 409 ab, wenn die eigene
  Adresse unter eine gesperrte Adresse fällt, ihr Land gesperrt oder nicht zugelassen ist
  (`lockoutReason`, `lib/haproxy/protection-guard.ts`). Die
  Seite nennt die eigene Adresse und ihr Land. Für `/api/internal` und MCP gilt
  dasselbe mit der Adresse des Aufrufers: er käme danach auch nicht mehr herein,
  um die Sperre zurückzunehmen.
- **Der Abgleich mit der Grundkonfiguration** sieht den Block nicht
  (`managedIndexes` in `base-config-diff.ts`).
- **Sperren geht auch aus der Statistik.** Das Fenster zu einer Adresse oder einem
  Land (`TrafficSheet`) hat „Sperren" und „Zulassen" (`POST /api/haproxy/blocks` mit
  `ip` oder `country` und `blocked`). Es ist dieselbe Liste und derselbe Vorgang wie
  unter „Zugriff" (`patchProxySettings` mit `addBlockedIps`, `removeBlockedIps`,
  `addBlockedCountries`, `removeBlockedCountries`), auch in der API und über MCP.
  Ausgerechnet wird der Patch im Lock, gegen die Datei, wie sie dann ist: sonst nähme
  eine Seite, die seit einer Stunde offen steht, die Sperren von inzwischen zurück.
  Der Schutz vor dem eigenen Aussperren gilt auch hier. Sind nur bestimmte Länder zugelassen, heißt
  „Sperren“ aus dieser Liste nehmen und „Zulassen“ hinein; das letzte lässt sich so nicht nehmen, denn
  ohne ein Land wäre jedes zugelassen. Ist eine Adresse über ihr Netz
  gesperrt, hebt „Zulassen" den ganzen Eintrag auf, und das Fenster sagt es vorher.

### Abgleich mit der Grundkonfiguration: `lib/haproxy/base-config-diff.ts`

Die Grundkonfiguration (`base-config.ts`) entsteht nur, wenn `haproxy.cfg`
fehlt. Danach ist die Datei die Wahrheit, und eine neue Vorgabe von Strix
(zuletzt `limited-quic` in `global`) kommt bei einer bestehenden Installation
nie an. Die Karte „Grundkonfiguration" auf `/reverse-proxy/einstellungen` zeigt,
wo die Datei von dem abweicht, was `renderBaseConfig` mit den Optionen dieser
Installation ergäbe, und schreibt einzelne oder alle fehlenden Punkte hinein. Die Vorgaben sind
die Konfiguration, die der Betreiber produktiv fährt und als Best Practice
festgelegt hat, deshalb lohnt sich das Nachziehen.

- **Verglichen wird nur, was die Grundkonfiguration besitzt:** `global`,
  `defaults` und die beiden Frontends, gefunden zuerst am Namen, sonst an der
  Rolle (Marker der globalen Einstellungen oder `bind :443` für HTTPS,
  `bind :80` für HTTP). Ein Abschnitt, der so nicht zu finden ist, wird
  genannt und nicht angelegt. Kommentare, Leerzeilen und die Reihenfolge zählen
  nicht. Die IPv6-Option steht in der Datei (`detectIpv6`), die Fehlerseiten
  sind alle, die Strix kennt (`bootstrap.ts` legt die Dateien beim Start an).
- **Drei Arten Abweichung**: eine Zeile fehlt, sie hat einen anderen Wert, oder
  es gibt sie nur in der Datei. „Dieselbe Zeile" heißt derselbe Schlüssel
  (`directiveKey`): `timeout client`, `bind :443`,
  `http-response set-header alt-svc`. `*:443`, `0.0.0.0:443` und `:443` gelten
  als dieselbe Adresse, sonst schlüge der Abgleich einen zweiten Listener auf
  denselben Port vor.
- **Nie vorgeschlagen:** die Zeilen der globalen Einstellungen (Block unter
  `# Globale HTTPS-Settings`, Zugriffsschutz), weil zwei Stellen für dieselben
  Zeilen sich widersprechen; `log` in `global`, weil `raw` Absicht ist
  (`lib/haproxy-log.ts`); eine vorhandene `errorfile`-Zeile mit anderer Datei
  (503 mit der Seite der 404 ist ein verbreiteter Griff); alles zwischen
  `# BEGIN AUTO …` und `# END AUTO …`, also auch alte Kennungen wie
  `alt_lock_…`.
- **Es wird nichts gelöscht.** Eine Zeile, die es nur in der Datei gibt, ist
  meist bewusst gesetzt und steht als Hinweis da, ohne Knopf. `daemon`
  bekommt eine Begründung: das Abbild startet HAProxy mit `-db`, das hebt die
  Zeile auf.
- **Wohin eine fehlende Zeile kommt:** hinter ihren direkten Vorgänger aus der
  Grundkonfiguration, sonst vor ihren direkten Nachfolger. Steht sie dort als
  eigene Gruppe, kommt sie mit Leerzeile und ihrem Kommentar hinter die Gruppe
  des nächsten Vorgängers. Übernommen wird eine Abweichung nach der anderen,
  vor jeder wird neu verglichen. Der Test hält fest, dass eine ältere Datei nach
  dem Übernehmen aller Punkte Zeichen für Zeichen `renderBaseConfig` ergibt.
- **Die Auswahl geht als IDs an die Route** (`/api/haproxy/base-config`), und
  der Vorgang rechnet innerhalb des Locks neu. Gibt es eine ID nicht mehr,
  bricht er ab, statt etwas anderes zu schreiben als angeklickt.
- **Geschrieben wird synchron** wie bei den Fehlerseiten (kein Zertifikat),
  aber über denselben Weg wie jeder Vorgang an `haproxy.cfg`: Lock, Prüfsumme,
  `haproxy -c` neben der gültigen Datei, Backup, Reload, Rollback
  (`updateBaseConfig` in `provision.ts`). Audit: `haproxy_base_config_updated`
  bzw. `_failed`.
- **Anpassen lassen sich nur Fristen und die älteste TLS-Version** (`base-settings.ts`). Der Rest hält
  Strix am Laufen oder ist eine Frage der Sicherheit. Die Seite zeigt die Werte immer mit der
  Empfehlung, „Anpassen“ geht erst nach einer Warnung auf, die man bestätigt. **Alles steht in einer
  Tabelle, jede Zeile einmal:** was eine Einstellung schon zeigt (`settingOf`), bekommt keine zweite Zeile, der
  Rest steht darunter mit einem Namen in Worten (`LABELS` in `base-config-diff.ts`). Zwei Karten nannten
  dieselbe fehlende Frist zweimal, oben als „Angepasst“. „Alle fehlenden übernehmen“ nimmt auch Zeilen mit,
  denen nur ein Teil fehlt (`additions`), ein eigener Wert bleibt stehen.
- **Eine schreibende Anfrage geschieht einmal, und ihre Antwort geht nicht verloren** (`onlyOnce` in
  `lib/answers.ts`, `fetchOnce` in `ui/tool/lostAnswer.ts`). Sie läuft durch den HAProxy, den sie neu
  lädt. Riss die Verbindung dabei ab, schickte der Browser sie von selbst noch einmal, und zu lesen war
  „fehlgeschlagen“ (409), obwohl alles gesetzt war. Jede Anfrage trägt deshalb eine Kennung: die
  Wiederholung bekommt die Antwort der ersten, eine verlorene holt der Browser unter
  `/api/answers/<kennung>` ab. Das gilt für alle schreibenden Routen unter `/api/haproxy`, für die
  Darstellung und den Neustart von HAProxy (`tests/security/answers.test.ts`). Eine neue Route dort
  schreibt `export const POST = onlyOnce(async (request) => …)`. Steht `timeout tunnel` in
  `defaults`, gibt es „Lange Verbindungen“ im Dialog eines Ziels nicht.
- **Wer `base-config.ts` ändert**, schreibt zur neuen Zeile eine Begründung in
  `HINTS` (`base-config-diff.ts`) und prüft, ob `directiveKey` sie als
  dieselbe Direktive wie eine bestehende Zeile erkennt.

### Die Passwortsperre

Die zweite Art, eine Domain zu sperren: statt auf die Adresse zu prüfen, zeigt
HAProxy eine Passwortabfrage. Gedacht für alles, was ein Kunde sehen soll und die
Öffentlichkeit noch nicht (Vorschau, Staging), wo eine Adressliste nicht geht,
weil niemand die Adresse des Kunden kennt.

**Welche Domains gesperrt sind, sagt `lockedDomains`. WIE, sagt
`passwordLock`:** `null` heißt Adressen (oder Benutzer), gesetzt heißt Passwort. Eine Art je
Eintrag und nicht je Domain, weil es in der Datei eine ACL der gesperrten Domains
gibt (die Host-ACL oder `lock_<id>`), und an ihr hängt entweder die eine
Deny-Regel oder die Abfrage. Das Schloss auf der Karte fragt deshalb beim Sperren
nach der Art (`LockDialog`) und löst mit einem Klick.

**HAProxy macht alles selbst, Strix ist danach nicht beteiligt.** Eine
gesperrte Seite soll nicht davon abhängen, ob Strix läuft. Was je Eintrag in der
Datei steht
(`passwordLockRules`, `passAclLine`, `LOCK_TABLE_LINE`):

- eine ACL auf einen Cookie (`pass_<id>`, Cookie `strix_lock_<id>`), die den
  Durchlass erkennt,
- sechs `http-request`-Regeln im Frontend, alle nur ohne gültigen Cookie: Versuch
  zählen, bei zu vielen 429, auf den Rumpf warten, bei richtigem Passwort Cookie
  setzen und per 303 auf dieselbe Adresse zurück, bei jeder anderen Eingabe die
  Seite mit Hinweis, sonst die Abfrage,
- eine `stick-table` im Backend des Eintrags für die Zählung.

Wer durchgelassen ist, erreicht das Ziel, als gäbe es die Sperre nicht.

- **Die Sperre zählt nur vollständig.** Dieselbe Regel wie bei Presets und
  Sitzungsbindung: aus Cookie-ACL und Passwort-Regel entsteht beim Lesen ein
  Kandidat, und er gilt erst, wenn alle sechs Regeln Wort für Wort so dastehen,
  wie dieses Modul sie schriebe (`readPasswordLock`). Eine geänderte Zahl, eine
  fehlende Regel oder eine fehlende `stick-table` machen den Eintrag nur lesbar.
  Neu geschrieben wäre aus der halben Sperre eine ganze geworden, oder aus
  fünfhundert erlaubten Versuchen zehn.
- **Das Passwort steht nirgends.** Nicht in der Datenbank, nicht in der Historie,
  nicht im Audit. In `haproxy.cfg` stehen Salz und SHA-256-Hash. Wer es verliert,
  setzt ein neues. Der Dialog belegt deshalb einen Vorschlag vor
  (`suggestPassword`) und sagt, dass jetzt die Gelegenheit zum Kopieren ist.
- **SHA-256 und kein langsamer Hash, und das ist eine Grenze von HAProxy.** Ein
  Formularfeld lässt sich dort nur mit eigenen Konvertern prüfen, und darunter
  gibt es kein bcrypt. Der Preis ist kleiner, als er klingt: wer `haproxy.cfg`
  lesen kann, braucht das Passwort nicht, denn der Cookie-Wert steht in derselben
  Datei. Gegen Raten von außen hilft die Zählung (zehn Eingaben je Adresse in zehn
  Minuten, `LOCK_MAX_ATTEMPTS`), nicht der Hash.
- **Der Cookie-Wert ist je Eintrag fest und entsteht mit dem Passwort neu.** Alle,
  die das Passwort kennen, tragen denselben Wert, 30 Tage lang
  (`LOCK_COOKIE_MAX_AGE`). Ein neues Passwort meldet damit alle ab. Eine geänderte
  Backend-Adresse tut das nicht, siehe nächster Punkt.
- **Ein fremder Cookie-Name bleibt** (`PasswordLock.cookie`), wie bei der
  Sitzungsbindung: sonst müsste nach einer Übernahme jeder das Passwort noch einmal
  eingeben. Mit dem nächsten neuen Passwort heißt er wie jeder andere, dann gibt es
  ohnehin jeder neu ein. Der Name des Formularfelds ist dagegen fest (`LOCK_FIELD`),
  denn ihn nennt auch die Seite, und die schreibt Strix.
- **Hash und Cookie-Wert gehen nicht an den Browser, und ein Eintrag lässt sich
  trotzdem vollständig zurückschicken.** `/api/haproxy/services` liefert an ihrer
  Stelle `KEEP_PASSWORD` (`withoutLockSecret`), und `replaceService` setzt beim
  Schreiben wieder ein, was in der Datei steht. Dort und nicht in der Route, weil
  nur dort der alte Eintrag und die neue Eingabe nebeneinanderliegen, innerhalb
  des Locks. Ein neues Passwort geht als `lockPassword` neben dem Rumpf mit;
  daraus macht `readServiceRequest` (`lib/haproxy/password-lock.ts`) die Sperre.
  Ein mitgeschickter Hash wird nie übernommen: er hieße, dass ein Aufrufer den
  Cookie-Wert selbst bestimmt.
- **Ein Aufrufer, der das Feld nicht kennt, ändert die Art nicht**
  (`INHERIT_LOCK`). Über `/api/internal` baut ein Dienst den Rumpf aus den
  Feldern, die er kennt. Ein fehlendes `passwordLock` als „keine Passwortsperre"
  gelesen hieße: wer eine Backend-Adresse ändert, nimmt nebenbei die Passwortsperre
  weg, und alle mit Passwort stehen vor einem 403. Die Oberfläche schickt das Feld
  immer, und ein ausdrückliches `null` heißt dort Adressen.
  Für `allowedIps` gilt dasselbe: fehlt das Feld, bleibt die Liste des Ziels.
- **Die Rücksprungadresse ist vollständig und fest `https://`.** Ein Pfad wie
  `//fremd.example` wäre als `Location` eine fremde Seite, und zwar direkt nach der
  Eingabe des richtigen Passworts.
- **Die Zählung liegt im Backend des Eintrags und nicht in einem gemeinsamen
  Abschnitt.** So geht sie beim Löschen von selbst mit, und es gibt keinen Block,
  von dem man wissen müsste, wer ihn noch braucht. Gezählt wird über `sc2` und mit
  benannter Tabelle: eine von Hand geschriebene Zählung im selben Frontend belegt
  am ehesten `sc0`, und die benannte Tabelle verhindert, dass ein fremder Zähler
  hier eine falsche Sperre auslöst. Belegt jemand `sc2` selbst, zählt die Sperre
  still nicht mehr. Das ist die Richtung, in die es kippen soll.
- **HAProxy ab 2.4** (`supportsPasswordLock`), wegen `http-request
  wait-for-body`. Ohne das Warten ist der Rumpf beim Prüfen noch nicht gelesen,
  und jedes Passwort gälte als falsch. Mit einem älteren HAProxy ist die Karte im
  Dialog aus und nennt die Version; eine unbekannte Version sperrt nichts aus,
  dann entscheidet `haproxy -c`.

**Die Seite, die der Besucher sieht, liegt als Datei neben der Konfiguration**
(`/etc/haproxy/strix-lock/`, drei Fassungen: Abfrage, falsches Passwort, zu viele
Versuche). **Ihr Aufbau kommt aus `ui/static/page.ts`** und wird dort
geändert; `lib/haproxy/lock-page.ts` gibt die Texte und den Namen des Feldes
herein. Farben, Logo, Name, Fußzeile, Überschrift, Text und Knopf kommen aus dem
Design unter „Reverse-Proxy → Fehlerseiten" (nächster Abschnitt), Logo, Name
und Akzentfarbe sonst aus der Darstellung, auch wenn die Fehlerseiten eine
eigene HTML-Datei sind. Die Hinweise „Das Passwort stimmt nicht." und „Zu
viele Versuche" bleiben fest. HAProxy liest
die Dateien beim Laden der Konfiguration ein, und daraus folgt:

- **Eine Datei, nichts zum Nachladen, kein JavaScript.** Vor der Sperre bekäme
  jede weitere Anfrage an die Domain wieder diese Seite. Stil und Logo stehen im
  Dokument (ein eigenes Logo als Data-URI), die Schrift ist die des Systems, und
  das Formular schickt an die eigene Adresse.
- **Höchstens 15.000 Bytes** (`PAGE_MAX_BYTES` in `lib/haproxy/page-design.ts`,
  für die Fehlerseiten dieselbe Zahl). HAProxy hält die Seite in seinem Puffer
  (`tune.bufsize`, 16.384 Bytes). Gemessen mit 2.4 bis 3.4: ab 15.361 Bytes
  warnt `haproxy -c`, nimmt die Seite aber an, und ab rund 16.160 Bytes
  antwortet HAProxy dem Besucher mit 500. Diese zweite Grenze sieht keine
  Prüfung von HAProxy, deshalb prüft Strix jede Seite vor dem Speichern selbst.
- **Ein geändertes Design wirkt sofort, eine geänderte Darstellung auch.**
  Speichern schreibt die drei Seiten mit (`page-design-apply.ts`), wenn die
  Konfiguration auf sie verweist, mit Sicherung, `haproxy -c`, Reload und
  Rückstellen bei einem Fehlschlag. Dasselbe tut das Speichern unter
  „Darstellung" und der Start von Strix (`followPageChanges`, siehe „Nachziehen
  ohne Rückfrage" bei den Fehlerseiten). Die Seiten der Passwortabfrage gehören
  immer Strix: von Hand geändert werden sie nicht, und jede Abweichung wird
  ersetzt.
- **Die Dateien müssen liegen, bevor `haproxy -c` läuft.** Fehlt eine, lehnt
  HAProxy die ganze Konfiguration ab. `stageAndCheck` stellt sie deshalb vor
  JEDER Prüfung sicher, sobald die Konfiguration darauf verweist, nicht nur beim
  Anlegen einer Sperre: sonst scheiterte ein Jahr später das Ändern einer fremden
  Backend-Adresse daran, dass jemand das Verzeichnis aufgeräumt hat. Verglichen
  wird über die Prüfsumme, geschrieben nur bei einer Abweichung, und zwar im
  gespeicherten Design (`activeDesign`, beim Start aus der Datenbank gelesen).
  So kommt auch eine geänderte Fassung der Seite mit dem nächsten Vorgang an.
  Aufgeräumt wird nicht.

**Geprüft wird gegen ein echtes HAProxy, und zwar mit einem Skript**
(`pnpm haproxy:verify-pages`, braucht Docker). Die Tests halten fest, dass
geschrieben wird, was zurückgelesen wird. Ob HAProxy die Zeilen so versteht, wie
sie gemeint sind, können sie nicht sagen, und dort liegen die Fehler, die
niemand sieht: ein Passwort mit Umlaut, das der Browser anders kodiert, als der
Hash es erwartet, ergibt eine gültige Datei und eine Sperre, durch die niemand
kommt. Das Skript baut dieselbe Konfiguration wie der Betrieb, startet HAProxy
2.4, 2.8 und 3.0 damit und schickt, was ein Browser-Formular schickt. Es prüft
auch die Fehlerseiten (nächster Abschnitt) und liefert ein Design genau an der
Größengrenze aus, einmal mit der Passwortabfrage, einmal mit der 503 als
größter Seite, dazu eigenes HTML genau an der Grenze: alle müssen vollständig
und mit ihrem Status ankommen.
**Wer `passwordLockRules`, `renderErrorFile` oder das Design der Seiten
ändert, lässt es laufen.**

Die Größe der Konfiguration ist keine Grenze: sie geht als Heredoc in EINEM
Kommando an die Shell, und ein einzelnes Argument fasst unter Linux 128 KB (ein
gesperrter Eintrag trägt rund 1,6 KB mehr als ein offener). `lib/ssh.ts` gibt
ein Kommando ab 64 KB deshalb als Datei an `bash` statt als Argument
(`INLINE_LIMIT`).

### Die Sperre auf Benutzer: `lib/haproxy/user-lock.ts`

Die dritte Art: nur bestimmte Konten von Strix kommen durch (`userLock`, in der API
`lockUsers` und `lockGroups`). Gedacht für alles, was einzelnen Menschen gehört, wo ein gemeinsames Passwort
zu wenig ist, weil sich niemand daraus wieder herausnehmen lässt. Eine Art je Eintrag, wie
bei der Passwortsperre, beides zusammen geht nicht.

**Strix stellt aus, HAProxy prüft.** Nach der Anmeldung bekommt der Browser einen Cookie, den
HAProxy bei jeder Anfrage selbst nachrechnet. Steht Strix still, bleiben Angemeldete drin.

```
cookie = strix_user=<konto>.<stand>|<bis>|<siegel>
siegel = HMAC-SHA256(schlüssel, "<konto>.<stand>|<bis>|<ziel>")
```

- **`stand` hängt am Hash des Passworts**, an den verbundenen Anbietern und an der letzten Sperre des
  Kontos (`generationOf`). In `haproxy.cfg` stehen die erlaubten Konten mit
  ihrem heutigen Stand: ein neues Passwort oder ein entferntes Konto ändert die Zeile, und
  jeder alte Cookie gilt nicht mehr. Sonst wäre eine Anmeldung sieben Tage lang nicht
  zurückzunehmen.
- **Eine Benutzergruppe steht mit ihren heutigen Mitgliedern da**, in eigenen Zeilen, die mit
  `|<gruppe>` beginnen: dem Trennzeichen des Cookies kann kein Feld gleichen. HAProxy prüft damit
  jeden einzeln. Verlässt jemand die Gruppe, ist er draußen, und die übrigen bleiben angemeldet. Der
  Preis: kommt jemand neu dazu, lädt HAProxy einmal neu. Wer sich zum ersten Mal anmeldet, wartet
  darauf (`isListed`, `letIn`), sonst liefe er im Kreis. Lange Listen verteilen sich auf mehrere
  Zeilen, HAProxy liest 64 Wörter je Zeile.
- **`ziel` steht im Siegel**, damit der Cookie einer Website keine andere öffnet. Jedes Ziel
  bekommt den Cookie seiner Besucher mitgeschickt und könnte ihn sonst woanders benutzen.
- **Ein Schlüssel je Datei**, in `haproxy.cfg`. An den Browser geht er nie
  (`withoutLockSecret`), wie Hash und Cookie-Wert der Passwortsperre.
- **Die Anmeldung läuft unter der Domain der Website** (`/.strix/anmelden`,
  `/.strix/abmelden`), nicht unter der von Strix: die Oberfläche ist oft nur intern
  erreichbar, die Besucher kommen von außen. Das Backend `strix_login` leitet diese zwei
  Pfade an `/api/access/login` und `/api/access/logout` weiter, dazu die Rückkehr vom Anbieter
  ([`betrieb.md`](betrieb.md), „Anmeldung über OIDC“) an `/api/access/return`. **Genaue Pfade, nie ein
  Anfang:** hinter einem Anfang läge die ganze Oberfläche offen.
- **Wer eine Seite aufruft, wird zur Anmeldung geschickt, alles andere bekommt 401.** Ein
  Formular oder ein Programm könnte mit einer Umleitung nichts anfangen. Programme, die sich
  nicht im Browser anmelden (Apps, Webhooks), kommen deshalb nur über eine Ausnahme durch,
  siehe unten.
- **Die Sperre zählt nur vollständig** (`readUserLock`), wie die Passwortsperre: jede Regel
  und die Weiche zur Anmeldung müssen so dastehen, wie das Modul sie schriebe, sonst ist der
  Eintrag nur lesbar.
- **Ist kein erlaubtes Konto übrig, bleibt die Sperre** und niemand kommt durch. In der Zeile
  steht dann `|`, das Trennzeichen des Cookies, dem kein Feld gleichen kann. Eine Website, die
  sich öffnet, weil ein Konto entfernt wurde, wäre das Gegenteil des Gewünschten.
- **`--` vor den Kennungen** in der Regel: eine mit einem Strich am Anfang läse HAProxy sonst
  als Option.
- **Ein Aufrufer, der das Feld nicht kennt, ändert nichts** (`INHERIT_USERS`).
- **HAProxy ab 2.4**, wie die Passwortsperre.

**Angleichen an die Konten.** `syncAccess` läuft in `stageAndCheck` vor jeder Prüfung: jeder
Vorgang am Proxy bringt die Datei nebenbei auf den Stand der Konten. Damit ein neues Passwort
nicht auf den nächsten Vorgang warten muss, stößt `lib/haproxy/site-access-refresh.ts` einen
an, kurz nach jeder Handlung an Konten und dazu alle fünf Minuten: `strix-admin
reset-password` läuft am Server vorbei und meldet sich nicht. Die Fassung trägt die Ursache
`users`. Derselbe Takt bringt nach einem Update die Schutzregeln auf die heutige Fassung
([`schutzregeln.md`](schutzregeln.md), „Nach einem Update"), mit der Ursache `upgrade`. Auf einem Folgeknoten geschieht das nicht, dort kommt die Datei fertig vom
Hauptknoten.

**Die Anmeldung selbst** (`lib/auth/site-login.ts`, `site-access.ts`) nimmt dieselben Konten,
Passwörter und zweiten Faktoren wie die Oberfläche, auch Konten der Art „Nur Websites"
([`betrieb.md`](betrieb.md), „Rollen der Konten"). Begrenzt sind 30 Versuche je Adresse und
20 je Konto in 15 Minuten, mehr als an der Oberfläche, weil ein Büro sich eine Adresse teilt.
Fehlschläge zählen in denselben Tageszähler je Konto wie dort (`login-guard.ts`): sonst bekäme
ein Angreifer mit jeder Website neue Versuche. Zwischen Passwort und Code trägt der Browser
einen versiegelten Zettel, der fünf Minuten gilt. Vom Rumpf liest Strix höchstens 16 KB
(`readForm`): den Pfad erreicht jeder ohne Anmeldung. Die Rücksprungadresse muss ein Pfad derselben
Website sein (`safeReturn`). Im Protokoll stehen `login` und `login_failed` mit dem Namen der
Website.

**Geprüft** mit `pnpm haproxy:verify-access` (Docker: HAProxy 2.8, 3.0 und die mitgelieferte
Fassung) und `tests/haproxy/user-lock.test.ts`. Wer die Regeln oder das Siegel ändert, lässt
beides laufen: rechnen Strix und HAProxy verschieden, kommt niemand mehr hinein.

### Den Benutzer an das Ziel weitergeben: `lib/haproxy/user-headers.ts`

Ein Ziel mit Sperre auf Benutzer bekommt auf Wunsch mit jeder Anfrage, wer angemeldet ist
(`userHeaders`): `Remote-User` und `Remote-Email` mit der E-Mail-Adresse, `Remote-Name`,
`Remote-Groups` mit den Benutzergruppen, durch Kommas getrennt. Die Namen sind je Ziel änderbar.
Strix kennt keinen Benutzernamen neben der E-Mail-Adresse, deshalb steht sie in beiden.

- **Entfernt wird immer, gesetzt nur mit Anmeldung.** `del-header` steht in jedem Backend des Ziels,
  auch in denen der Pfad-Regeln, und gilt für offene Pfade, ausgenommene Adressen und am Captive
  Portal angemeldete. Ein Muster trifft jede Schreibweise, die eine Anwendung gleichsetzt
  (`strip-headers.ts`): groß und klein, `_` oder ein anderes Zeichen statt `-`, jedes Vorkommen. Die
  üblichen vier Namen fallen auch dann weg, wenn eigene eingestellt sind.
- **„Durchgelassen“ ist nicht „angemeldet“.** `txn.strix_user_ok` setzt auch jede Ausnahme, und
  `txn.strix_user` steht schon da, bevor der Cookie geprüft ist. Mit dem Zusatz merkt sich die Sperre
  deshalb in `txn.strix_signed_in`, dass er stimmt, und nur daran hängen die Kopfzeilen. Ohne den
  Zusatz steht keine Zeile anders da als vorher.
- **Der Zusatz bleibt, wenn die Sperre wechselt oder wegfällt** (`replaceService`). Die Anwendung
  dahinter glaubt den Kopfzeilen weiter. Fielen die Zeilen mit der Sperre weg, gäbe sich ab diesem
  Moment jeder Besucher als ein anderer aus. Weg geht er nur ausdrücklich, neu einschalten lässt er
  sich nur, wo sich Benutzer anmelden.
- **Der Cookie trägt nur die Kennung des Kontos**, den Rest liest HAProxy aus
  `/etc/haproxy/strix-identity/users.map` (`map_str`). Stünden Name und Gruppen im Cookie, gälten sie bis
  zur nächsten Anmeldung. Stünden sie in `haproxy.cfg`, wäre jeder neue Name eine Fassung und ein
  Neuladen. In der Liste stehen nur Konten, die an ein Ziel mit dem Zusatz dürfen (`forwardedPeople`).
- **Werte stehen kodiert in der Liste**, `url_dec` löst sie erst in der Kopfzeile auf. Ein `|` im Namen
  verschiebt so kein Feld. Steuerzeichen fallen vorher weg, sonst begänne ein Zeilenumbruch eine
  zweite Kopfzeile, ein Komma im Namen einer Gruppe wird zum Leerzeichen. Beim Ziel kommt UTF-8 an.
- **Ein neuer Name gilt ohne Neuladen** (`user-headers-refresh.ts`): Strix vergleicht mit dem, was
  HAProxy geladen hat, und tauscht die Liste in einem Schritt (`prepare map`, `commit map`). Verglichen
  wird nicht mit der Datei, denn die schreibt auch ein Vorgang neu, der danach scheitert.
- **Die Datei schreibt `prepareConfig` vor jeder Prüfung** (`WRITTEN_BY_RUN`), sie geht mit der Sicherung
  und mit dem Abgleich mit. Ein Folgeknoten lädt nach einem neuen Namen deshalb einmal neu.
- **Was nicht geht:** ein Client kann hinter dem Rumpf einer Anfrage noch Kopfzeilen schicken (Trailer).
  HAProxy reicht sie als Trailer weiter, und eine Anwendung darf sie nicht zu den Kopfzeilen nehmen.
  Verwerfen kann HAProxy sie erst in neueren Fassungen als 3.0.

**Das Ziel darf nur über Strix erreichbar sein.** Wer es direkt aufruft, setzt die Kopfzeilen selbst. Das
steht als Warnung im Formular, prüfen kann Strix es nicht.

**Geprüft** mit `pnpm haproxy:verify-headers` und `tests/haproxy/user-headers.test.ts`.

### Ausnahmen von der Sperre: `lib/haproxy/lock-exceptions.ts`

Drei Listen je Ziel, für alle drei Arten der Sperre dieselben: `bypassIps` (kommt immer durch),
`deniedPaths` (immer 403) und `openPaths` (für jeden offen). Geprüft wird in dieser Reihenfolge,
danach die angemeldeten Adressen des Captive Portals ([`captive-portal.md`](captive-portal.md)), dann
entscheidet die Sperre.

- **`bypassIps` ist nicht `allowedIps`.** `allowedIps` ist eine eigene Art der Sperre: wer nicht
  darin steht, bekommt 403. Bei Benutzern und Passwort sieht er statt dessen die Anmeldung.
- **Bei der Sperre auf Adressen gelten gesperrte Pfade auch für `allowedIps`**, sonst täten sie
  dort nichts. Wer trotzdem hinein soll (das eine Gerät, von dem verwaltet wird), steht in
  `bypassIps`. Die Oberfläche nennt die Liste dort „Adressen mit vollem Zugriff".
- **Ein Pfad ist genau (`/health`) oder ein Anfang bis zum Schrägstrich (`/api/*`).** Ein Anfang
  ohne Schrägstrich ließe `/apifoo` durch und wird abgelehnt, ebenso `/*` und alles unter
  `/.strix/`.
- **Im Zweifel zu, in beide Richtungen.** HAProxy vergleicht den Pfad, wie er ankommt, die
  Anwendung löst `..`, `%2e` und `//` oft selbst auf. Ein offener Anfang gilt deshalb nur, wenn es
  am Pfad nichts aufzulösen gibt. Der Preis: `/api/a%2Fb` bleibt gesperrt. Ein gesperrter
  Pfad gilt dagegen auch kodiert, doppelt kodiert, mit `//`, mit `;parameter` und in jeder Groß- und
  Kleinschreibung (Express und IIS unterscheiden sie nicht), und `/admin/*` meint auch `/admin`.
- **Sobald ein Pfad gesperrt ist, bekommen `..`, Rückstrich, Steuerzeichen und kaputte Kodierung auf
  der ganzen Domain 403.** Browser schicken das nicht, sie lösen `..` selbst auf.
- **Kaputte Kodierung und Nullbyte prüft eine eigene Regel vor den anderen.** An `%zz` scheitert
  `url_dec`, und bei `%00` endet für den Mustervergleich der Text: in beiden Fällen träfe die Regel
  darunter nicht, und der gesperrte Pfad wäre offen.
- **Durchgelassen heißt eine Variable** (`txn.strix_user_ok`, `txn.strix_lock_ok`,
  `txn.strix_ip_ok`), keine ACL: so gibt es keinen neuen Namen, der beim Entfernen mitgehen müsste. Ohne Ausnahme steht keine Zeile
  mehr da als früher, bestehende Dateien lesen sich unverändert.
- **Gelesen wird aus den Regeln selbst**, und nur vollständig, wie die Sperren.
- **Fehlt ein Feld beim Ändern, bleibt die Liste** (`replaceService`), auch wenn die Art der
  Sperre wechselt. An einem Ziel ohne Sperre ist eine Ausnahme ein Fehler: still weggelassen stünde
  ein gesperrter Pfad offen.
- **Am Ziel der Oberfläche gibt es keine gesperrten Pfade** (`refuseSurfaceLockout`): sie gelten auch
  für Angemeldete und erlaubte Adressen und träfen leicht eine Route, die Strix selbst braucht.
- **Die Bot-Prüfung ist davon unabhängig.** Steht sie am Ziel, trifft sie auch offene Pfade. Ihre
  Ausnahmen stehen unter „Schutzregeln".

Die Fälle stehen einmal in `tests/helpers/lock-paths.ts` und laufen im Test gegen dieselben Muster in
JavaScript, in `pnpm haproxy:verify-access` gegen HAProxy. Das Nullbyte fiel nur dort auf.

### Eigene HAProxy-Zeilen: `lib/haproxy/custom-lines.ts`

Für alles, wofür es kein Feld gibt, unter „Erweitert". Zwei Felder, in der Datei je zwischen
`# BEGIN EIGENE ZEILEN <id>` und `# END EIGENE ZEILEN <id>`:

- **`customBackend`** steht im Backend des Ziels, hinter allem, was Strix dort schreibt. Die Backends der
  Pfad-Regeln bekommen es nicht.
- **`customFrontend`** steht im Frontend, hinter der Sperre des Ziels und vor seinen Weichen. Nur
  `http-request`, und Strix setzt vor jede Alternative der Bedingung die ACL des Ziels: aus
  `deny if { path /a } || { path /b }` wird `deny if host_x { path /a } || host_x { path /b }`. Beim
  Zurücklesen fällt sie wieder weg. Gilt eine Alternative ohne sie, ist die Datei von Hand geändert und das
  Ziel nur lesbar.

**Unter einer Wildcard nimmt Strix die Domains anderer Ziele aus.** Die ACL von `*.kunde.example` trifft auch
`app.kunde.example`, und `http-request` läuft vor jeder Weiche: ohne Ausnahme antwortete eine Zeile der Wildcard
auch für das andere Ziel, im schlimmsten Fall für die Oberfläche. Vor der Anfangsmarke steht deshalb
`acl strix_others_<id>` mit diesen Domains, und jede Alternative beginnt mit `host_<id> !strix_others_<id>`.
`syncCustomFrontends` rechnet sie mit jedem Anlegen, Ändern und Entfernen eines Ziels neu, auch in einer Datei von
vorher. Der Name ist eine feste Kennung.

**Warum hinter der Sperre:** `http-request allow` beendet die Regeln eines Frontends. Davor stünde das Ziel
damit offen, danach hebt es nichts mehr auf. Umgehen ließe sich eine Sperre dann nur noch über den Host, denn
die Weichen kommen erst danach: wer ihn im Frontend ändert, landet hinter der Sperre eines anderen Ziels.
Deshalb ist das verboten. Im Backend ist das Ziel gewählt, dort darf es sein.

**Geprüft wird, was HAProxy liest**, nicht, was dasteht: `"backend"`, `\x62ackend` und `lu\a.x` sind für
HAProxy dasselbe wie ohne Anführungszeichen und Schrägstriche (`bare`). Verboten sind neue Abschnitte, Marken,
Vorverarbeitung (`.if`), Lua, Umgebungsvariablen (`"${X-Host}"` ergibt `Host`), ein `#` mitten in der Zeile (es
schnitte die Bedingung ab), offene Anführungszeichen, was Strix selbst schreibt, und jede Kennung von Strix.

**Ändern darf sie nur, wer „Alles" darf** (`guardCustomLines` in `api-actions.ts`): `http-request return file`
liefert jede Datei aus, die HAProxy lesen kann. „Reverse-Proxy" darf ein Ziel mit solchen Zeilen trotzdem
bearbeiten. Der Rumpf verliert sie dann, und im Lauf gelten die, die dort stehen: sonst schriebe ein altes
Formular einen Stand zurück, den jemand inzwischen geändert hat.

**Vor dem Speichern** baut `previewService` (`custom-check.ts`) die ganze Datei und lässt sie prüfen. Eine
Beanstandung kommt an die Zeile im Formular zurück (`sortComplaints`), sonst steht der Unterschied da, den der
Lauf schreibt.

### Die Fehlerseiten

Was ein Besucher sieht, wenn ein Ziel nicht antwortet (502, 503, 504), eine
Domain unbekannt ist oder die Sperre auf Adressen greift (403). Alles dazu
steht auf EINER Seite, `/reverse-proxy/fehlerseiten`: links das Design, rechts
die Vorschau, darunter welche Fehlerdateien die Konfiguration nennt und ein
Knopf, der sie auf den Stand des gespeicherten Designs bringt
(`lib/haproxy/error-pages.ts`, `ErrorPagesPanel`). Der Aufbau kommt aus
`ui/static/page.ts` (`renderErrorPage`): dieselbe Karte wie die Anmeldung, mit
Logo, Code, Überschrift, Satz, Knopf und Umschalter der Sprache. „Zurück“ erscheint
nur, wenn der Besucher von einer anderen Seite derselben Domain kam (`BACK_LINK`):
sonst führte es auf dieselbe Fehlerseite.
Passwortabfrage und Bot-Prüfung sind dieselbe Karte mit anderem Inhalt.

**Beide Sprachen stehen in jeder Seite** (`both`, `say`). Zwei Auswahlknöpfe
blenden per CSS eine aus, das geht ohne JavaScript. Ein kleines Skript merkt
sich nur die Wahl (`localStorage`, je Domain). „Sprache der Vorgabetexte“ sagt,
welche zuerst gilt. Ein eigener Text steht in jeder Sprache so da, wie ihn jemand
geschrieben hat; gleicht er der Vorgabe, bleibt er zweisprachig (`ownOr`).

Eine Fehler-ID gibt es mit Absicht nicht: die Dateien sind fest, HAProxy setzt
nichts ein, und mit Code, Domain und Uhrzeit findet sich die Anfrage im Log.

**Drei Arten** (`PageDesign.mode`, oben auf der Seite als Karten):

- **Standard** (`standard`, Vorgabe): die Seite von Strix, mit Logo, Name und
  Akzentfarbe aus der Darstellung, siehe „Die Darstellung". Wählbar ist nur die
  Sprache der Vorgabetexte.
- **Selbst gestalten** (`designed`): dieselbe Seite mit eigenen Farben, Logo,
  Name, Fußzeile und Texten, siehe „Das Design“. Was dort nicht gesetzt ist,
  kommt aus der Darstellung.
- **Eigene HTML-Datei** (`custom`, `lib/haproxy/custom-page.ts`): eine Datei
  für alle Fehlerseiten, unverändert ausgeliefert, ohne Darstellung, siehe
  unten.

Die Felder der anderen Arten bleiben beim Wechsel gespeichert, was gilt, sagt
nur `mode` (`builtInDesign`). Eine Zeile ohne `mode` (von vor der Wahl) ist
`designed`, wenn sie eigene Farben, Logo, Name, Fußzeile oder Texte trägt, sonst
`standard`: beides schreibt dieselben Seiten wie vorher.

**Die Seite von Strix** steht in der Schrift des Systems (`system-ui`,
`-apple-system`, `Segoe UI`, Roboto, Helvetica, Arial). Eine Webschrift kann sie
nicht laden, und für eine eingebettete fehlt der Platz; die frühere Serif fiel
deshalb fast überall auf Times zurück. **Hell und dunkel** folgt
`prefers-color-scheme`, auch mit eigenen Farben: die dunkle Fassung rechnet `darkTokens` aus
ihnen (derselbe Farbton, dunkler Grund, heller Akzent mit dunkler Schrift darauf). Nur ein dunkler
eigener Hintergrund ist schon die eine Fassung, die gilt. Bis 1.1.5 schaltete jede eigene Farbe den
dunklen Modus ab, auch der Akzent aus der Darstellung. In der dunklen Fassung (und auf einem
eigenen dunklen Hintergrund) färbt CSS den Schriftzug des Logos hell. Ein eigenes Logo steht dort auf
einer weißen Fläche, außer es gibt eine helle Fassung (`logo.dark`): schwarze Schrift wäre sonst weg. Die
Vorschau zeigt beide Fassungen über `color-scheme` am `iframe`, unabhängig vom
Rechner, an dem jemand Strix bedient. Ändert sich die Vorlage, ändern sich die
Prüfsummen aller Seiten. Strix zieht eine solche Änderung selbst nach, siehe „Nachziehen ohne
Rückfrage“.

**Bewegung** kommt aus CSS und nur, wenn der Besucher sie nicht abgestellt hat: der Inhalt kommt nacheinander
herein, Knöpfe heben sich an. Nach dem Abschicken dreht sich im Knopf ein Kreis, das setzt das kleine Skript der
Seite. Die Seiten von Strix selbst (Portal, Anmeldung) zeigen dazu ein Zeichen, das sich zeichnet
(`staticSymbol`). Alles muss in die 15.000 Bytes passen, je mehr davon, desto weniger bleibt für ein Logo.

**Die Darstellung** (`lib/haproxy/page-brand.ts`, `page-theme.ts`): Logo, Name
und Akzentfarbe unter „System → Darstellung“ gelten auch hier.

- **Wer gewinnt.** „Standard“ nimmt alles aus der Darstellung. Bei „Selbst
  gestalten“ gewinnt, was dort gesetzt ist: eine eigene Akzentfarbe, ein
  eigenes Logo, „Kein Logo“, ein eigener Schriftzug. Steht das Logo auf der
  Vorgabe, heißt der Knopf dafür „Aus der Darstellung“. `designed` ohne eigene
  Werte und `standard` ergeben weiter dieselben Dateien. Die eigene HTML-Datei
  bleibt, wie sie ist; die Passwortabfrage daneben folgt der Darstellung.
- **Ohne Darstellung Byte für Byte wie vorher.** `PageBrand` ist dann `null`,
  und die Prüfsummen in `tests/haproxy/page-design.test.ts` gelten
  unverändert. Eine Pille oder ein Symbol für den Tab allein zählen nicht.
- **Was wohin geht.** Mit Logo: das Logo als Data-URI, der Name als
  Alternativtext, kein Zeichen von Strix. Ohne Logo, aber mit Name: der Name als
  Text an der Stelle des Logos. Mit einer Farbe allein: das Logo von Strix in
  dieser Farbe. Die Farbe ist die, die auch die Oberfläche zeigt
  (`readableAccent`, weiße Schrift mindestens 4,5:1). Eine helle Fassung des
  Logos steht nur auf einer Seite, die hell und dunkel dem System folgt
  (`followsSystem`): beide Bilder stehen in der Seite, CSS zeigt eines.
- **Die Größe.** Ein Logo der Darstellung darf 256 KB haben, eine Seite
  15.000 Bytes. `brandLogoFit` misst an den fertigen Seiten, die HAProxy
  bekäme (bei eigener HTML-Datei nur die Passwortabfrage): erst helles und
  dunkles Logo, dann nur das helle, sonst der Name als Text. Das Ergebnis gilt
  für alle Seiten zugleich, ein Logo auf der 503 und ein Name auf der
  Passwortabfrage sähen nach zwei Absendern aus. Die Seite „Fehlerseiten“ sagt
  es in einem Hinweis, statt still etwas wegzulassen, und ein zu großes Logo
  der Darstellung ist kein Grund, ein Design abzulehnen. Verkleinert wird
  nichts. Eine Datei, die allein größer ist als eine Seite, schickt die Route
  gar nicht erst an den Browser (`logoTooLarge`).
- **Woher die Seiten sie kennen.** Wie das Design: `loadPageDesign` liest die
  Darstellung mit und setzt sie für den Prozess (`activeBrand`), die Vorschau
  bekommt sie von `GET /api/haproxy/error-pages/design` und rechnet im Browser
  mit denselben Funktionen.
- **`page-theme.ts` importiert im Kreis** mit `error-pages.ts` und
  `lock-page.ts`: dort wird nach dem Aussehen gefragt, hier an ihren Seiten
  gemessen. Beides sind Funktionen, die erst beim Aufruf laufen. Rechnet eines
  der drei Module beim Laden etwas mit einem anderen aus, bricht das.

**Eigene HTML-Datei** (`custom-page.ts`):

- **Die Datei geht so hinaus, wie sie eingegeben wurde**, für jeden Status
  dieselbe. Strix setzt nichts ein und legt keinen Rahmen darum: kein Doctype,
  kein Titel, kein `noindex`, keine Platzhalter. CSS gehört in ein `<style>` der
  Datei. Eine erste Fassung trennte HTML (Inhalt von `<body>`) und CSS, legte den
  Rahmen selbst darum und setzte Status und Texte über `{{status}}`, `{{title}}`
  und `{{text}}` ein. Gewünscht war das Gegenteil: wer eigenes HTML hinterlegt,
  will genau diese Datei ausgeliefert sehen. Ein früher gespeichertes `css`
  fällt beim Lesen weg.
- Den Zeichensatz nennt der Kopf der Antwort (`Content-Type: text/html;
  charset=utf-8`), den Strix vor die Datei schreibt. Umlaute stimmen also auch
  ohne `<meta charset>` in der Datei.
- Gespeichert wird mit LF, ohne Steuerzeichen außer Tab, ohne Leerraum an den
  Enden: ein CR im Rumpf gäbe je nach Weg auf die Platte eine andere Prüfsumme.
- **Die Größe:** dieselbe Grenze wie beim Design, 15.000 Bytes je fertiger
  Datei samt Kopfzeilen (`PAGE_MAX_BYTES`, `designSizeError`). Eine Datei über
  dieser Zahl lehnt schon `parsePageDesign` ab. Abgelehnt wird sonst nur eine
  leere Datei. Formular und Route rufen
  dieselben Funktionen, die Meldung ist dieselbe. Die Route liest höchstens
  128 KB Rumpf.
- Geprüft wird nur, wenn `custom` gewählt ist: eine leere Datei hält das
  Speichern bei einer anderen Art nicht auf.
- Nicht geprüft und nicht verändert wird, was das HTML tut. Ein Skript bleibt
  stehen (wer Strix bedient, bestimmt ohnehin, was der Proxy ausliefert), ein
  Bild oder eine Schrift von einer anderen Adresse lädt der Browser des
  Besuchers nach. Die Vorschau zeigt die Seite im `sandbox` ohne Skript.
- **Die Passwortabfrage bleibt die von Strix.** Sie braucht ein Formular, das
  die Regel in `haproxy.cfg` versteht, und eine Vorlage dafür wäre ein zweiter
  Ort, an dem das Feld `LOCK_FIELD` stimmen muss.

**Das Design** (`lib/haproxy/page-design.ts`, gespeichert in der Collection
`page_design`, eine Zeile, samt Art und eigenem HTML) gilt bei „Selbst
gestalten“ für Fehlerseiten und Passwortabfrage zugleich:

- Einstellbar: drei Farben (Akzent, Hintergrund, Text; alles Weitere wie Fläche
  der Karte, Rahmen, gedämpfter Text, Schrift auf dem Knopf wird daraus
  abgeleitet), das Logo (das von Strix, ein eigenes als SVG, PNG, JPEG oder WebP,
  oder keines), ein Name daneben, eine Fußzeile, je Fall Überschrift und Text,
  bei der Passwortabfrage auch der Knopf. Eine helle und eine dunkle Fassung
  kennen die Seiten nicht: ein dunkles Design ist ein dunkler Hintergrund.
- **Vorgabe heißt: nichts gesetzt, und daraus entsteht Byte für Byte die Seite
  von „Standard“.** `tests/haproxy/page-design.test.ts` hält die Prüfsummen
  fest: ändern sie sich, ist das eine Entscheidung, denn jede Installation sieht
  ihre Dateien danach als „Andere Seite“. Ein Text, der genau der Vorgabe
  entspricht, ist die Vorgabe.
- **Die Datei bleibt die Wahrheit.** Was HAProxy ausliefert, wird bei jedem
  Blick an der Datei abgelesen, nicht an der Zeile. Die Zeile sagt nur, was
  entstehen SOLL: aus einer fertigen Seite ließe sich nicht zurücklesen, welche
  Farbe gewählt war und welcher Text nur die Vorgabe.
- **Speichern heißt ausliefern** (`PUT /api/haproxy/error-pages/design`,
  `page-design-apply.ts`). Erst die Fehlerdateien über `updateErrorPages`, also
  denselben Weg wie der Knopf, dann die Seiten der Passwortabfrage, wenn die
  Konfiguration auf sie verweist. Jeder Teil sichert, prüft, lädt neu und
  stellt bei einem Fehlschlag seine eigenen Dateien zurück. Scheitert das
  Ausliefern, bleibt das Design gespeichert: die Dateien stehen dann wieder wie
  vorher, gelten als „Andere Seite", und der Knopf versucht es erneut. Weichen
  vor dem Speichern Dateien vom gespeicherten Stand ab (eine Seite von Hand),
  fragt die Seite nach, denn sie werden mit ersetzt. „Zurück auf das Design von
  Strix" ist `DELETE` auf dieselbe Route.
- **Die Vorschau ist das Ergebnis, keine Nachbildung.** Sie rechnet im Browser
  mit denselben Funktionen, mit denen die Route schreibt (`design-pages.ts`), und
  zeigt das Dokument in einem `iframe` mit leerem `sandbox` über `srcDoc`: ohne
  Skript, ohne Formular, ohne Zugriff auf die Sitzung, und das `<style>` der
  Seite färbt die Oberfläche nicht um. Die CSP der Oberfläche musste dafür nicht
  geändert werden (`style-src 'unsafe-inline'` und `img-src data:` gab es schon).
- **Eingaben werden geprüft, nicht gedeutet.** Farben nur als `#rrggbb`, sonst
  geht nichts in das `<style>`. Texte in einer Zeile mit Höchstlänge, maskiert
  beim Schreiben. Das Logo wird am Inhalt erkannt (die ersten Bytes, bei SVG der
  Anfang des Dokuments, ein DOCTYPE mit eigenen Entitäten fällt durch), nicht an
  Endung oder angegebenem Typ, und steht als Data-URI in einem `<img>`: dort
  führt ein SVG kein Skript aus und lädt nichts nach. Ein SVG geht
  prozentkodiert hinein, wenn das kürzer ist als Base64.
- **Die Größe ist die Grenze von HAProxy, nicht unsere.** Jede fertige Seite
  darf samt Logo höchstens 15.000 Bytes haben (`PAGE_MAX_BYTES`, Herleitung im
  Abschnitt zur Passwortsperre und im Kopf von `page-design.ts`). Die Seite
  zeigt die größte Seite gegen diese Zahl, ein zu großes Logo wird beim Wählen
  abgelehnt, und die Meldung nennt, wie groß die Datei mit den jetzigen Texten
  sein darf (`logoByteBudget`). Die Route prüft dasselbe noch einmal. Strix
  verkleinert kein Bild und installiert dafür nichts: ein Bild, das hier nicht
  passt, wäre nach einer stillen Verkleinerung ein Ergebnis, das niemand
  gesehen hat.
- Der Start (`lib/bootstrap.ts`) liest das Design, bevor er fehlende Dateien
  anlegt, und setzt es für den Prozess (`activeDesign`): daraus entstehen auch
  die Seiten der Passwortsperre bei jedem Schreibvorgang.

- **Geschrieben wird nur, worauf `haproxy.cfg` schon verweist.** Der Knopf
  legt keine Fehlerdatei an und schreibt keine `errorfile`-Zeile. Welche Fehler
  HAProxy mit einer eigenen Seite beantwortet und wo die Dateien liegen,
  ist eine Einrichtung, und die steht in der Datei. Dieselbe Regel wie beim
  Marker der globalen Einstellungen: ohne Zeile wird nichts angeboten.
  Die Einrichtung selbst macht der Start (`lib/bootstrap.ts`): fehlende
  Dateien entstehen unter `/etc/haproxy/errors/<status>.http` (`errorFiles()`),
  und die Grundkonfiguration nennt sie im `defaults`-Block. Vorhandene Dateien
  und eine vorhandene `haproxy.cfg` bleiben dabei unberührt.
- **Der Status kommt aus der DATEI, nicht aus der Zeile.**
  `errorfile 503 /etc/haproxy/errors/404.http` ist kein Tippfehler, sondern ein
  verbreiteter Griff: ein Backend ohne Server antwortet mit 503, und über die
  Fehlerdatei wird daraus die Seite „unbekannte Domain" mit Status 404. Nach der
  Zahl in der Zeile geschrieben würde aus der 404 eine 503. Was eine Datei ist,
  sagt ihre eigene erste Zeile (`HTTP/1.0 404 Not Found`), und der Status bleibt
  beim Neuschreiben derselbe. Eine Datei ohne lesbare Statuszeile bleibt, wie sie
  ist.
- **Nur unter `/etc/haproxy/`** (`isManageableErrorFile`). Der Pfad kommt aus
  einer Datei, die jeder von Hand ändern darf, und geht in ein Kommando, das als root schreibt:
  `errorfile 503 /etc/shadow` darf nicht dazu führen, dass diese Datei
  überschrieben wird. Alles andere wird angezeigt und nicht angefasst, und auch
  nicht gelesen.
- **Die bisherige Seite bleibt liegen.** Vor dem Schreiben entstehen zwei
  Sicherungen daneben: `.strix-original` genau einmal (die Seite von Hand, sie wird
  von späteren Läufen nicht überschrieben) und `.strix-previous` bei jedem Lauf (der
  Stand, auf den dieser eine Vorgang zurückstellt).
- **Nach dem Schreiben wird geprüft, und bei einem Fehlschlag zurückgestellt.**
  HAProxy liest die Dateien beim Laden ein. Eine kaputte lässt es die ganze
  Konfiguration ablehnen, und das fiele erst beim nächsten Neustart auf. Also
  `haproxy -c`, dann Reload, und scheitert eines von beiden, kommen alle Dateien
  zurück.
- **Eine Fehlerdatei ist eine rohe HTTP-Antwort mit CRLF, und sie geht als Base64
  ins Kommando.** Ein Heredoc wie bei der Konfiguration verliert die
  Wagenrückläufe (unter Git Bash; verlassen will man sich darauf auf keiner
  Shell). Was dann dasteht, hat eine andere Prüfsumme als das, was hier
  entstand, und gälte bei jedem Blick als „andere Seite".
  `tests/haproxy/error-pages.test.ts` lässt eine echte Bash das nachrechnen.
- **Ohne `Content-Length`.** HAProxy rechnet sie beim Laden aus, und eine
  hingeschriebene Zahl wäre die eine Stelle, an der die Datei nach der nächsten
  Textänderung nicht mehr stimmt.
- **Synchron und nicht als abgekoppelter Lauf**, wie die DNS-Zugangsdaten: kein
  Zertifikat, keine neue Konfiguration. Die Schritte kommen in der Antwort zurück
  und stehen im Audit, in der Historie der Läufe stehen sie nicht.
- **Eine neue Fassung der Seiten zieht Strix selbst nach**, wenn die Datei von
  Strix stammt, sonst zeigt sie sich als „Andere Seite" und der Knopf schreibt
  sie neu. Siehe den nächsten Absatz.

**Nachziehen ohne Rückfrage** (`followPageChanges` in `page-design-apply.ts`):
ändert ein Update von Strix die Standardseite, oder ändert jemand die
Darstellung, schreibt Strix die Fehlerdateien neu, die es selbst hinterlassen
hat. Ausgelöst beim Start (`lib/bootstrap.ts`, 20 Sekunden danach und ohne den
Start aufzuhalten: beim ersten `compose up` startet HAProxy erst, wenn Strix
bereit ist) und nach dem Speichern unter „Darstellung“. Ein geändertes Design
braucht das nicht, sein Speichern schreibt ohnehin alles und fragt vorher.

- **Was Strix hinterlassen hat, steht in der Collection `page_files`**
  (`page-files.ts`): je Pfad die Prüfsumme des zuletzt Geschriebenen, vermerkt
  nach jedem erfolgreichen Schreiben (nach `haproxy -c` und Reload) und beim
  ersten Anlegen. Ein gescheiterter Vorgang stellt die Dateien zurück und
  vermerkt nichts.
- **Die Regel** (`isOwnErrorFile`): gibt es einen Eintrag, wird die Datei nur
  geschrieben, wenn sie ihm genau entspricht. Jede Abweichung hat jemand anderes
  geschrieben, und eine Seite von Hand wird nicht ohne Rückfrage ersetzt. Ohne
  Eintrag (eine Installation von vor dieser Fassung) nur, wenn die Datei Byte
  für Byte eine Standardseite einer früheren oder der jetzigen Fassung ist
  (`page-history.ts`, de und en, gerechnet über jeden Commit: es gab zwei
  frühere Fassungen). Dateien aus einem früheren „Selbst gestalten“ ohne
  Eintrag kennt Strix nicht und lässt sie stehen.
- **Warum das sicher ist.** Ersetzt wird nur, was nachweislich von Strix stammt
  und seitdem niemand angefasst hat: dieselbe Prüfsumme wie beim Schreiben, oder
  eine Seite, die Strix selbst so ausgeliefert hat. Was dabei verloren gehen
  kann, ist also nur eine ältere Fassung von Strix. Der Weg ist derselbe wie
  beim Knopf: nur unter `/etc/haproxy/`, Sicherung `.strix-previous` und
  `.strix-original`, `haproxy -c`, Reload, bei einem Fehlschlag alles zurück.
  Läuft HAProxy beim Start noch nicht, scheitert der Reload, die Dateien
  stehen wie vorher, und der nächste Start versucht es wieder. Die eigene
  HTML-Datei ändert sich mit der Darstellung nicht und gilt deshalb gar nicht
  erst als abweichend.
- **Protokoll.** Was geschrieben wurde und was als Seite von Hand stehen
  blieb, steht im Log (`[fehlerseiten]`) und im Audit (`haproxy_error_pages_updated`
  bzw. `…_failed`, beim Start als `scheduler`, nach der Darstellung als der
  Benutzer, der gespeichert hat). Hat sich nichts geändert, steht nichts im
  Audit.
- **Ändert sich die Standardseite**, kommen ihre neuen Prüfsummen nach
  `page-history.ts`, die alten bleiben. `tests/haproxy/page-files.test.ts`
  scheitert, solange die jetzige Seite dort fehlt.
- **Die 404 heißt hier anders als im Baustein `ui/static/page.ts`.** Auf dem Proxy meint sie die ganze
  Domain („Unter dieser Adresse ist nichts eingerichtet"), und „Zur Startseite"
  führte auf dieselbe Seite.

### Die Statistik: `/reverse-proxy/statistiken`

Was über HAProxy läuft, und wer zugreift. Zwei Fragen, **zwei Quellen**,
und daran hängt der ganze Aufbau der Seite.

**Die Zahlen kommen aus HAProxy selbst.** `show stat` über denselben
Stats-Socket, aus dem schon die Healthcheck-Marke kommt, liefert je Abschnitt
Anfragen, Statusklassen, übertragene Bytes, Antwortzeiten, Fehler,
Wiederholungen und die offenen Verbindungen. Nichts davon wird geschätzt und
nichts aus einem Log gezählt.

**Eine Kachel der Live-Werte führt dorthin, wo ihr Wert steht** (`?wert=`, `openMetric`), auch von der
Übersicht aus: zum Diagramm, bei „Offene Verbindungen“ dazu ins Fenster, wer gerade verbunden ist.

**Wer verbunden ist** (`lib/haproxy/connections.ts`), braucht zwei Quellen. `show sess` kennt nur
Verbindungen, über die gerade eine Anfrage läuft, mit Ziel. Wartende (der Browser hält seine Verbindung
noch Minuten offen) stehen nur in `ss`, dort ohne Ziel, und HTTP/3 fehlt dort, weil es UDP ist. Dieselbe
Verbindung erkennt man an Adresse und Port des Besuchers. Zusammen ist es die Zahl der Kachel (`scur` der
Frontends), geprüft gegen HAProxy 3.4. Eine leere Ausgabe von `ss` heißt unbekannt, das Fenster sagt es dann.

**Das ist die zweite Stelle, die diese CSV liest**, und beide sind absichtlich
verschieden breit: `parseStatsCsv` (`config.ts`) liest nur `status` je Server,
und `parseStatRows`
(`lib/haproxy/stats-parse.ts`) beide Sammelzeilen mit allem, was hier gebraucht
wird. Was sie teilen, ist die
eine Regel, die zählt: **die Spalten werden über
die Kopfzeile gefunden und nie über ihre Nummer.** HAProxy hängt zwischen den
Versionen Spalten an — eine feste Nummer läse auf der neueren Version eine andere
Zahl und meldete sie als Antwortzeit, und das fiele nie auf, weil eine plausible
Zahl herauskommt.

- **Es gibt eine Zeitreihe, weil `show stat` keine hat.** Die Ausgabe kennt nur
  Zähler seit dem Start des Prozesses. Ein Wert für ein Fenster ist die
  Differenz zweier Stände, und die müssen irgendwo stehen — sonst wäre jedes
  Öffnen der Seite ein Blick auf einen einzigen Punkt. Also `haproxy_metrics`,
  eine Runde **jede Minute** am Scheduler (`lib/scheduler.ts`). Für fünf Minuten
  spräche, ein Anfragenaufkommen sei eine Summe und
  verliere beim Zusammenfassen nichts. Das gilt für die Summe und nicht für die
  Form: eine Lastspitze über drei Minuten ist in einem Fünf-Minuten-Fenster kein
  Ausschlag mehr, sondern ein etwas höherer Wert. Der Preis dafür steht in der
  Aufbewahrung — vierzehn Tage
  (`HAPROXY_METRICS_RETENTION_DAYS`), weil es fünfmal so viele Zeilen sind.
- **Der Socket-Pfad wird gemerkt.** Er steht in `haproxy.cfg` und wird von dort
  gelesen und nicht geraten — nur nicht jedes Mal: die ganze Konfiguration im
  Minutentakt zu lesen wäre der teuerste Teil einer Runde, für eine Zeile, die
  sich praktisch nie ändert. Die
  Selbstheilung steckt in der Bedingung: liefert `show stat`
  über den gemerkten Pfad nichts, wird die Datei neu gelesen, und ein umgezogener
  Socket findet sich in der nächsten Runde von selbst.
- **Der Takt steht in `stats-series.ts` und nicht bei der Erfassung.** Die
  Live-Kennzahlen im Browser rechnen damit (`stats-live.ts`: Takt des Pollens,
  ab wann eine Runde veraltet ist); `stats-collect.ts` zieht über
  `lib/db` und `lib/ssh` Node-Module hinter sich her (`postgres`,
  `node:child_process`), und ein
  Import von dort in eine Client-Komponente fällt erst im Build auf.
  `stats-collect.ts` reicht die Konstante weiter, damit
  der Scheduler sie dort findet, wo der Rest seiner Erfassung steht.
- **Die erste Probe liefert `null` und nicht 0.** Sie hat keine Vorgängerin. Ein
  Balken der Höhe null behauptet „in diesem Fenster kam keine einzige
  Anfrage" — die Wahrheit ist „wir wissen es nicht". Dieselbe Regel bei einer zu
  großen Lücke (`MAX_GAP_MS`): eine saubere Summe über eine Auszeit von zwei
  Stunden, gezeichnet als EIN Punkt, wäre eine Spitze, die es nie
  gab.
- **Ein Reload wird an der LAUFZEIT erkannt und nicht am Rücksprung**
  (`StatSnapshot.uptimeSec`). Der Rücksprung ist der offensichtliche Fall und
  nicht der gefährliche: wird zwischen zwei Proben neu geladen und kommen danach
  mehr Anfragen als vorher gezählt waren, steigt der Zähler, die Differenz sieht
  plausibel aus und vergleicht trotzdem zwei verschiedene Prozesse. `Uptime_sec`
  aus `show info` verrät beides. Beide Abfragen gehen deshalb in **einem**
  Kommando über den
  Socket: zwischen zwei Kommandos läge ein Reload, nach dem die Laufzeit nicht
  mehr zu den Zählern passt.
- **Die Übersicht summiert die FRONTENDS, nicht die Backends.** Die Backends
  aufzuaddieren wäre falsch: eine Anfrage über eine Pfad-Regel zählt in deren
  eigenem Backend mit, und was das Frontend abweist, erreicht überhaupt keins.
  Umgekehrt liest der Drilldown auf einen Dienst ausdrücklich die
  BACKEND-Zeile — ein `listen`-Abschnitt (die TCP-Weiterleitungen) taucht unter
  EINEM Namen mit beiden Sammelzeilen auf, und ohne die Einschränkung käme jede
  seiner Sitzungen doppelt in die Summe.
- **Vier Spalten gibt es nur in einer BACKEND-Zeile**, und das ist die Falle
  daran: `qtime`, `ctime`, `rtime` und `ttime` stehen in einer FRONTEND-Zeile
  **leer**, ebenso `wretr`/`wredis`. Ein Frontend hat kein Ziel, also misst es
  keine Antwortzeit und wiederholt nichts. Die Übersicht liest aber die
  Frontends — ohne Weiteres blieben Antwortzeiten und Wiederholungen dort für
  immer leer, mit „keine Messwerte" darunter, was sich wie ein Fehler liest und
  keiner ist. `foldInBackends` trägt deshalb genau diese Felder aus den Backends
  nach; die Flussgrößen bleiben beim Frontend. `denied` und `errors` werden
  **addiert** statt ersetzt: `dreq`/`ereq` fallen an der Eingangsseite an,
  `dresp`/`econ`/`eresp` an der Zielseite, das sind verschiedene Ereignisse.
- **Drei Arten, ein Fenster zusammenzufassen, und der Mittelwert über alle
  Zeilen ist keine davon.** In einem Rasterfenster liegen mehrere Zeitpunkte
  *und* mehrere Abschnitte. Mengen (Anfragen, Bytes) werden über beides
  addiert. Momentanwerte (gleichzeitige Sitzungen) werden über die Abschnitte
  eines Zeitpunkts **addiert** und über die Zeitpunkte **gemittelt** — sonst
  wäre eine Stunde mit zwölf Proben zwölfmal so voll wie eine mit einer. Und
  HAProxys Mittelwerte werden mit den Anfragen der Zeile **gewichtet**:
  ungewichtet zöge ein Dienst mit drei Anfragen und 900 ms die Kurve so weit
  hoch wie einer mit zehntausend und 40 ms. Gerechnet wird das in
  `lib/haproxy/stats-series.ts` und nicht in der Route, damit es prüfbar ist.
- **Die erste Probe sieht aus wie ein Defekt und ist keiner.** Sie ist ein
  Zählerstand ohne Vorgängerin: die Momentanwerte stehen da, jede Differenz
  fehlt. Die Seite sagt das als eigene Fläche, solange weniger als zwei
  Rasterpunkte vorliegen (`samples`) — ohne den Satz stehen fünf Diagramme auf
  „keine Messwerte", und das liest niemand als „warte ein paar Minuten".
- **Gezeichnet werden Linien mit einer ungestapelten Fläche darunter**
  (`components/systems/MetricChart.tsx`, `area` ohne `stacked`). Zwei naheliegende
  Alternativen sind begründet und trotzdem falsch. Balken, mit dem Argument:
  ein Punkt ist die Summe über ein Fenster, eine Linie dazwischen behauptet
  einen Zwischenwert, den es nicht gibt. Nur teilt Recharts die Zeichenfläche
  unter den vorhandenen Punkten auf, und eine frische Zeitreihe mit drei Punkten
  wird damit zu Farbflächen über die halbe Kachel. Und ein
  Stapel für die Statusklassen, wegen der Zusammensetzung auf einen Blick — nur
  ist ein gestapeltes Band in `MetricChart` **deckend**, und damit stünde eine
  massive Farbfläche neben vier Diagrammen mit feinen Linien. Der Preis der
  Linien ist ehrlich: das Gesamtaufkommen ist nicht die Höhe eines Bandes, es
  steht als Kennzahl darüber.
  Die Fläche darunter ist kein Rückfall in den Stapel: ungestapelt zeichnet
  `TimeSeriesChart` je Reihe einen eigenen Verlauf, der nach unten ausläuft
  (bei drei und mehr Reihen oben 18 % Deckkraft). Die Flächen überlagern sich
  durchscheinend, keine trägt eine andere. Deckend ist nur `stacked`, und das
  bleibt draußen. Ohne `area` füllte `TimeSeriesChart` nur bis drei Reihen,
  „Anfragen nach Statusklasse" mit fünf stand deshalb als einziges Diagramm
  ohne Fläche da.
  „Verkehr" auf der Übersicht zeigt dieselben Reihen im selben Diagramm
  (`STATUS_SERIES` in `statistiken/format.ts`). Es war gestapelt, und dort liegt die
  Linie einer Klasse ohne Anfragen auf der Summe der anderen: null Serverfehler sahen
  so hoch aus wie die erfolgreichen Anfragen.
- **Die Live-Kennzahlen** (`components/reverse-proxy/LiveTraffic.tsx`) stehen
  oben auf der Übersicht und auf dieser Seite, eine Komponente für beide:
  Anfragen und Datenrate pro Sekunde, Antwortzeit der Ziele, offene
  Verbindungen, Anteil 5xx und 4xx, je mit der letzten halben Stunde als
  Verlaufslinie (`ui/charts/Sparkline.tsx`). Zwei Quellen: die **Zahlen** sind
  Sekundenwerte (nächster Punkt), die **Linien** und der Rückfall kommen aus
  `/api/haproxy/stats/live`, das dieselbe Tabelle wie die Zeitreihe liest und
  HAProxy nicht fragt. Die Route wird alle 15 s gepollt (`LIVE_POLL_MS`), damit
  eine neue Runde des Sammlers höchstens so spät erscheint.
  - **Gerechnet wird nach Runden, nicht nach Raster** (`lib/haproxy/stats-live.ts`).
    Eine Runde schreibt alle Zeilen mit demselben `collectedAt`, ihre
    Differenzen gelten seit der vorigen Runde, also ist deren Abstand das
    Fenster der Rate. Im Minutenraster lägen bei wanderndem Takt zwei Runden
    in einem Fenster, und die Rate verdoppelte sich für einen Punkt.
  - Fehlt einer Runde die Differenz (Reload), steht die Zahl der vorigen da,
    solange sie jünger als drei Takte ist. Ist die letzte Runde älter
    (`LIVE_STALE_MS`), stehen Striche: eine eingefrorene Rate sähe aus wie
    ruhiger Betrieb. Die Fehlerquote gilt für fünf Minuten, ohne Anfragen gibt
    es keine (Strich, nicht 0 %).
  - Im Drilldown (`?scope=`) alles aus der Backend-Zeile des Dienstes, sonst
    wie oben Flussgrößen aus den Frontends, Antwortzeit aus den Backends.
  - „Ziele erreichbar" ist keine Live-Kachel: der Zustand kommt aus
    `probeProxy` (Konfiguration und Socket) und steht auf der Übersicht als
    Kachel „Backend nicht erreichbar" darunter, im Takt der Übersicht.
- **Die Sekundenwerte** (`lib/haproxy/stats-sampler.ts`, gerechnet in
  `stats-seconds.ts`, Route `/api/haproxy/stats/live/now`). Mit nur dem
  Minutensammler war die Zahl auf einer Kachel, die „Live" heißt, bis zu einer
  Minute alt.
  - **Nachfragegetrieben.** Jede Abfrage der Kacheln (alle 2 s,
    `SECONDS_POLL_MS`) hält den Sampler am Leben, er liest HAProxy dann jede
    Sekunde (`SECONDS_SAMPLE_MS`). Kommt 30 s keine Abfrage (`SECONDS_IDLE_MS`),
    hört er auf. Ohne offene Seite bleibt es bei einer Abfrage je Minute.
    Versteckte Tabs fragen nicht (`usePolling`).
  - **Eine Schleife je Prozess, auf `globalThis`.** Fünf offene Tabs lesen
    denselben Puffer, HAProxy wird trotzdem einmal je Sekunde gefragt. Die
    Schleife wartet jede Probe ab, bevor sie die nächste plant: zwei Abfragen
    des Samplers am Socket gleichzeitig gibt es nicht. Die Runde des
    Minutensammlers kann daneben laufen, sie ist eine eigene Verbindung und
    stört nicht.
  - **`node:net` statt `socat`.** Der Stats-Socket liegt im geteilten Volume
    `/run/haproxy`, Strix erreicht ihn direkt wie `strix-ctl` den Master-Socket
    (`stats-socket.ts`). `show info;show stat` geht in **einer** Verbindung,
    damit zwischen Laufzeit und Zählern kein Reload liegt. Gemessen gegen
    HAProxy 3.0 mit 80 Abschnitten (40 Frontends, 40 Backends, 33 KB
    Antwort): **2,3 ms** je Probe im Median, rund 1 ms CPU in Node. Der Weg
    des Minutensammlers (bash, zweimal `socat`) braucht 9 ms und drei
    Prozesse; im Minutentakt egal, im Sekundentakt der größte Posten. Eine
    dauerhaft offene Verbindung (`prompt`) spart daneben nichts Messbares und
    hinge nach einem Reload am alten Prozess. Der Pfad kommt vom
    Minutensammler (`rememberedStatsSocket`) oder aus `haproxy.cfg`, gelesen
    höchstens alle 30 s, solange er fehlt; nach einem Fehlschlag wartet der
    Sampler 5 s.
  - **Nur im Speicher.** Die Proben bleiben fünf Minuten
    (`SECONDS_BUFFER_MS`, genau das Fenster der Fehlerquote) und gehen nicht
    nach `haproxy_metrics`. Die Zeitreihe bleibt beim Minutensammler: 86 400
    Zeilen je Abschnitt und Tag wären eine Tabelle für niemanden.
  - **Gerechnet aus Zählerständen, nicht aus Differenzen je Probe.** Eine
    Probe hält die rohen Zähler, jedes Fenster ist die Differenz zweier
    beliebiger Proben, und eine Pause des Samplers ändert an der Summe nichts.
    Ungültig macht sie nur ein Neustart von HAProxy dazwischen, und der wird
    geprüft wie beim Minutensammler: die Laufzeit muss mindestens um
    die vergangene Zeit gewachsen sein (`sameProcess`). Nach einer Pause von
    fünf Minuten oder zwei Vorgängen kurz hintereinander kann ein neuer Prozess
    schon länger laufen, als der alte bei der vorigen Probe lief, und „Laufzeit
    gesunken" sähe das nicht.
  - **Raten über 5 s** (`SECONDS_RATE_MS`), geteilt durch den echten Abstand
    der Proben. Eine einzelne Sekunde springt bei wenig Verkehr zwischen 0 und
    2 Anfragen, die Ziffern flackerten. Eine 0 ist hier eine Messung („keine
    Anfrage in fünf Sekunden") und wird angezeigt.
  - **Die Antwortzeit** gewichtet mit den Anfragen über die ganze Spanne der
    Proben, nicht über 5 s: in 5 s antwortet bei wenig Verkehr kein Ziel, und
    die Zahl fiele dauernd zurück.
  - **Die Fehlerquote** erst, wenn die Proben die fünf Minuten der Beschriftung
    abdecken. Vorher wäre eine 503 unter zwanzig Anfragen fünf Prozent; bis
    dahin steht die Quote aus den Minutenrunden da.
  - **Rückfall je Kennzahl** (`mergeLive`): Sekundenwert, sonst der aus der
    letzten Minutenrunde, sonst Strich. Ohne Socket zeigen die Kacheln genau
    das, was sie vor den Sekundenwerten zeigten. Ist die letzte Probe älter
    als 10 s (`SECONDS_STALE_MS`), gilt sie nicht mehr. Der Kopf sagt, welche
    Quelle gerade steht („Sekundenwerte, Stand …" gegen „Messung von …").
  - **Die Linien bleiben bei den Minutenrunden über 30 Minuten**, nicht beim
    Puffer. Eine Linie aus Sekundenwerten wäre bei wenig Verkehr ein Kamm aus
    Ausschlägen, finge nach jeder Pause leer an und reichte nur fünf Minuten
    zurück. Die halbe Stunde zeigt, ob gerade mehr los ist als vorhin, und
    das ist die Frage, die eine Linie neben einer Zahl beantworten soll.
  - Im Drilldown dieselbe Regel wie oben: alles aus der Backend-Zeile des
    Dienstes, nie aus dem gleichnamigen Frontend eines `listen`-Abschnitts.
- **Nachladen ist leise.** Die Zeitreihe hat keinen eigenen Takt mehr:
  `LiveTraffic` meldet eine neue Runde (`onRound`), und erst dann lädt die
  Seite sie nach. Ein Zeitraum von vierzehn Tagen wird so einmal je Minute
  gelesen und nicht alle fünfzehn Sekunden. Das Access-Log wertet die Seite
  alle zwei Minuten neu aus (`TRAFFIC_POLL_MS`), nie zwei Läufe zugleich, ohne
  Platzhalter; ein leiser Fehlschlag lässt die letzte Auswertung mit ihrem
  Zeitstempel stehen. Platzhalter gibt es nur beim ersten Laden und beim Wechsel
  des Dienstes, ein anderer Zeitraum tauscht die Zahlen aus.

**Der Weg zu einem einzelnen Dienst geht auf drei Arten**, und das ist Absicht:
über die Dienstliste unten, über die Auswahl oben rechts (die auch im Drilldown
noch alle Dienste kennt) und über den Statistik-Knopf auf der Zielkarte. Der trägt
`?dienst=<id>`, denselben Parameter, mit dem auch die Zertifikatsseite auf einen
Eintrag zeigt; die Adresse wandert beim Wechseln mit (`replace`, nicht `push` —
wer durch fünf Dienste klickt, will danach mit einem Schritt heraus).

**Pfade und die Log-Zahlen je Dienst gibt es nur im Drilldown.** Über alle
Dienste zusammen ist eine Pfad-Rangliste keine Auskunft: `/` steht dann für
dreißig verschiedene Websites. Erst innerhalb eines Dienstes gehören die Pfade
zueinander. Dasselbe für die Zahlen aus dem Log — welcher Dienst wie viel hatte,
sagt in der Übersicht schon die Dienstliste aus der Zeitreihe, und zwei Listen
derselben Sache aus zwei Quellen nebeneinander sind vor allem eine Frage danach,
welche denn nun stimmt.
- **Zusammengezählt wird in der Datenbank** (`metricSlotsSql` in
  `lib/db/metrics-query.ts`), nicht im Prozess und nicht im Browser. Vierzehn Tage
  im Minutentakt sind 20 160 Zeilen **je Abschnitt**, bei dreißig Zielen über eine
  halbe Million. Sie seitenweise zu holen dauerte für sieben Tage über eine Minute.
- **Ein abgeschlossenes Fenster wird einmal gelesen** (`stats-history.ts`): es
  ändert sich nie mehr. Aus der Datenbank kommen danach nur das angeschnittene Fenster
  am Anfang und die jüngsten Minuten, vierzehn Tage kosten so Millisekunden. Die Liste
  „Ziele“ rechnet aus demselben Speicher. Nach dem Start füllt ihn der Scheduler
  (`warmHistory`), zwei Tage je Anweisung, damit ein kleiner Server nicht in die Frist
  für eine Abfrage läuft.

**Jede Zeile führt weiter.** Land, Adresse, Status, Methode und Pfad öffnen ihre
Einzelheiten in einem Fenster vom Rand (`components/reverse-proxy/TrafficSheet.tsx`,
Route `/api/haproxy/traffic/detail`), „Alle anzeigen“ und die Kacheln „IP-Adressen“ und
„Länder“ die ganze Liste. Darin grenzt jede Zeile weiter ein: Deutschland, eine Adresse,
404. Die Ebenen und was sich noch aufteilen lässt, rechnet
`lib/haproxy/traffic-detail.ts`.

- **Eine Ebene ist ein Lauf desselben awk-Programms mit Filtern** (`AWK_PROGRAM`), keine
  eigene Auswertung: sonst stünden auf Karte und Fenster zwei Zahlen für dasselbe. Die
  Filter gehen über die Umgebung hinein, nie in den Programmtext, und werden als Text
  verglichen.
- **Eine Zeile, in der das Gesuchte nirgends steht, fällt sofort weg**, bevor awk sie in
  Felder zerlegt. Eine Adresse steht in wenigen Zeilen, ein Klick darauf kostet deshalb
  einen Bruchteil der ganzen Auswertung.
- **Ein Land kennt awk nicht.** Die Adressen kommen aus der Auswertung ohne Filter, die
  Länder-Tabelle wählt aus, und die Auswahl geht als Datei mit (`ipsOfCountry`).
- **Zu einer Adresse stehen Land und Betreiber ihres Netzes da** (`TrafficDetail.origin`,
  `lib/geoip/operators.ts`). Der Betreiber ist, wem das Netz gehört, nicht unbedingt, bei
  wem der Besucher Kunde ist. Kennt der Datensatz ihn nicht, steht das da.
- **Ein Pfad gehört zu seinem Ziel** (`Pin.backend`): `/` gibt es auf jeder Website. In
  den Einzelheiten stehen Pfade deshalb auch ohne gewählten Dienst, mit dem Ziel darunter.
- **Die Marken in der Ausgabe zählen nur auf eigener Zeile:** ein Besucher kann sie in
  einen Pfad schreiben.
- Geladene Ebenen bleiben gemerkt, solange das Fenster offen ist: zurück geht sofort.

**Die Adressen kommen aus dem Access-Log**, und nur von dort. HAProxy führt über
Herkunft, Land und Pfad keine Zähler; das steht ausschließlich in den Zeilen, die
`option httplog` schreibt. Also `lib/haproxy/access-log.ts`.

- **Die Datei ist ein Mitschnitt** (`lib/haproxy-log.ts`). HAProxy
  schreibt im Container auf stdout (`log stdout format raw local0 info` in der
  Grundkonfiguration), also ins Log von Docker. Der Mitschnitt folgt diesem Log
  und schreibt es nach `/var/log/haproxy/haproxy.log`; ab 256 MB wird die Datei
  beiseitegelegt (`.1`, eine Vorgängerin bleibt). Nach einem Neustart von Strix
  geht es beim Zeitstempel der letzten Zeile weiter. Verglichen wird nur bis zur ersten neuen Zeile
  (`repeatFilter`): stellt jemand die Uhr zurück, tragen neue Zeilen eine frühere Zeit als die letzte.
- **Gerechnet wird mit `awk` und nicht im Node-Prozess**, und zwar mit mawk, wo es das
  gibt (`awkCommand`): an langen Logs etwa doppelt so schnell wie gawk. Die Programme
  bleiben ohne Erweiterungen von gawk, und Bytes stehen als `%.0f`, weil `%d` in mawk bei
  2 GB endet. Ein Proxy mit ein paar Seiten
  schreibt am Tag Millionen Zeilen — sie in den Prozess zu lesen wären Hunderte
  Megabyte für ein Ergebnis von zwei Kilobyte. Ein `awk` liefert die
  fertigen Summen, dieselbe Überlegung wie bei `ss -Hltn` in
  `streams.ts`.
- **Das Fenster ist ein `tail -n` und kein Datum.** Nur so steht vorher fest, was
  ein Lauf kostet; ein Filter „seit gestern" liest die Datei trotzdem ganz. Der
  Preis ist, dass das Fenster nicht rund ist — und **deshalb sagt das Ergebnis,
  welchen Zeitraum es tatsächlich abdeckt**, statt eine Überschrift zu tragen,
  die es nicht einlöst.
- **Die Felder werden gesucht, nicht gezählt.** Vor der eigentlichen Zeile steht
  ein syslog-Kopf, und der ist nicht überall gleich lang. Gesucht wird das Feld,
  das mit `[` anfängt — das Annahmedatum, das es in jeder Fassung genau einmal
  gibt; alles andere hat einen festen Abstand dazu.
- **Die Adresse wird von RECHTS getrennt.** HAProxy schreibt `%ci:%cp`, und bei
  IPv6 ist das `2001:db8::1:54321`: die Adresse enthält selbst Doppelpunkte. Von
  links getrennt käme `2001` heraus — eine Adresse, die es gibt, und damit ein
  Land, das nicht stimmt.
- **Sortiert wird mit `sort` und nicht in awk.** `asort` gibt es nur in gawk, auf
  Debian ist `awk` ein mawk. Ein Programm, das je nach installiertem `awk` still
  nichts liefert, ist keine Auswertung. `tests/haproxy/access-log.test.ts` lässt
  eine echte Bash das Kommando über eine Fixture laufen.
- **Ein Dienst-Filter grenzt ALLES ein**, nicht nur die Anzeige: er geht als
  `-v only=` in awk, und damit sind auch die eindeutigen Adressen und die Länder
  die dieses Dienstes. Er geht als awk-**Variable** und nie in den Programmtext —
  zusammengesetzt wäre er ein Stück awk, das jemand anderes geschrieben hat.
- **Kein Log gefunden heißt unbekannt, nicht „kein Verkehr".** Die Seite sagt
  dann, dass kein Log gefunden wurde, und die Zahlen aus `show stat`
  stehen unverändert daneben. Der Pfad kommt aus einer festen Liste
  (`LOG_CANDIDATES`) und nie aus einer Eingabe: er geht in ein Kommando, das als
  root läuft.
- **Die letzte Auswertung bleibt eine Stunde gemerkt** (`recentAnalysis` in `traffic.ts`).
  Ein Lauf liest 200 000 Zeilen und dauert Sekunden: beim Öffnen steht deshalb sofort die
  letzte da, mit ihrem Zeitstempel, und eine neue kommt leise hinterher. Mit
  `Cache-Control: no-cache` rechnet die Route neu. Der Block hat dafür seinen eigenen Knopf
  und wartet nicht auf die Zeitreihe darüber.

**Die Länder rechnet Strix im eigenen Prozess und kein Dritter.**
`lib/geoip/` trägt eine Adressbereich-Tabelle, die im Prozess nachgeschlagen
wird. Der naheliegende Weg wäre ein Aufruf gegen einen Dienst wie ip-api.com;
dagegen spricht, was dabei abfließt: die Client-Adressen der
Besucher, einzeln und zeitgestempelt, an einen Dritten.

- **Nur die Bereichs-ANFÄNGE werden gespeichert**, und das ist exakt und keine
  Näherung: der Datensatz kachelt den Adressraum lückenlos. Findet die
  Übersetzung doch eine Lücke, schreibt sie an deren Anfang einen ausdrücklichen
  Unbekannt-Eintrag — ohne den liefe dort das Land des Bereichs davor weiter, und
  eine falsche Flagge ist schlimmer als ein Strich.
- **IPv6 wird auf 64 Bit gekürzt.** Volle Anfänge wären 5,6 MB allein für die
  Adressen; Länder werden nicht feiner als ein /64 vergeben (59 von 348 330
  Bereichen liegen darunter). Mit Delta und Varint sind es am Ende 773 KB im
  Repository statt 9,3 MB.
- **Die Betreiber der Netze sind eine zweite Tabelle**, „IP to ASN Lite“ von DB-IP, im
  selben Aufbau mit anderem Kopf (`operators.ts`), in einer eigenen Zeile von
  `geoip_table`. Sie kommt mit demselben Abruf und demselben Schalter. Mitgeliefert wird
  sie nicht: sie ist dreimal so groß, und ohne sie fehlt nur der Name.
- **Was hinter einer Adresse steht** (Suchmaschine, iCloud Privat-Relay, Tor, VPN,
  Rechenzentrum) sagen Listen, die Strix täglich holt. Die Quellen stehen einmal in
  `network-sources.ts`, auch für die Sperrlisten ([`schutzregeln.md`](schutzregeln.md)), und
  gehen durch dieselbe Prüfung (`parseBlocklist`). Jede Adresse gehört zur ersten Gruppe, die
  passt: Suchmaschinen und iCloud Privat-Relay stehen vorn, weil die Listen der übrigen sie
  mitführen. Die 285 000 Netze von Apple werden zu 14 000 zusammengefasst (`cidr.ts`). Die
  Seite „Besucher“ (`/besucher`) zählt danach die letzten 24 Stunden aus dem Log aus
  (`lib/haproxy/origins-read.ts`) und zeigt alle Listen mit Stand und Quelle. Sie kennen die
  verbreiteten Anbieter: eine Adresse ohne Marke kann trotzdem zu einem VPN gehören, deshalb
  steht nirgends „kein VPN“. Fällt eine Quelle aus, gilt ihre Liste von gestern.
- **Strix holt sich die Tabelle selbst** (`lib/geoip/fetch.ts`). Ein Upload von
  Hand, jeden Monat, ist genau die Sorte Aufgabe, die unterbleibt. Der Scheduler ruft `maybeRefreshGeoip()` kurz nach dem
  Start und einmal am Tag. Es tut nichts, wenn das Holen abgeschaltet ist, wenn
  die Tabelle vom laufenden Monat ist oder wenn der letzte Versuch keinen Tag
  her ist (23 Stunden 50 Minuten: bei genau 24 fiele der tägliche Aufruf zur
  selben Minute mal in die Sperre und mal nicht). Geholt wird die Datei des
  laufenden Monats; gibt es sie noch nicht (404, DB-IP stellt sie am
  Monatsanfang ein), die des Vormonats.
  Eine neuere Tabelle wird nie durch eine ältere ersetzt. „Jetzt erneuern" unter
  „Reverse-Proxy → Einstellungen" ist derselbe Abruf ohne die Sperre
  (`POST /api/geoip/refresh`).
- **Nach außen geht dabei eine Anfrage nach einer Datei, deren Name nur den
  Monat nennt.** Keine Besucheradresse, keine Domain. Geladen wird nur über
  https und nur von db-ip.com: Weiterleitungen werden von Hand verfolgt und auf
  einen fremden Host nicht befolgt, es gibt eine Zeitgrenze (zwei Minuten) und
  eine Größengrenze (32 MB, gezählt und nicht dem Kopf geglaubt). Das Holen
  lässt sich abschalten (Schalter „Selbsttätig erneuern", Vorgabe an).
- **Schalter und letzter Versuch stehen an der Zeile der Tabelle**
  (`autoRefresh`, `lastAttemptAt`, `lastAttemptError` in `geoip_table`), nicht in
  den Einstellungen: sie gehören zu dieser einen Sache. Der letzte Versuch wird
  zusätzlich im Prozess gemerkt, damit die Sperre auch hält, wenn das
  Schreiben scheitert. Dauerhaft steht er, damit ein Container, der in einer
  Schleife neu startet, db-ip.com nicht bei jedem Start anfragt.
- **Eine geholte oder hochgeladene Fassung gewinnt, und sie liegt in der
  Datenbank** (Collection `geoip_table`, also im Volume von Postgres).
  Nicht als Datei neben dem Build: ein neues Abbild ersetzt das
  Dateisystem des Containers, und die Datei wäre danach **still** weg, mit einer
  Zuordnung, die wieder auf den Stand des Repositories zurückfällt.
- **Der Upload von Hand bleibt als Nebenweg** für Server ohne Zugang nach außen.
  Abruf und Upload gehen durch dieselbe Funktion (`lib/geoip/import.ts`), mit
  denselben Grenzen und derselben Prüfung, ob aus der Datei überhaupt Bereiche
  wurden.
- **Der Stand kommt aus dem Dateinamen und nie aus dem Hochladedatum.** DB-IP
  schreibt den Monat nur dorthin, in der CSV selbst steht er nicht. Wer eine ein
  Jahr alte Datei von heute hochlädt, hätte sonst einen grünen Haken ohne
  Deckung. Fehlt der Monat, wird abgelehnt. Beim eigenen Abruf ist es der Monat,
  nach dem gefragt wurde.
- **Der Hinweis (`components/GeoipReminder.tsx`) gehört über die ÜBERSICHT
  (`/dashboard`) und nicht auf diese Seite.** Hier sähe
  man ihn erst, wenn man die Zahlen schon liest — also zu spät, um ihnen nicht zu
  glauben. Er ist nicht wegklickbar. Weil Strix selbst holt, ist „alt" allein
  kein Anlass: er steht nur, wenn die Tabelle alt ist UND das Holen
  abgeschaltet ist oder der letzte Versuch scheiterte, und er nennt diesen
  Grund. `pnpm geoip:build` ist der Weg, mit dem der Ausgangsstand im
  Repository selbst erneuert wird.
- **Die Länderverteilung nennt ihre Abdeckung.** Aus dem Log kommen die
  häufigsten 3000 Adressen zurück, nicht alle — welcher Anteil der Anfragen
  darin steckt, steht neben dem Diagramm. Ohne die Zahl behauptete die Verteilung
  eine Vollständigkeit, die sie nicht hat. An den Browser gehen davon fünfzig:
  eine vollständige Liste der Besucheradressen muss nicht in
  einem Tab liegen, damit ein Balkendiagramm daraus wird.

### Der Vorgang läuft abgekoppelt

Anlegen, Ändern und Löschen dauern Minuten: Zertifikat, `haproxy -c`, Reload.
Ein Dialog, der so lange auf die Antwort wartet, hängt genau diese Zeit an einem
Spinner, und ein Reload der Seite hieße, das Ergebnis nie zu sehen. Deshalb ist
es ein abgekoppelter Lauf wie
die Updates (`lib/updates/apply.ts`), mit allem, was dazu
gehört (siehe [`betrieb.md`](betrieb.md)): eine Zeile in `haproxy_runs`, ein Eintrag in
`/api/activity`, ein Abgleich beim Start (`lib/haproxy/reconcile.ts`).

- **Die Zeile ist keine Spiegelung, sondern Historie.** Die Wahrheit über den
  Ist-Zustand bleibt `haproxy.cfg`; die Zeilen sagen, wer wann was verändert hat,
  und das steht sonst nirgends. Deshalb tragen sie Domains und Ziele
  **denormalisiert** mit: nach dem Löschen gibt es nichts mehr, woraus sie sich
  lesen ließen.
- **Der Abgleich beim Start braucht keine Rückfrage.** Der Vorgang läuft IN
  Strix, es gibt kein Skript, das den Prozess überlebt: eine
  `running`-Zeile beim Start ist tot. Zurückgerollt wird trotzdem
  nichts — was durchkam, sagt der letzte Schritt, und ein Rollback auf Verdacht
  nimmt auf einem Reverse-Proxy fremde Domains offline.
- **Die Schritte werden nach jedem Schritt geschrieben, nicht am Ende**
  (`ProvisionReporter`). Sonst stünde in der Pille minutenlang „läuft" und danach
  das fertige Ergebnis — ein Fortschritt, der erst am Schluss erscheint, ist
  keiner. Und der abgebrochene Lauf hätte nichts, woran man sähe, wie weit er kam.
- **Was sich ohne Schreiben prüfen lässt, bleibt synchron** (`precheck*`):
  belegte Dienst-ID, fremde Domain, nicht bearbeitbarer Eintrag, fehlende
  DNS-Zugangsdaten. Ein Formular, das sich schließt und eine Minute später in der
  Historie „Dienst-ID bereits vergeben" hinterlässt, hat die Eingabe weggeworfen,
  statt sie zu bemängeln. Der Preis ist eine zweite Probe je Vorgang: der
  Lauf probt innerhalb des Locks noch einmal, weil die Antwort auf „ist die
  Domain frei" nicht aus einer Momentaufnahme von vorhin kommen darf.
- **Beim Start geht das Fenster des Laufs auf** (`components/runs/`, für alle
  Läufe dasselbe, siehe `docs/betrieb.md`, „Läufe im Hintergrund“). Früher kam
  nur ein Toast „… läuft“ mit einem Knopf zu den Schritten; jetzt ist der
  Fortschritt sofort zu sehen, und „Im Hintergrund weiterlaufen lassen“ gibt
  ihn an die Pille unten rechts ab. Die Platzhalterkarte zeigt nur noch die
  Phase als Marke, keine Schritte: ein zweiter Fortschritt in der Liste wäre
  derselbe Kasten, den das Fenster ersetzt.
- **Die Seite verfolgt ihre eigenen Vorgänge**, um in dem Moment
  nachzuladen, in dem einer fertig ist. Ohne das stünde die neue Domain bis zum
  nächsten Takt nicht in der Liste, und das sieht aus, als wäre nichts
  passiert.
- **Es sind mehrere, nicht einer** (`components/reverse-proxy/pendingRuns.ts`,
  getestet in `tests/haproxy/pending-runs.test.ts`). Die Seite hielt
  einmal ein einzelnes Feld für den laufenden Vorgang: wer drei Ziele kurz
  nacheinander anlegte, sah oben eine Platzhalterkarte statt drei, und nur der
  zuletzt gestartete Lauf bekam seine Meldung. Jetzt gilt: je laufendem Anlegen
  eine Platzhalterkarte, ein Intervall fragt alle Läufe ab, jeder fertige
  bekommt seinen eigenen Toast. Der Platzhalter verschwindet erst nach dem
  Nachladen, sonst stünde der Eintrag ein bis drei Sekunden lang weder als
  Platzhalter noch als Karte da. Steht die ID schon in der gelesenen
  Konfiguration, während der Lauf noch läuft, trägt die echte Karte den Lauf
  und der Platzhalter fällt weg, damit nichts doppelt dasteht.
- **Ein wartender Vorgang sagt, dass er wartet.** Alle Vorgänge am Proxy gehen
  durch einen Lock (`withProxyLock`). Steht schon einer davor, meldet der Lauf
  die Phase `queued` („Wartet"), bis er dran ist, und beginnt dann mit
  `preflight`. Vorher sah ein wartender Lauf minutenlang aus wie einer, der
  gerade die Konfiguration liest. `queued` steht nicht in `HAPROXY_PHASES`:
  Warten ist kein Schritt des Ablaufs, das Fenster zeigt es nur als Zeile.
- **An demselben Lock hängt der Abgleich zwischen Knoten**
  ([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)): auf einem Folgeknoten
  lehnt `withProxyLock` jeden Vorgang ab, und nach jedem Vorgang stößt es den
  Abgleich an. Ein neuer Schreibweg, der den Lock nimmt, hat damit beides. Was
  ein Knoten nur an sich selbst tut, nimmt `withProxyLockLocal`.

### Derselbe Vorgang ohne Dialog: `/api/internal/haproxy/**`

Dienste, TCP-Weiterleitungen, Gruppen, die Zertifikatsliste und die
Historie gibt es auch ohne Browser: für ein Deploy-Skript, eine Pipeline oder
einen anderen Dienst, der eine Domain anlegen will, ohne dass jemand einen
Dialog ausfüllt. Der Zugang ist ein Service-Token statt einer Sitzung. Die
Anleitung für den Aufrufer samt Feldern und Beispielclient steht in
[`reverse-proxy-api.md`](reverse-proxy-api.md), ebenso die Regeln für jeden, der
dort eine Route anfasst (Abschnitt „Für den, der die Routen ändert").

**Der Baum bildet den Dialog vollständig ab, mit einer Ausnahme**: die
DNS-Zugangsdaten für Wildcards. Je Anbieter gibt es genau einen Zugang, der
Grund steht unter
„Wildcards" weiter oben und gilt für einen Aufruf genauso wie für einen Klick.

**Es ist kein zweiter Schreibweg.** Die Routen dort nehmen denselben Rumpf
(`readServiceInput`), prüfen mit `validateCreateInput`, gehen durch dieselbe
Vorabprüfung und starten denselben Lauf. Alles auf dieser Seite gilt für sie
unverändert: die Reihenfolge im SERVICES-Teil, `editable`/`removable`, das
geteilte Wildcard-Zertifikat, der Lock und der Prüfsummenvergleich. Wer hier
eine Regel ergänzt, ergänzt sie für beide — genau dafür liegt die Logik in
`lib/haproxy/` und nicht in den Routen. Der Unterschied ist der Actor: die Zeile
in `haproxy_runs` trägt den Namen des Dienstes (`serviceActor`) statt einer
E-Mail-Adresse.

### Import einer bestehenden Konfiguration: `/reverse-proxy/import`

Wer von einem HAProxy umzieht, das er bisher von Hand gepflegt hat, soll seine
Domains nicht einzeln abtippen. Die Seite nimmt eine `haproxy.cfg` (Datei oder
eingefügt, höchstens 1 MB, nur Text), zeigt eine Vorschau, und die gewählten
Einträge entstehen in einem Lauf. Der Parser steht in `lib/haproxy/import.ts`
(rein), der Lauf in `lib/haproxy/import-run.ts`, die Routen unter
`app/api/haproxy/import/`.

**Es wird nicht geraten.** Eine fremde Konfiguration kann alles, was HAProxy
kann; Strix bildet einen kleinen Teil davon ab. Zu übernehmen, was passt, und
den Rest wegzulassen, ergäbe Einträge, die grün in der Vorschau stehen und
kaputt sind: aus `server web 10.0.0.1:443 check ssl verify none` würde ein
Ziel, das Klartext mit einem TLS-Server spricht. Deshalb gilt die Regel von
`extras`, nur strenger: **ein halb erkannter Eintrag ist ein nicht übernommener
Eintrag**, mit Zeile und Grund. Was übernommen wird, verhält sich wie vorher.
Wo Strix etwas bewusst selbst festlegt, steht ein Hinweis am Eintrag und nicht
still darin: TLS und Zertifikat, der Name des Cookies der Sitzungsbindung
(`STRIXSRV`), eine Reserve ohne Gewicht und Marke, welche Arten komprimiert werden,
`option forwardfor`. Die Zeilen dafür liest `lib/haproxy/import-options.ts`.

**Was Strix nicht kennt, kommt als eigene Zeile mit** (`timeout server`, `http-reuse`, Header mit Ausdruck oder
Bedingung), wenn der Benutzer „Alles" darf und `customProblems` nichts dagegen hat. Es steht als Hinweis am
Eintrag. Nennt die Zeile eine ACL ihres Backends oder steht sie im Backend einer Pfad-Regel, bleibt sie ein
Hindernis.

**Was erkannt wird:**

- Host-ACLs: `hdr(host)`, `req.hdr(host)` (mit `,lower`, `-i`, `-m str`),
  `ssl_fc_sni`/`req.ssl_sni` im HTTP-Frontend, mehrere Domains und mehrere
  Zeilen je ACL, ein Port in der Domain (`example.org:443`), Inline-ACLs
  (`{ … }`). `hdr_end(host) -i .example.org` (oder `-m end`) wird
  `*.example.org`; ohne führenden Punkt und bei `hdr_dom` werden es Domain
  **und** Wildcard, mit Hinweis, denn beide treffen auch Namen, die Strix nicht
  träfe.
- Weichen: `use_backend b if acl`, auch `acl1 or acl2`/`||`. Eine Weiche
  `if host_acl path_acl` (mit `path_beg`) wird eine Pfad-Regel des Eintrags,
  dessen Hauptweiche `if host_acl` ist. Domains mit demselben Weg werden ein
  Eintrag.
- Backends: `server` (Name, `host:port`, `weight`, `check`, HTTPS zum Ziel
  mit `ssl verify none`, `ssl verify required ca-file @system-ca` oder der Datei
  einer hinterlegten Zertifizierungsstelle als `ca-file`), `balance` aus der
  Allow-Liste, `cookie … insert` mit Marke auf jeder server-Zeile (als
  Sitzungsbindung), `backup` als Reserve, `option httpchk`/`http-check` mit Pfad, Host und
  Codes (ohne `expect` gelten 200 bis 399 wie bei HAProxy, eine andere Methode oder ein
  Vergleich des Textes steht als Hinweis da), `http-request replace-path`, `replace-uri` und
  `set-path`, die den Anfang des Pfads wegnehmen oder ersetzen, `compression algo gzip`,
  `http-request`/`http-response set-header`
  mit festem Text, `timeout tunnel` von genau einer Stunde in jeder
  Schreibweise.
- Weiterleitungen: `http-request redirect location|prefix … code 301|302 if
  host_acl` und das ältere `redirect …`, im Frontend wie im Backend.
- TCP: `listen` in `mode tcp` und `frontend` in `mode tcp` mit
  `default_backend`; Port aus `bind :port`, `*:port`, `0.0.0.0:port`, Absender
  aus `tcp-request connection reject if !{ src … }` (auch mit benannter
  `src`-ACL).
- TLS durchreichen (`lib/haproxy/import-tls.ts`): ein `frontend` in `mode tcp` auf Port 443
  mit `use_backend … if { req.ssl_sni … }` wird je Backend ein Ziel. Führt eine Weiche oder
  `default_backend` zu einem Frontend derselben Datei (127.0.0.1 oder Socket), fällt der Umweg weg, und die
  Domains dahinter kommen als eigene Ziele. Beschränkt das vordere Frontend, wer Port 443 erreicht, ist das für sie
  ein Grund.
- Client-Zertifikate: `verify required` oder `optional` mit der Datei einer hinterlegten Stelle, dazu
  `deny … if !{ ssl_c_used }` und der Name in einer Kopfzeile. Verlangt ein Port ein Zertifikat einer Stelle, die Strix
  nicht kennt, wird **keine** Domain dahinter übernommen: sie wäre danach für jeden offen. Dasselbe bei `crt-list` an
  einem Port: in der Liste kann `verify` stehen, und Strix liest sie nicht.
- PROXY-Protokoll: `send-proxy` und `send-proxy-v2` an der server-Zeile. `accept-proxy` und `expect-proxy` stehen als
  Hinweis in der Liste, die Adressen des Load Balancers trägt man in den Einstellungen ein.
- Aus `defaults` nur, ob dort etwas steht, das ein Ziel ändert (`inheritedProblems`): Regeln (`http-request`,
  `tcp-request`), `default-server` mit HTTPS, PROXY-Protokoll und Ähnlichem, bei mehreren Zielen auch die Prüfung und
  ein anderes `balance` als `roundrobin`. Das ist ein Grund an jedem Eintrag, der davon erbt, denn übernommen wird es nicht.
- Der Modus kommt aus dem Abschnitt, sonst aus `defaults` (auch benannten mit
  `from`), sonst gilt HAProxys Vorgabe `tcp`. Ein Backend ohne `mode http`
  hinter einem HTTP-Frontend ist deshalb ein Grund und keine Annahme.

**Die Reihenfolge der Regeln wird gelesen**, weil HAProxy die erste passende
Weiche nimmt. Eine Regel, die Strix nicht abbilden kann, nimmt jeder Domain
darunter etwas weg, wenn sie sie treffen kann (`use_backend x if
hdr_beg(host) -i dyn.`, eine Weiche nach `src`, eine ohne Bedingung): alles
darunter wird dann nicht übernommen. Eine Regel, die nie zum Zug kam (dieselbe
Domain zweimal, eine Pfad-Regel unter der Hauptweiche), fällt dagegen weg und
steht als „kam nie zum Zug" in der Liste: ohne sie verhält sich der Eintrag
genau wie vorher. Ebenso eine Domain, die eine Wildcard davor schon bedient:
Strix sortiert exakte Domains vor Wildcards, sie käme danach zum Zug, und das
wäre eine Änderung. Beschränkt eine Regel den Zugriff auf eine Domain, die nur die
Wildcard bedient, wird auch die Wildcard nicht übernommen: sonst stünde die Domain
danach für jeden offen. `http-request`-Regeln laufen in HAProxy vor jedem
`use_backend`, egal wo sie stehen; der Parser liest die Weiterleitungen
deshalb zuerst. Zwei Frontends (HTTP und HTTPS), die dieselbe Domain gleich
routen, ergeben einen Eintrag; routen sie verschieden, ist das ein Grund.

**Was bewusst nicht übernommen wird**, jeweils mit Grund in der Liste:
`global` und `defaults` (einmal je Abschnitt, nicht je Zeile), Ports, TLS und
Zertifikate der Frontends (`bind … ssl crt …`), die Umleitung auf HTTPS (macht
Strix selbst), `default_backend` eines HTTP-Frontends (in Strix antwortet dort die
Seite für unbekannte Domains), `stats`, `userlist`, Lua, Regeln mit Ausdrücken
oder Umgebungsvariablen (`%[src]`, `"$NAME"`), Map-Dateien, Weichen in `mode tcp`
nach etwas anderem als dem Namen, IPv6-Ziele (`BACKEND_TARGET` in
`config.ts` kennt sie nicht), Parameter auf der server-Zeile außer `check`,
`weight`, `cookie`, `backup` und den HTTPS-Wörtern (`inter`, `track`, …;
was von `ssl` übernommen wird, steht unter „Ziele, die HTTPS sprechen"), TCP-Ports an
einer festen Adresse (Strix bände an alle, der Port stünde weiter offen), HTTP-Frontends, die nur an
internen Adressen, Sockets oder einer Schnittstelle (`interface`) lauschen (die Domain stünde danach jedem offen, eine
öffentliche Adresse ist kein Hindernis), Backends ohne Weiche. Ein `\` am Zeilenende ist keine Fortsetzung: HAProxy kennt keine
(geprüft gegen 3.4) und lädt so eine Datei nicht, also wird nichts verbunden.

**Die Vorschau rechnet der Server**, obwohl der Parser rein ist. Die Konflikte
hängen an der Datei auf der Maschine: eine Domain, die schon ein Eintrag
bedient (`findDomainConflict`, dieselbe Prüfung wie `addService`), ein Port,
den die Datei bindet (`bindConflict`) oder auf dem schon etwas lauscht
(`checkStreamPort`), fehlende DNS-Zugangsdaten für eine Wildcard oder eine
interne Installation (`planChallenge`). Zustände:
übernehmbar, Konflikt, hier nicht möglich, nicht übernehmbar. Die Kennung zeigt
die Vorschau als voraussichtlich; fest wird sie im Lauf (`assignServiceId`).

**Beim Ausführen wird der Vorschau nicht geglaubt.** Der Browser schickt den
Text und die Schlüssel der gewählten Einträge (`http:<domains>`,
`tcp:<port>`, `tls:<domains>`); die Route liest den Text erneut, prüft jeden gewählten Eintrag
gegen den jetzigen Stand und lehnt ab, was nicht mehr übernehmbar ist. Eine
neue Gruppe prüft `validateScopeName` samt der Namen der Unterseiten; der
Vorschlag ist deshalb `IMPORTIERT` und nicht `IMPORT`, dessen Seite unter
dieser hier läge.

**Zertifikate:** jeder Eintrag mit Domain bekommt sein Zertifikat über den
normalen Weg (HTTP-01, Wildcard oder interne Installation DNS-01). Vorhandene
PEM-Dateien werden nicht übernommen (das tut die Übernahme, nächster Abschnitt). Die Vorschau sagt das, sagt bei HTTP-01,
dass die Domains schon auf diesen Server zeigen müssen (DNS-Einträge legt der
Import nicht an), und zählt die Anträge gegen die Grenzen von Let's Encrypt
(Stand August 2026: 50 Zertifikate je registrierter Domain in 7 Tagen, 300
Bestellungen je Konto in 3 Stunden, 5 gescheiterte Prüfungen je Name in einer
Stunde; `certificateLoad`, grob nach den letzten beiden Teilen der Domain). Ab
der Hälfte einer Grenze warnt sie.

**Der Lauf** (`action: 'import'`) ist EIN abgekoppelter Lauf mit einer Zeile in
der Historie und legt die Einträge nacheinander über die vorhandenen Vorgänge
an: `precheckCreate` + `createService` bzw. `precheckStreamCreate` +
`createStream`, also mit Lock, Prüfsumme, `haproxy -c`, Reload und Rückweg je
Eintrag. Kein zweiter Schreibweg und keine Sammelfassung: ein Zertifikat, das
Let's Encrypt verweigert, nähme in einem gemeinsamen Schreibvorgang alle
anderen mit. Eine neue Gruppe entsteht vorher über `updateScopes`; scheitert
das, hört der Lauf auf. Ein Eintrag, dessen Domain oder Port seit der Vorschau
belegt wurde, wird übersprungen (kein Fehler, die Lage hat sich geändert), ein
Fehlschlag hält die übrigen nicht auf. Die Schritte tragen den Eintrag im
Namen, am Ende steht eine Zusammenfassung (angelegt, übersprungen,
gescheitert). Ein gescheiterter Eintrag macht den Lauf zu einem gescheiterten,
mit Mail wie bei jedem anderen. Die Seite verfolgt den Lauf über
`/api/haproxy/runs/[id]` und verlinkt in die Historie.


### Ein HAProxy vom Host übernehmen: `/reverse-proxy/uebernahme`

Der Import oben legt Ziele einzeln neu an und beantragt neue Zertifikate. Wer ein
HAProxy ablöst, das unter systemd auf einem Host läuft, will das nicht: die Datei
ist oft schon in der Form von Strix (die Marker `BEGIN AUTO …`), und bei fünfzig
Domains liefe er in die Grenzen von Let's Encrypt. Die Übernahme nimmt deshalb die
ganze Installation: `haproxy.cfg`, Zertifikate, Fehlerseiten, eigene Dateien und den
Ordner von acme.sh. Die Anleitung für Nutzer steht in
[`installation.md`](installation.md#umzug-von-einem-haproxy-auf-dem-host).

| Datei | Wofür |
|---|---|
| `lib/takeover/archive.ts` | das `.tar.gz` lesen und prüfen (rein) |
| `lib/takeover/names.ts` | Bezeichner eines verwandten Werkzeugs (rein) |
| `lib/takeover/host-config.ts` | was im Container anders ist als auf dem Host (rein) |
| `lib/takeover/plan.ts` | der künftige Stand beider Ordner und der Bericht (rein) |
| `lib/takeover/run.ts` | prüfen, einsetzen, zurücknehmen |
| `lib/takeover/index.ts` | Hochladen, Vorschau, Start, für die Routen unter `/api/haproxy/takeover` |
| `lib/haproxy/trial-ports.ts` | die Probe auf anderen Ports (rein, nächster Abschnitt) |

**Der Eingang ist ein Archiv und kein Zugang zum alten Server.** Der Befehl auf der
Seite liest nur, das alte HAProxy läuft weiter. `-h` packt statt eines Verweises die
Datei dahinter ein: Zertifikate zeigen oft auf den Ordner von acme.sh. Gelesen wird
das Archiv im Prozess und nicht mit `tar -x`, damit nichts daraus auf der Platte
liegt, bevor jeder Name geprüft ist. Abgelehnt wird dasselbe wie bei einer Sicherung.
Den Ordner von acme.sh erkennt Strix am Inhalt, er liegt nicht überall gleich. Das
Archiv liegt bis zur Übernahme in `/data/.takeover`, höchstens zwei Tage, und in
keiner Sicherung.

**Fremde Namen werden an der Form erkannt, nicht an einer Liste.** `<name>_lock_password`,
`/etc/haproxy/<name>-lock/`, `<name>_blocked_ips` und die übrigen Ordner aus
`RENAMED_DIRS` heißen danach wie bei Strix, **aber nur, wenn Strix den Eintrag dann
vollständig erkennt**. Sonst bleibt jede Zeile, wie sie ist, die Dateien dahinter
kommen unter ihrem alten Namen mit, und die Sperre wirkt weiter. Entschieden wird je
Passwortsperre einzeln, beim Zugriffsschutz je Name ganz oder gar nicht: ein Ziel,
dessen Kennung zufällig so beginnt, darf dabei nicht umbenannt werden.

**Cookies behalten ihren Namen**, dauerhaft. Umbenannt wären laufende Sitzungen
gelöst, und jeder müsste sein Passwort noch einmal eingeben. Der Preis ist ein
Name je Eintrag, den Strix liest und zurückschreibt (`stickyCookie`,
`PasswordLock.cookie`), und der ist kleiner als der Schaden.

**Bekanntes wird angepasst, Unbekanntes bleibt stehen und wird genannt**, mit Zeile und
Grund (`adaptHostConfig`):

| Auf dem Host | Danach | Warum |
|---|---|---|
| `daemon`, `master-worker`, `pidfile` | weg | Das Abbild startet HAProxy im Vordergrund mit eigenem Hauptprozess |
| `log /dev/log …` | `log stdout format raw local0 info`, in anderen Abschnitten `log global` | Kein Syslog im Container, Strix liest die Ausgabe. Ein Ziel im Netz bleibt daneben stehen |
| erster `stats socket` mit Pfad | der von Strix | Er muss im geteilten Ordner liegen, `level admin` braucht das Aufheben einer Sperre |
| `user`, `group`, `chroot` | `haproxy`, `/var/lib/haproxy` | So heißen sie im Abbild |
| `server … 127.0.0.1:<port>` hinter `/.well-known/acme-challenge/` | Port 8888 | Dort nimmt Strix die Prüfung an. Zeigt die Regel auf einen anderen Rechner oder antwortet HAProxy selbst, wird nichts geändert, und jedes Zertifikat mit HTTP-01 steht als „Erneuern geht noch nicht“ da |
| `crt <ordner>` außerhalb | `crt /etc/haproxy/certs/` | Dorthin schreibt Strix neue Zertifikate |
| Frontend mit TLS und HTTP, das `X-Forwarded-For` nicht setzt | dazu `option forwardfor` | Sonst nennt jeder Besucher Strix seine Adresse selbst (`getClientIP`), und die Grenzen der Anmeldung und die Adressen eines API-Keys gelten nicht. Mit `if-none` ebenso: das wird nur genannt |
| andere Dateien außerhalb von `/etc/haproxy` | `/etc/haproxy/host-files/<alter pfad>` | Nur dieser Ordner ist geteilt. Fehlt die Datei im Archiv, steht sie in der Vorschau |

Nur genannt werden weitere Sockets, Ziele an einem Unix-Socket, Umgebungsvariablen,
`crt-list`, einzelne statt eines Ordners geladene Zertifikate und ein `acme`-Abschnitt
von HAProxy selbst.

**Zertifikate bleiben die vorhandenen, es wird keines beantragt.** Strix liest das
Format von acme.sh ohnehin. Eine PEM-Datei, deren Zertifikat zu einem Eintrag von
acme.sh gehört, bekommt den Namen, unter dem Strix sie erneuert (`pemFileName`): sonst
läge nach der ersten Erneuerung das neue neben dem alten, und HAProxy lieferte weiter
das alte aus. Aus den Einträgen fallen Befehle (`Le_ReloadCmd`, Hooks) und Pfade des
alten Servers. Ein Befehl, in dem `haproxy` nicht vorkommt, wird genannt: er hat
etwas getan, das Strix nicht tut. Was zu keinem Eintrag gehört (Certbot, gekauft),
gilt wie hochgeladen.

**Zusammengeführt, nicht ersetzt.** `haproxy.cfg` kommt ganz aus dem Archiv, und die
Vorschau nennt jeden hiesigen Eintrag, der dadurch wegfällt. Bei den Dateien daneben
gewinnt das Archiv, was nur hier liegt, bleibt. In `account.conf` gewinnen die
Zugänge, die in Strix stehen. Ginge das Ziel der Oberfläche verloren, wird abgelehnt
(`refuseSurfaceLoss`), wie beim Zurückholen einer Fassung.

**Geprüft wird zweimal.** Schon für die Vorschau läuft `haproxy -c` der mitgelieferten
Fassung auf den neuen Stand, in `/etc/haproxy/.strix-takeover` neben dem gültigen: die
Pfade in der Datei zeigen dafür dorthin, sonst prüfte HAProxy mit den Zertifikaten von
heute. Eingesetzt wird über den Weg des Abgleichs (`applyUnpacked`), weil auch hier
beide Ordner auf einmal wechseln: danebenlegen, tauschen, prüfen, neu laden, und
scheitert etwas davon oder startet Strix mittendrin neu, gilt wieder der alte Stand.
Darum herum steht dasselbe wie um jeden Vorgang: Sperre, Fassung davor und danach,
Lauf (`takeover`) und Audit. Statt der Prüfsumme einer Datei zählt ein Fingerabdruck
über Archiv und heutigen Stand (`takeoverFingerprint`): hat sich seit der Vorschau
etwas geändert, wird nichts eingesetzt.

Über API und MCP gibt es die Übernahme nicht: das Archiv trägt private Schlüssel, und
die Vorschau soll ein Mensch ansehen.

### Probe auf anderen Ports: `lib/haproxy/trial-ports.ts`

HAProxy bindet mit `SO_REUSEPORT`. Startet neben einem laufenden HAProxy ein zweites
als root auf denselben Ports, **scheitert das nicht**: der Kernel verteilt neue
Verbindungen auf beide. Ein frisches Strix neben einem alten HAProxy bekäme so sofort
die Hälfte des Verkehrs und beantwortete ihn mit 404. Deshalb kann HAProxy
vollständig laufen und dabei neben den gemeinten Ports lauschen, Vorgabe plus 8000:
8080 statt 80, 8443 statt 443. Sind die belegt, plus 18000 und so weiter.

- **Die Datei ist auch hier die Wahrheit.** Über jeder verschobenen Zeile steht die
  gemeinte als `# STRIX PROBE: bind …`. Einen zweiten Merker gibt es nicht.
- **Wer Bindungen liest oder schreibt, rechnet mit den gemeinten Ports** (`inRealPorts`,
  `fromTrialPorts`): eine TCP-Weiterleitung, die während der Probe geändert wird,
  schriebe sonst den Probeport fest. Dasselbe beim Abgleich mit der Grundkonfiguration
  und beim Zurückholen einer Fassung: eine aus der Zeit der Probe nähme die Ziele
  später vom Netz.
- **Eine frische Installation beginnt von selbst so**, wenn beim ersten Start auf 80
  oder 443 schon etwas lauscht (`besideOthers` in `lib/bootstrap.ts`). Eine
  vorhandene `haproxy.cfg` rührt der Start nicht an.
- **Ein Hauptknoten übernimmt nicht zur Probe**: der Abgleich überträgt die Datei, wie
  sie ist, und die Folgeknoten lauschten dann ebenfalls daneben.
- **Erneuert wird während der Probe nicht** (`lib/acme/renew.ts`): Port 80 führt noch
  zum alten Server, und der erneuert selbst.
- **Beendet wird sie unter „Ziele“** (Lauf `trial-end`). Lauscht das alte HAProxy dann
  noch, bedienen beide neue Verbindungen, bis es beendet ist. Genau das macht die
  Übergabe ohne Lücke möglich, gemessen in [`installation.md`](installation.md#umzug-von-einem-haproxy-auf-dem-host).
  Hält den Port ein Programm, das ihn nicht teilt, scheitert das Neuladen, und die
  Probe läuft weiter.

### Fassungen der Konfiguration: `lib/haproxy/config-versions.ts`

Nach jedem gelungenen Schreiben an `haproxy.cfg` speichert Strix den Stand als
Fassung. Unter „HAProxy", Reiter „Fassungen" (`?bereich=fassungen`) steht die
Liste, je Fassung der Unterschied zu heute und „Zurückholen". Die Datei bleibt
die Wahrheit: gelesen und gerechnet wird weiter nur aus ihr, die Fassungen sind
Historie.

| Datei | Wofür |
|---|---|
| `config-version-store.ts` | Collection `haproxy_versions`: festhalten, begrenzen, verschlüsseln |
| `config-versions.ts` | auflisten, vergleichen, zurückholen, für Oberfläche, API und MCP |
| `config-version-check.ts` | worauf eine Fassung zeigt, und was davon fehlt (rein) |
| `line-diff.ts` | zeilenweiser Unterschied (rein) |
| `config-secrets.ts` | Hashes und Schlüssel ausblenden (rein) |

- **Festgehalten wird in `installAndReload`**, der einen Stelle, die jeder
  Schreibweg nimmt, und dort zweimal. Vor dem Backup der Stand, der gleich
  ersetzt wird: ist er nicht die neueste Fassung, hat ihn jemand außerhalb von
  Strix geändert, und er bekommt eine eigene Fassung (`manual`). Nach dem
  gelungenen Reload der neue Stand. Scheitert der Reload, entsteht keine
  Fassung: der Stand hat nie gegolten.
- **Wer und welcher Vorgang** kommt über `withConfigOrigin` (ein
  `AsyncLocalStorage`) vom Aufrufer: `runner.ts` setzt es für jeden Lauf,
  `maintenance-actions.ts` für die Grundkonfiguration, `lib/sync/apply.ts` für
  den Abgleich. **Ein neuer Aufrufer, der ohne Lauf schreibt, muss es auch
  setzen.** Ohne das steht „Fassung nicht gespeichert" in den Schritten.
- **Je Inhalt eine Zeile** (Prüfsumme). Kommt ein Stand wieder, rückt seine
  Zeile nach vorn. Wann es ihn zum ersten Mal gab, sagt `$createdAt`. Es bleiben
  die letzten 50 (`VERSIONS_KEEP`).
- **Der Text liegt gepackt und verschlüsselt in der Datenbank** (`lib/crypto.ts`)
  und geht nie in Lauf, Audit oder Log. Hinaus geht nur der Unterschied, mit
  `***` statt Hashes, Cookie-Werten, Passwörtern und Keys, auch in der
  Oberfläche. Verglichen wird vor dem Ausblenden: ein geändertes Passwort steht
  als zwei gleich aussehende Zeilen da, nicht als „kein Unterschied". Wer eine
  neue Zeile mit einem Geheimnis in die Datei schreibt, ergänzt
  `config-secrets.ts` samt Test.
- **Ein Fehler beim Speichern hält keinen Vorgang auf.** Das Backup neben der
  Datei gibt es weiterhin, der Schritt sagt es, der Grund steht im Log.
- **Der Unterschied läuft von heute zur Fassung**, also in der Richtung des
  Zurückholens. `base-config-diff.ts` taugt dafür nicht: es vergleicht
  Direktiven ohne Reihenfolge und Kommentare.

**Zurückholen ist ein gewöhnlicher Lauf** (`version-restore`, `restoreConfig` in
`provision.ts`): Lock, Prüfsumme, `haproxy -c` neben der gültigen Datei, Backup,
Reload, bei Fehler zurück. Vorher wird abgelehnt (`409`, nichts geändert), wenn

- die Fassung eine Datei unter `/etc/haproxy` nennt, die es nicht mehr gibt
  (Zertifikat, CA, Fehlerseite, andere). Seiten der Passwortsperre, Länderlisten
  und die Dateien der Schutzregeln samt Sperrlisten schreibt der Vorgang selbst
  (`WRITTEN_BY_RUN`); für die Länderlisten
  muss die GeoIP-Tabelle da sein,
- eine Domain zurückkäme, für die im Ordner `certs` kein gültiges Zertifikat
  liegt. `haproxy -c` sagt dazu nichts, und mit `strict-sni` käme keine
  Verbindung zustande,
- die Oberfläche von Strix nicht mehr am selben Backend landete
  (`refuseSurfaceLoss` in `protected.ts`: verglichen wird das Backend, denn in
  einer alten Fassung kann eine Wildcard dieselbe Domain bedienen),
- der alte Zugriffsschutz den träfe, der gerade zurückholt (`lockoutReason`),
- HAProxy das PROXY-Protokoll danach von anderen Adressen erwartet und die Verbindung des Aufrufers abreißen könnte
  (`proxyProtocolWarning`). Das ist eine Rückfrage: mit `confirmProxyProtocol: true` geht es trotzdem,
- dieser Knoten ein Folgeknoten ist.

**Eine Fassung aus der Zeit vor der Umbenennung** geht beim Öffnen durch
`renameConfig` (`lib/legacy/config.ts`): Vergleich und Zurückholen sehen sie mit
den heutigen Bezeichnern. Sind experimentelle Funktionen ausgeschaltet, kommt die
Fassung ohne ihre Schutzregeln zurück ([`schutzregeln.md`](schutzregeln.md#experimentell)).

**Was nicht mitkommt:** Zertifikate, DNS-Einträge, Fehlerseiten und alles andere,
was nicht in `haproxy.cfg` steht.

### Die Logs: `/reverse-proxy/logs`

Je Quelle ein Reiter. **„Vorgänge"** ist die Historie dessen, was Strix an
der Konfiguration geändert hat (`haproxy_runs`, `GET /api/haproxy/runs`).
**„HAProxy-Log"** ist, was HAProxy selbst schreibt: jede Anfrage und jede
Meldung des Prozesses (`GET /api/haproxy/log`). Der Reiter steht in der Adresse
(`?ansicht=haproxy`). Die Seite liegt in `app/(app)/reverse-proxy/logs/`
(`page.tsx` mit den Reitern, `RunsView.tsx`, `HaproxyLogView.tsx`), ihr CSS in
`app/logs.css`, das `tests/ui/css-classes.test.ts` über `PAGE_CSS` mitliest.

- **Kein seitliches Scrollen.** Beide Tabellen haben `table-layout: fixed`,
  feste Breiten für die kurzen Spalten und kürzen lange Inhalte mit dem vollen
  Text im Tooltip (`.logs-tip` an der Hülle, nicht am kürzenden Element: dessen
  `overflow: hidden` schnitte die Sprechblase ab). Wird der Platz knapp, wird
  jede Zeile zur Karte mit den Etiketten aus `data-label`. Gemessen wird das
  über eine Container-Abfrage auf `.logs-table-wrap` und nicht über die
  Fensterbreite, weil die Seitenleiste ihren Teil nimmt. Bei den Vorgängen
  stehen „Ausgelöst von" unter dem Vorgang und die Dauer unter dem Zeitpunkt:
  neun Spalten passten neben der Seitenleiste nicht.
- **Gelesen wird nur die Datei des Mitschnitts** (`HAPROXY_LOG_FILE` aus
  `lib/haproxy-log.ts`), über `tail -n` aus `buildCommand`. Der Pfad ist eine
  Konstante, Suche und Filter laufen in Node über die gelesenen Zeilen und gehen
  in kein Kommando. Ohne Filter liest ein Aufruf so viele Zeilen, wie er zeigt
  (200 bis 2000). **Mit Filter liest er ein festes Fenster von 20 000 Zeilen**
  (`FILTER_WINDOW`): unter den letzten 200 ist auf einem belebten Proxy selten
  ein 5xx. Die Seite sagt, in wie vielen Zeilen gesucht wurde.
- **Zerlegt wird in `lib/haproxy/log-view.ts`**, rein und ohne Shell prüfbar
  (`tests/haproxy/log-view.test.ts`): Anfrage (`option httplog`),
  TCP-Verbindung (`option tcplog`), Verbindungsfehler vor der ersten Anfrage
  (`https/1: SSL handshake failure`), Meldung von HAProxy (`[NOTICE]`,
  `[WARNING]`, `[ALERT]` und die Sätze ohne Stufe wie `Server x/y is DOWN`).
  **Was keiner Form entspricht, kommt als rohe Zeile** und nicht gar nicht:
  eine unbekannte Zeile ist oft genau die gesuchte. Die Adresse wird wie in der
  Statistik von rechts vom Port getrennt (IPv6). Die Zeit ist die aus dem Kopf
  des Mitschnitts (UTC), nicht das Annahmedatum in der Zeile.
- **Ehrliche Nullwerte.** Die Route liefert `exists` und den Zustand des
  Mitschnitts (`logFollowerStatus()`, mit `started` und `connected`). Fehlt die
  Datei, sagt die Seite, warum (Mitschnitt läuft nicht, ist nicht verbunden,
  oder HAProxy hat noch nichts geschrieben) statt einer leeren Liste. Ist die
  Datei da, der Mitschnitt aber getrennt, steht über den Zeilen, dass sie der
  letzte Stand sind. Unter macOS läuft der Mitschnitt nie (`startLogFollower`
  nur unter Linux), lokal sieht man deshalb den Leerzustand.
- **Die Seite pollt alle zehn Sekunden**, solange „Mitlaufen" an ist. Wer eine
  Zeile liest, schaltet es ab, damit sie nicht wegrutscht. Die Vorgänge pollen
  wie bisher alle zwanzig Sekunden.
- Die rotierte Vorgängerin (`haproxy.log.1`) wird nicht gelesen: direkt nach
  dem Beiseitelegen zeigt der Reiter deshalb nur die wenigen neuen Zeilen.

## Warum die Grundkonfiguration so aussieht

Was in `base-config.ts` steht, ist der heutige Stand der Empfehlungen, jede Zeile mit
ihrem Grund. `pnpm haproxy:verify-config` schreibt eine Datei mit jedem Zusatz, den die
Oberfläche anbietet, und lässt sie von HAProxy 2.8, 3.0 und der mitgelieferten Fassung
prüfen. Eine Warnung zählt dabei als Fehler.

- **`default-server init-addr last,libc,none`**: ohne die Zeile startet HAProxy nicht, wenn
  sich der Name eines einzigen Ziels nicht auflösen lässt (nachgesehen mit 2.8, 3.0 und
  3.4.9). Nach einem Stromausfall ist der DNS-Server im Netz oft langsamer oben, und dann
  fehlten alle Ziele. So fehlt nur dieses eine (`MAINT (resolution)`), und der Scheduler lädt
  neu, sobald der Name wieder eine Adresse hat (`unresolved.ts`). Kein `resolvers`-Abschnitt:
  der fragt nur DNS und kennt `/etc/hosts` nicht, ein Name von dort fiele im Betrieb aus.
- **`timeout tunnel 1h`, `timeout client-fin 30s`**: sonst trennt HAProxy einen WebSocket
  nach 50 Sekunden Stille.
- **`hard-stop-after 1h`**: nach jedem Neuladen lebt der alte Prozess, bis seine letzte
  Verbindung zu ist. Strix lädt bei jeder Änderung neu.
- **`setcap cap_net_bind_service`**: HAProxy öffnet für jede HTTP/3-Verbindung einen eigenen
  Socket auf Port 443, und zwar erst, wenn es schon als Benutzer `haproxy` läuft. Im Netz des
  Hosts darf der das nicht (`net.ipv4.ip_unprivileged_port_start` ist dort 1024, in einem
  Docker-Netz 0). Dann teilen sich alle Verbindungen den Socket des Listeners, nach einem
  Neuladen bekommt der neue Prozess ihre Pakete, und Besucher über HTTP/3 hängen rund zehn
  Sekunden. Gemessen mit 3.4.9 und der Grenze 1024: ohne die Zeile brach jede laufende
  HTTP/3-Anfrage ab, mit ihr keine. HAProxy kennt die Zeile in 2.8 und neuer, 2.6 lehnt sie ab.
  Hat der Container das Recht selbst nicht (`cap_drop`), startet der Prozess nicht, obwohl
  `haproxy -c` die Datei annimmt.
- **`http-check expect status 200-499`**: auch 401, 403 und 404 heißt, das Ziel lebt. Bis 0.6
  stand dort `200-399`, und eine Anwendung mit Anmeldung auf `/` bekam 503. Die alte Zeile
  wird weiter gelesen und beim nächsten Speichern des Ziels ersetzt.
- **`del-header Forwarded` und `Proxy`**: beides käme sonst ungeprüft vom Aufrufer an.
- **`prefer-client-ciphers`**: alle angebotenen Verfahren sind stark, das schnellste kennt
  der Client.

Bestehende Installationen bekommen neue Zeilen unter „HAProxy“, „Grundkonfiguration“
angeboten. Was fehlt, ist dort vorausgewählt.
