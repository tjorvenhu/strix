# Schutzregeln: Angriffsmuster, Verhalten, Sperrlisten, Bot-Prüfung

Was HAProxy selbst abweist, ohne weiteren Container und ohne Lua. Nach außen geht nur
Strix, und nur um eine eingeschaltete Sperrliste zu holen. Der Kern steht in
`lib/haproxy/shield.ts`, die Seite unter „Sicherheit, Schutzregeln"
(`app/(app)/reverse-proxy/schutz`). Der Zugriffsschutz (Adressen, Länder, Rate) steht in
[`reverse-proxy.md`](reverse-proxy.md) und unter „Zugriff".

**Alles ist aus, bis es jemand einschaltet**, auch nach einem Update. Eine Regel, die
ungefragt Anfragen ablehnt, wäre ein Ausfall, den niemand bestellt hat. Und alles gilt als
experimentell: ein Schalter nimmt es auf einmal weg (siehe „Experimentell").

## Was in `haproxy.cfg` steht

- Ein Block unter `# Schutzregeln` im HTTPS-Frontend, hinter dem Zugriffsschutz. Er zählt
  beim Lesen nur, wenn er neu geschrieben Zeile für Zeile so dasteht (`parseShield`).
  Sonst gilt er als von Hand geändert, wirkt weiter und wird nicht angefasst, bis jemand
  auf der Seite „Neu schreiben“ wählt (`replace: true`).
- Bis zu drei Backends, die nur eine `stick-table` tragen: `strix_bans` für die Treffer der
  Angriffsmuster, `strix_watch` und `strix_caught` für auffälliges Verhalten. Jedes steht nur
  da, solange es gebraucht wird.
- `BOT_LINE` im Backend eines Ziels mit eigener Bot-Prüfung, `CALM_LINE` im Backend eines
  Ziels, dessen Fehler nicht zählen.
- Die Dateien unter `/etc/haproxy/strix-shield/`: drei Listen mit Mustern, die Seite der
  Bot-Prüfung und je eingeschalteter Sperrliste eine Datei `list-<id>.lst` (`shieldListFiles`).
  `ensureShieldFiles` (`provision.ts`) schreibt Muster und Seite vor jeder Prüfung der Datei,
  wenn sie abweichen. Eine neue Fassung von Strix kommt so mit dem nächsten Vorgang an.

**Wer `shieldLines` ändert, muss die alte Fassung weiter erkennen.** Sonst gilt der Block jeder
bestehenden Installation nach dem Update als von Hand geändert und lässt sich nicht mehr
bearbeiten.

**`syncShield` läuft vor jeder Prüfung (`stageAndCheck`), nicht nur beim Speichern.**
`BOT_LINE` fragt eine Variable, die das Frontend ausrechnet. Fehlte die Rechnung, käme an
diesem Ziel niemand mehr durch, und `haproxy -c` sähe daran nichts Falsches.

Namen, die feststehen, weil bestehende Dateien daran hängen: `# Schutzregeln`,
`strix_bans`, `strix_watch`, `strix_caught`, `/etc/haproxy/strix-shield`, Cookie `strix_bot`,
Variablen `txn.strix_*`.

### Nach einem Update

Ändert eine neue Fassung von Strix die Zeilen des Blocks, erkennt `parseShield` die alten weiter,
und jeder Vorgang schreibt sie um. Darauf wartet niemand: fünf Minuten nach dem Start bringt
`site-access-refresh.ts` die Datei selbst auf die heutige Fassung (`shieldOutdated`,
`alignConfig`), mit Prüfung, Backup und einem Neuladen. Die fünf Minuten sind Absicht: kommt nach
einem gescheiterten Update das alte Abbild zurück, erkennt es seinen Block noch. Ein von Hand
geänderter Block bleibt, wie er ist, und auf einem Folgeknoten kommt die Datei vom Hauptknoten.

### Die Reihenfolge der Zeilen

Sie ist nicht beliebig (`shieldLines`):

1. **Die ACL der freien Pfade**, immer. Eine Bedingung auf eine unbekannte ACL lehnt
   HAProxy ab. Sie gilt nur, wenn sich am Pfad nichts auflösen lässt (`strix_shield_unclear`):
   HAProxy vergleicht ihn roh, die Anwendung dahinter löst `..` und `%2e` oft auf, und mit
   `/.well-known/../login` wäre sonst jede Seite frei. Freie Adressen sind eine zweite Zeile mit demselben Namen, und nur, wenn es
   welche gibt: sonst gälte jeder Block von vor dieser Zeile als von Hand geändert.
2. **Alle Gründe, dann ein Vermerk, dann die Absagen.** Nach einer Absage liest HAProxy
   nicht weiter, der Grund käme nicht mehr ins Log. Es gibt ein Feld für alle Gründe
   (`txn.strix_why`, im Log `{liste}`, `{netz}`, `{muster}` oder `{sperre}`): jede eigene
   `capture`-Regel hinge der Logzeile ein weiteres an.
3. **Zählen und Absage der Angriffsmuster.** Wer schon gesperrt ist, kommt nicht bis
   hierher. Seine Anfragen verlängern die Sperre also nicht.
4. **Zählen für das Verhalten**, hinter jeder Absage: gezählt wird nur, wer durchkam.
5. **Die Bot-Prüfung.**

**Drei Tabellen, ein Zähler.** Alle drei zählen über `sc0`. HAProxy nimmt je Anfrage nur die
erste Regel mit `track-sc0`, und die Reihenfolge sorgt dafür, dass es die richtige ist: ein
Treffer der Muster oder ein neuer Eintrag in `strix_caught` endet mit 403, bevor
`strix_watch` an die Reihe kommt. `sc1` gehört der Ratenbegrenzung, `sc2` der Passwortsperre.
Steht in der Datei schon eine eigene Regel mit `track-sc0`, lehnt `syncShield` eine Sperre ab:
eine der beiden Regeln zählte sonst still nichts.

## Angriffsmuster

Gesucht wird im dekodierten Pfad, in den Parametern und im User-Agent
(`PROBE_PATTERNS`). Nicht im Rumpf: den müsste HAProxy dafür zwischenspeichern.

- **Lieber ein Muster zu wenig.** Ein falscher Treffer sperrt einen Besucher aus. Zu jedem
  Muster gehören Beispiele in `tests/haproxy/shield.test.ts`, die treffen, und solche, die
  es nicht dürfen (`/team/repo.git/info/refs` ist Git über HTTPS, `asleep (5 hours)` ist Text).
- **„Nur melden"** lehnt nichts ab und vermerkt `{muster}` in der Logzeile. Gedacht für die
  ersten Tage.
- **Pfade ohne Prüfung** gelten für alle Regeln dieser Seite. `/.well-known/` ist immer frei.
  Mit `..`, Rückstrich oder kaputter Kodierung gilt ein Pfad nicht als frei.
  Eine Sperre auf Zeit gilt trotzdem überall: wer gesperrt ist, bekommt auch dort 403.

- **Adressen ohne Prüfung** (`freeIps`, Adressen und Netze, höchstens 50) gelten genauso für
  alle Regeln dieser Seite, aber nur für sie. Gedacht für einen Dienst, der von außen zugreift
  und wie ein Angreifer aussieht. Durch Länderregeln (für alle und am Ziel), Ratenbegrenzung und die Sperre eines
  Ziels kommt er damit nicht. Hier stehen auch die Admin-IPs einer Installation
  von vor 0.12, die von allen Regeln ausgenommen waren (`parseShield`).

## Sperren auf Zeit

Gemeint ist die Sperre nach Angriffsmustern (`ban`). `strix_bans` zählt nur Treffer, keine
gewöhnlichen Anfragen. Die Abfrage `src,table_gpc0(strix_bans)` verlängert den Eintrag nicht:
die Dauer zählt ab dem letzten Treffer.

Alle Tabellen gehören dem Prozess. Nach jedem Neuladen von HAProxy beginnen sie leer, also
auch nach jedem Vorgang und nach dem täglichen Holen der Sperrlisten, wenn sich eine
geändert hat. Wer weitermacht, ist nach denselben Treffern wieder gesperrt. Gelesen und
geleert werden sie über den Stats-Socket (`lib/haproxy/bans.ts`). Eine Freigabe leert alle
drei: bliebe der Zähler in `strix_watch` stehen, wäre die Adresse mit der nächsten Anfrage
wieder gesperrt.

## Auffälliges Verhalten

Sperrt Adressen, die Passwörter raten oder nach Lücken suchen (`guard`). Zwei Zähler, jeder
für sich abschaltbar (`null`), mindestens einer muss zählen:

| Feld | Gezählt wird | Vorschlag |
|---|---|---|
| `logins` | gescheiterte Anmeldungen in zehn Minuten | 10 |
| `scans` | Seiten, die es nicht gibt (404), in einer Minute | 100 |

Zehn falsche Passwörter in zehn Minuten tippt niemand aus Versehen. Hundert fehlende Bilder
in einer Minute hat eine kaputte Seite dagegen schnell beisammen, deshalb liegt der zweite
Vorschlag so hoch.

**Was als gescheiterte Anmeldung zählt:** eine Antwort 401 oder 403 auf eine Anfrage, die
etwas abschickt (`POST`) oder ein Passwort mitträgt (`Authorization: Basic`). Ein 401 auf ein
gewöhnliches `GET` zählt nicht: das ist meist eine App, die noch nicht angemeldet ist.
Anwendungen, die ein falsches Passwort mit 200 beantworten, erkennt die Prüfung nicht.
Falsche Passwörter an der Anmeldung vor einer Website
([`reverse-proxy.md`](reverse-proxy.md), „Die Sperre auf Benutzer“) zählen mit.
HAProxys eigene Antworten zählen nicht, weil `http-response` nur Antworten der Ziele
sieht. Die Passwortsperre von Strix zählt ihre Fehlversuche selbst.

**Warum zwei Tabellen.** `strix_watch` führt jede Adresse mit ihren Zählern, und jede Anfrage
erneuert den Eintrag. Eine Sperre daraus liefe nie ab, solange jemand weiter anfragt, und
endete zu früh, sobald die Rate sinkt. Wer zu weit ging, kommt deshalb einmal in
`strix_caught`. Dort zählt danach nichts mehr, und die Sperre läuft ab diesem Augenblick.
`strix_watch` hält Einträge 20 Minuten, das Doppelte des längeren Zeitraums, damit die Rate
über die ganzen zehn Minuten zählt.

**Was nicht zählt:**

- **Freie Adressen und freie Pfade.** Sie kommen gar nicht erst in die Tabelle.
- **Die Oberfläche von Strix** (`freeHost` aus `publicUrl`). Anmeldungen dort begrenzt Strix
  selbst.
- **Ziele mit `guardExempt`** („Von der Verhaltensprüfung ausnehmen"), in der Datei
  `CALM_LINE` im Backend. Für Anwendungen, die im normalen Betrieb oft mit 404 oder 401
  antworten, etwa Fotos ohne Vorschaubild. `CALM_LINE` setzt nur eine Variable
  (`txn.strix_calm`), die das Frontend beim Zählen der Antwort liest: erst das Backend weiß,
  welches Ziel die Anfrage bekam.

**Ausgenommen heißt nur: zählt nicht.** Wer anderswo gesperrt wurde, ist es an jedem Ziel,
auch an der Oberfläche. Wer sich selbst nicht aussperren will, trägt seine Adresse unter
„Adressen ohne Prüfung" ein. Mehrere Menschen hinter einem Anschluss zählen zusammen.

## Sperrlisten

Öffentliche Listen von Adressen und Netzen (`lists`). Wer darauf steht, bekommt 403 an jedem
Ziel, außer auf freien Pfaden und von freien Adressen. Die Quellen stehen in
`blocklist-sources.ts`:

| Kennung | Liste | Mindestens | Was zu bedenken ist |
|---|---|---|---|
| `spamhaus` | Spamhaus DROP, IPv4 und IPv6 | 200 | gekaperte Netze, trifft kaum je einen Falschen |
| `attackers` | blocklist.de | 1000 | Angreifer der letzten zwei Tage, darunter geteilte Anschlüsse |
| `tor` | Ausgänge des Tor-Netzes | 100 | auch Menschen, die nur anonym bleiben wollen |
| `vpn` | VPN-Anbieter (X4BNet) | 3000 | nur verbreitete Anbieter, kein Firmen-VPN |
| `hosting` | Rechenzentren und Clouds (X4BNet) | 10000 | auch Webhooks, Überwachung und eigene Server |

`tor`, `vpn` und `hosting` sagen nur, woher jemand kommt, nicht, dass er etwas will
(`ORIGIN_LISTS`). Sie haben deshalb drei Stufen: aus, prüfen (`checks`: die Aufgabe der
Bot-Prüfung, ein Browser löst sie von selbst) und sperren (`lists`). Eine Liste sperrt oder
prüft, nie beides. Wer über die API nur eines der beiden Felder nennt, stellt um.

**Wer bei `vpn`, `hosting` und jeder Prüfung immer durchkommt** (`txn.strix_home`):

- **Suchmaschinen und iCloud Privat-Relay**, nach den Listen ihrer Betreiber
  (`list-known.lst`). Nachgemessen im Dezember 2026: von Google und DuckDuckGo steht jedes
  Netz auf der Liste der Rechenzentren, und jedes IPv4-Netz von iCloud Privat-Relay auf der
  der VPN-Anbieter. Ohne die Ausnahme verlöre eine Website ihren Platz in der Suche und viele
  Besucher mit iPhone oder Mac.
- **Dieser Server selbst**: seine Schnittstellen und die Adressen, auf die die Domain von Strix
  zeigt. Dienste rufen einander oft über ihre öffentliche Adresse auf, und die gehört einem
  Rechenzentrum.
- **Die Oberfläche von Strix** (`freeHost`) und `/api/sync/`: wer selbst über ein VPN
  arbeitet, sperrt sich nicht aus, und Folgeknoten stehen meist in Rechenzentren.

Die Seite zeigt zu jeder dieser Listen, wen sie in den letzten 24 Stunden getroffen hätte
(`origins-read.ts`), und warnt, wenn die eigene Adresse daraufsteht.

**Der Quelle wird nicht getraut** (`blocklists.ts`). Eine kaputte oder gekaperte Liste soll
niemanden aussperren, der nicht darauf gehört:

- **Nur Adressen und Netze** erreichen die Datei. Jede andere Zeile fällt weg.
- **Einträge aus privaten und besonderen Netzen** (`10/8`, `192.168/16`, `fc00::/7` und
  andere) fallen heraus, sonst sperrte ein Eintrag das eigene LAN. Geprüft wird die Adresse
  des Eintrags, nicht, ob ein größeres Netz ein privates einschließt.
- **Zu große Netze** ebenso: bei IPv4 größer als `/8`, bei IPv6 größer als `/19`.
- **Zu wenige Einträge** sind ein Fehler der Quelle, etwa eine Fehlerseite mit Status 200.
  Jede Quelle hat ihre Mindestzahl.

**IPv4 und IPv6 haben je eine eigene `BlockList`.** Node prüft eine IPv4-Adresse auch in der
Form `::ffff:…`, und die liegt in `::/8`. In einer gemeinsamen Liste gälte damit jede
IPv4-Adresse als besonders, und keine Sperrliste hätte noch Einträge.

**Wann geholt wird** (`blocklist-fetch.ts`): beim Einschalten, vor der Prüfung der Datei
(`ensureBlocklists`), dann einmal am Tag im täglichen Lauf des Schedulers
(`refreshBlocklists`) und auf Knopfdruck mit `POST /api/haproxy/shield/lists`. Neu geladen
wird nur, wenn sich Einträge geändert haben. Geholt wird vor der Sperre der Läufe: eine
langsame Quelle hielte sonst jeden Vorgang auf. Hinaus geht nur die Anfrage nach der Datei.

**Scheitert das Holen, bleibt die alte Liste.** Eine alte Sperrliste ist besser als keine,
und ohne die Datei lüde HAProxy die ganze Konfiguration nicht. Die übrigen Listen kommen
trotzdem. Den Grund zeigt die Seite an der Liste. Beim ersten Einschalten gibt es noch keine
alte: dann scheitert der Vorgang, und nichts ändert sich.

Stand und Zahl stehen im Kopf der Datei, nicht in der Datenbank: so sagt die Seite, was
wirklich daliegt. Ein Folgeknoten holt nichts selbst, die Dateien kommen mit dem
Abgleich ([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)).

## Bot-Prüfung

HAProxy stellt jedem Besucher eine Rechenaufgabe und prüft die Lösung bei jeder Anfrage
nach, ohne sich etwas zu merken:

    aufgabe = HMAC-SHA256(schlüssel, netz | fenster)      fenster = Zeit / 4 Stunden
    gelöst  = SHA-256(aufgabe.zahl) beginnt mit 3, 4 oder 5 Nullen (hexadezimal)
    cookie  = strix_bot=fenster.zahl

- **An das Netz gebunden** (IPv4 ganz, IPv6 nach `/64`: Geräte wechseln ihre Adresse darin
  von selbst). Ein kopiertes Cookie nützt anderswo nichts.
- **Vier bis acht Stunden gültig**: im eigenen und im nächsten Fenster.
- **Der Schlüssel** steht nur in `haproxy.cfg`, entsteht beim ersten Einschalten und bleibt,
  solange irgendwo geprüft wird. Weder API noch MCP geben ihn heraus (`publicShield`).
- **Die Oberfläche ist ausgenommen** (`freeHost` aus `publicUrl`): ihre API und der
  MCP-Server lösen keine Aufgaben. Freie Adressen ebenso, und `/api/sync/` auf jedem Host: ein
  Folgeknoten hat seine eigene Adresse, und dieselbe Datei gilt auf beiden.
- **Die Seite** (`bot-page.ts`) liefert HAProxy mit `lf-file` aus. Darin ist `%` ein
  Sonderzeichen, `escapeLogFormat` verdoppelt jedes. SHA-256 rechnet das Skript selbst:
  `crypto.subtle` gibt je Versuch ein Promise zurück und wäre viel langsamer.

„Bei Andrang" vergleicht `fe_req_rate` mit dem Schwellwert, ganz ohne Strix. Was die Prüfung
nicht kann: einen Angreifer aufhalten, der einen echten Browser fernsteuert. Suchmaschinen
kommen nicht durch, das sagt die Oberfläche an beiden Schaltern.

## Warum jemand abgewiesen wurde: `lib/haproxy/rejections.ts`

Der Reiter „Abgewiesen" zeigt die letzten 24 Stunden: wie viele, wann und warum
(`RejectionSummary.tsx`), darunter je Adresse und Grund eine Zeile, höchstens 200. Die Übersicht
zeigt im Bereich „Abgewiesen" dieselbe Karte, die API und MCP geben dasselbe heraus. Alle nehmen
`readRejections` (`rejections-read.ts`): zwei Zählweisen hießen zwei Zahlen für dieselbe Frage. Ohne ihn
lässt sich eine Beschwerde („ich komme nicht mehr drauf") nur mit dem Log und der
Konfiguration nebeneinander klären. Dieselben Gründe stehen in der Statistik bei den letzten
Anfragen.

- **Der Grund ist zusammengesetzt, nicht abgelesen.** HAProxy vermerkt ihn nur bei den
  Schutzregeln (`{liste}`, `{netz}`, `{muster}`, `{sperre}`). Alles andere ergibt sich aus dem Ende der
  Sitzung (`P`: eine Regel lehnte ab, `L`: HAProxy antwortete selbst, `S`: das Ziel) und dem,
  was heute eingestellt ist. Wurde seither umgestellt, nennt die Zeile, was heute zutrifft.
- **Was die Anwendung selbst ablehnte, ein ausgefallenes Ziel, eine unbekannte Domain und eine
  fehlende Anmeldung stehen nicht dabei**: das war niemand, der abgewehrt werden sollte.
- **Gelesen werden höchstens 500.000 Zeilen**, bei einem eben gedrehten Log auch die vorige Datei.
  Reicht das Log keine 24 Stunden zurück, steht „Seit …" da (`complete`, `since`).
- **Wer die Bot-Prüfung löst, wurde nicht abgewiesen.** Die Aufgabe kommt mit 403, auch zu jedem
  neuen Besucher. Kam dieselbe Adresse danach durch, zählt die Zeile nicht. Ebenso die Seite der
  Passwortabfrage.
- **Jede Adresse öffnet ihr Fenster** (`AddressSheet.tsx`, das Fenster der Statistik): was sie
  aufrief, warum sie abgewiesen wurde, sperren.
- **Von dort geht es in einem Schritt zur Ausnahme.** Bei Angriffsmuster, Sperrliste, Sperre
  auf Zeit und Bot-Prüfung nimmt „Ausnahme anlegen" den Pfad oder die Adresse aus
  (`POST /api/haproxy/shield/exceptions`, dahinter `addFreePaths` und `addFreeIps`). Bei einer
  gesperrten Adresse oder einem gesperrten Land hebt „Zulassen" die Sperre auf
  (`POST /api/haproxy/blocks`). Zu den übrigen Gründen gibt es hier nichts zu tun.
- **Eine Ausnahme beendet auch eine laufende Sperre auf Zeit.** Der Vorgang lädt HAProxy neu,
  und die Tabellen beginnen leer.

## Experimentell

Experimentell ist, was auch jemanden aussperren kann, der nichts Böses will. Das gilt für
jede Regel hier. Die Seite und der Schalter der Bot-Prüfung am Ziel tragen
`ExperimentalBadge`, und unter „Allgemein" ist jede Funktion eine Kachel, die man an- und ausschaltet:
Angriffsmuster, auffälliges Verhalten, Sperrlisten, Bot-Prüfung (`lib/haproxy/experimental-features.ts`,
Einstellung `experimental`: die Liste der eingeschalteten). Das ist der schnelle Ausweg, wenn Besucher sich
beschweren. An heißt verfügbar: wirken tut eine Regel erst, wenn sie unter „Schutzregeln" eingestellt ist.
Vorgabe sind alle vier. Welche Einstellung an welcher Funktion hängt, steht in `FIELD_NEEDS`: „Prüfen" bei VPN
und Tor braucht Sperrlisten und Bot-Prüfung.

**Ausschalten verliert nichts.** Die Einstellungen liegen bis zum Einschalten in der
Datenbank (`shieldParked`). In der Datei können sie nicht bleiben: der Block ist dort die
Wahrheit, und was dasteht, wirkt. Geschrieben wird mit `replace: true`, der Schalter räumt
also auch einen von Hand geänderten Block weg. Zurückgeholtes bleibt aufgehoben, bis der Lauf durch ist:
wer vorher wieder ausschaltet, verlöre es sonst. Die Ausnahmen gelten für alle Regeln und gehen erst mit der letzten mit. Was Strix darin nicht erkennt, ist danach weg.

**`BOT_LINE` bleibt an den Zielen stehen**, sonst wüsste nach dem Einschalten niemand mehr,
welche Ziele geprüft wurden. Allein ließe sie niemanden durch, denn die Rechnung im Frontend
fehlt. Deshalb steht ohne die Bot-Prüfung am Ende des Blocks `PAUSED_LINE` (`botOff`): sie setzt für jeden
`txn.strix_bot_ok`. Sind alle vier aus, bleibt nur diese Zeile, und ohne Ziel mit Bot-Prüfung verschwindet der Block ganz. `CALM_LINE` bleibt
ebenfalls und tut nichts, weil niemand ihre Variable liest.

**Der Schalter gilt für jeden Schreibweg.** `shieldContext` gibt ihn jeder Prüfung der Datei
mit (`features` in `syncShield`). Eine zurückgeholte Fassung bringt die Regeln also nicht durch
die Hintertür zurück. Ausnahme ist auch hier ein von Hand geänderter Block: den fasst ein
gewöhnlicher Vorgang nicht an, er wirkt weiter. Wer die Schutzregeln ändern will, solange er aus ist, bekommt `409`.

**Scheitert der Lauf, gilt der Schalter wieder wie vorher**, samt der aufgehobenen
Einstellungen. Sonst sagte die Oberfläche „aus", während HAProxy weiter sperrt. Darauf
wartet der Prozess im Hintergrund, höchstens zehn Minuten. Ist in der Datei nichts zu ändern,
entsteht kein Lauf.

**Wer eine Regel baut, die Besucher fälschlich aussperren kann,** hängt sie an diesen
Schalter und setzt `ExperimentalBadge` daran.

## Prüfen

`pnpm haproxy:verify-shield` (Docker) startet HAProxy 2.8, 3.0 und die mitgelieferte
Fassung. Es schickt Angriffe und gewöhnliche Anfragen, meldet sich falsch an, sucht Seiten,
die es nicht gibt, und löst die Aufgabe mit dem echten Skript der Seite. Geprüft wird, ob
Sperren greifen, ablaufen und sich aufheben lassen, ob ausgenommene Ziele nicht zählen, ob
eine Sperrliste nur trifft, wer daraufsteht, und ob in der Pause jeder durchkommt. Wer
`shieldLines`, `PROBE_PATTERNS` oder `bot-page.ts` ändert, lässt es laufen.

Ohne Docker: `tests/haproxy/shield.test.ts` (Schreiben und Zurücklesen),
`rejections.test.ts` (die Gründe), `blocklists.test.ts` (was eine Quelle liefern darf) und `experimental.test.ts` (der Schalter
und sein Rückweg).
