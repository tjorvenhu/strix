# Schutzregeln: Angriffsmuster, Sperren auf Zeit, Bot-Prüfung

Was HAProxy selbst abweist, ohne weiteren Container, ohne Lua und ohne Verbindung
nach außen. Der Kern steht in `lib/haproxy/shield.ts`, die Seite unter
„Sicherheit, Schutzregeln" (`app/(app)/reverse-proxy/schutz`). CrowdSec
([`crowdsec.md`](crowdsec.md)) geht weiter (Rumpf der Anfrage, OWASP-Regeln, Sperrliste
der Gemeinschaft) und läuft daneben. Der Zugriffsschutz (Adressen, Länder, Rate) steht in
[`reverse-proxy.md`](reverse-proxy.md) und unter „Einstellungen".

**Alles ist aus, bis es jemand einschaltet**, auch nach einem Update. Eine Regel, die
ungefragt Anfragen ablehnt, wäre ein Ausfall, den niemand bestellt hat.

## Was in `haproxy.cfg` steht

- Ein Block unter `# Schutzregeln` im HTTPS-Frontend, hinter dem Zugriffsschutz. Er zählt
  beim Lesen nur, wenn er neu geschrieben Zeile für Zeile so dasteht (`parseShield`).
  Sonst gilt er als von Hand geändert, wirkt weiter und wird nicht angefasst, bis jemand
  auf der Seite „Block ersetzen“ wählt (`replace: true`).
- Das Backend `tyto_bans` mit der `stick-table` der Treffer, nur solange gesperrt wird.
- `BOT_LINE` im Backend eines Ziels mit eigenem Schalter.
- Die Dateien unter `/etc/haproxy/tyto-shield/`: drei Listen mit Mustern und die Seite der
  Bot-Prüfung. `ensureShieldFiles` (`provision.ts`) schreibt sie vor jeder Prüfung der
  Datei, wenn sie abweichen. Eine neue Fassung von Tyto kommt so mit dem nächsten Vorgang an.

**Wer `shieldLines` ändert, muss die alte Fassung weiter erkennen.** Sonst gilt der Block jeder
bestehenden Installation nach dem Update als von Hand geändert und lässt sich nicht mehr
bearbeiten.

**`syncShield` läuft vor jeder Prüfung (`stageAndCheck`), nicht nur beim Speichern.**
`BOT_LINE` fragt eine Variable, die das Frontend ausrechnet. Fehlte die Rechnung, käme an
diesem Ziel niemand mehr durch, und `haproxy -c` sähe daran nichts Falsches.

Namen, die feststehen, weil bestehende Dateien daran hängen: `# Schutzregeln`,
`tyto_bans`, `/etc/haproxy/tyto-shield`, Cookie `tyto_bot`, Variablen `txn.tyto_bot_*`.

## Angriffsmuster

Gesucht wird im dekodierten Pfad, in den Parametern und im User-Agent
(`PROBE_PATTERNS`). Nicht im Rumpf: den müsste HAProxy dafür zwischenspeichern.

- **Lieber ein Muster zu wenig.** Ein falscher Treffer sperrt einen Besucher aus. Zu jedem
  Muster gehören Beispiele in `tests/haproxy/shield.test.ts`, die treffen, und solche, die
  es nicht dürfen (`/team/repo.git/info/refs` ist Git über HTTPS, `asleep (5 hours)` ist Text).
- **„Nur melden"** lehnt nichts ab und vermerkt `{muster}` in der Logzeile. Gedacht für die
  ersten Tage. Eine Sperre auf Zeit vermerkt `{sperre}`.
- **Pfade ohne Prüfung** gelten für alle Regeln dieser Seite. `/.well-known/` ist immer frei.

## Sperren auf Zeit

`track-sc0` zählt nur Treffer, keine gewöhnlichen Anfragen. Die Abfrage
`src,table_gpc0(tyto_bans)` verlängert den Eintrag nicht: die Dauer zählt ab dem letzten
Treffer. Zähler: `sc0` hier, `sc1` die Ratenbegrenzung, `sc2` die Passwortsperre. Steht in
der Datei schon eine eigene Regel mit `track-sc0`, lehnt `syncShield` ab.

Die Tabelle gehört dem Prozess. Nach jedem Neuladen von HAProxy beginnt sie leer. Gelesen
und geleert wird sie über den Stats-Socket (`lib/haproxy/bans.ts`).

## Bot-Prüfung

HAProxy stellt jedem Besucher eine Rechenaufgabe und prüft die Lösung bei jeder Anfrage
nach, ohne sich etwas zu merken:

    aufgabe = HMAC-SHA256(schlüssel, netz | fenster)      fenster = Zeit / 4 Stunden
    gelöst  = SHA-256(aufgabe.zahl) beginnt mit 3, 4 oder 5 Nullen (hexadezimal)
    cookie  = tyto_bot=fenster.zahl

- **An das Netz gebunden** (IPv4 ganz, IPv6 nach `/64`: Geräte wechseln ihre Adresse darin
  von selbst). Ein kopiertes Cookie nützt anderswo nichts.
- **Vier bis acht Stunden gültig**: im eigenen und im nächsten Fenster.
- **Der Schlüssel** steht nur in `haproxy.cfg`, entsteht beim ersten Einschalten und bleibt,
  solange irgendwo geprüft wird. Weder API noch MCP geben ihn heraus (`publicShield`).
- **Die Oberfläche ist ausgenommen** (`freeHost` aus `publicUrl`): ihre API und der
  MCP-Server lösen keine Aufgaben. Admin-IPs ebenso, und `/api/sync/` auf jedem Host: ein
  Folgeknoten hat seine eigene Adresse, und dieselbe Datei gilt auf beiden.
- **Die Seite** (`bot-page.ts`) liefert HAProxy mit `lf-file` aus. Darin ist `%` ein
  Sonderzeichen, `escapeLogFormat` verdoppelt jedes. SHA-256 rechnet das Skript selbst:
  `crypto.subtle` gibt je Versuch ein Promise zurück und wäre viel langsamer.

„Bei Andrang" vergleicht `fe_req_rate` mit dem Schwellwert, ganz ohne Tyto. Was die Prüfung
nicht kann: einen Angreifer aufhalten, der einen echten Browser fernsteuert. Suchmaschinen
kommen nicht durch, das sagt die Oberfläche an beiden Schaltern.

## Prüfen

`pnpm haproxy:verify-shield` (Docker) startet HAProxy 2.8, 3.0 und die mitgelieferte
Fassung, schickt Angriffe und gewöhnliche Anfragen, löst die Aufgabe mit dem echten Skript
der Seite und sieht nach, ob Sperren greifen, ablaufen und sich aufheben lassen. Wer
`shieldLines`, `PROBE_PATTERNS` oder `bot-page.ts` ändert, lässt es laufen.
