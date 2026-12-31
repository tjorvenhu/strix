# Captive Portal: angemeldete Adressen

Auf einer öffentlichen Seite unter eigener Adresse (`vpn.example.org`) meldet man sich mit dem
Strix-Konto an. Danach ist die öffentliche Adresse, von der man kommt, für eine begrenzte Zeit
freigeschaltet und erreicht Ziele und TCP-Weiterleitungen, die sonst zu sind. Gedacht für alles ohne
Anmeldung im Browser: SSH, Datenbanken, RDP, Apps. Für reine Websites gibt es die Sperre auf Benutzer
([`reverse-proxy.md`](reverse-proxy.md), „Die Sperre auf Benutzer").

Eingerichtet wird unter „Sicherheit, Captive Portal". Wer durchkommt, steht am Ziel („Angemeldete
Adressen“ bei den erlaubten Adressen, oder als Ausnahme neben Benutzern und Passwort) und an der
TCP-Weiterleitung. Vorgabe ist aus: ohne Portalseite und ohne Auswahl steht davon keine Zeile in
`haproxy.cfg`.

## Wo was liegt

| Datei | Was |
|---|---|
| `lib/haproxy/portal.ts` | Was in `haproxy.cfg` steht: Regeln, Zurücklesen, die Portalseite. Rein |
| `lib/haproxy/portal-runtime.ts` | Was das laufende HAProxy erfährt: Listen ersetzen, Verbindungen trennen |
| `lib/portal/grants.ts` | Die Freischaltungen in der Datenbank, Cookie und Nachweis |
| `lib/portal/sync.ts` | Der eine Weg von dort zu HAProxy |
| `lib/portal/visitor.ts`, `page.ts`, `answer.ts` | Die öffentliche Seite. Die Anmeldung davor ist `lib/auth/site-login.ts` |
| `lib/portal/actions.ts`, `names.ts` | Einrichten und Verwalten, für Oberfläche, API und MCP |

## Wie HAProxy das Ende selbst kennt

Je Eintrag eine Datei `/etc/haproxy/strix-portal/<id>.map`, je Zeile Adresse und Ende als Unix-Zeit.
HAProxy schlägt die Adresse nach (`map_ip_int`) und vergleicht mit seiner Uhr (`date,sub(…)`).

- **Eine Freischaltung läuft ab, auch wenn Strix steht.** Niemand muss sie wegnehmen.
- **Anmelden lädt nicht neu.** `syncPortal` schreibt die Datei und tauscht die Liste im laufenden
  Prozess in einem Zug (`prepare map`, `add map @v`, `commit map`).
- **Ein Neuladen und ein Neustart ändern nichts**, auch das Ende nicht: beides liest die Datei. Eine
  `stick-table` täte das nicht, sie ist nach jedem Neuladen leer, und ihr Ablauf begänne neu.
- **Im Zweifel zu.** Wer nicht in der Liste steht, bekommt als Ende 0. Ist nur „Angemeldete Adressen“
  gewählt, gibt es keine leere Liste, die „offen für alle“ hieße: die Absage steht trotzdem da
  (`isOpenToAll`, `addressLockRules` mit `allowAcl: null`).
- **Fehlt eine Liste, lädt HAProxy nicht.** `prepareConfig` legt sie vor jeder Prüfung an, und zwar mit
  dem Inhalt für die Fassung, die gleich gilt.

Wessen Adressen zählen, steht als ACL `portal_<id>` in der Datei. Keine Regel benutzt sie, HAProxy
rechnet sie also nie aus. So bleibt `haproxy.cfg` die Wahrheit, für Fassungen und Abgleich.

Reihenfolge an einem Ziel: volle Ausnahmen, gesperrte Pfade, offene Pfade, angemeldete Adressen, dann
die Sperre. Ein gesperrter Pfad bleibt auch für angemeldete Adressen gesperrt.

## Freischaltungen

- **Je Adresse ein eigenes Ende.** Verlängert wird nur, von wo die offene Seite sich gerade meldet. Wer
  das WLAN wechselt, hält das alte nicht mit offen. Geschrieben wird erst nach einem Zehntel der Dauer.
- **Nach einer Woche ist Schluss** (über einen Anbieter nach einem Tag), auch wenn die Seite offen bleibt:
  dieselben Fristen wie vor einer Website.
- **Eine kürzere Dauer gilt auch für offene Freischaltungen** (`capGrants`, bei jedem Angleichen): keine Adresse
  ist länger frei, als eine neue es wäre. Eine längere verlängert erst, wenn die Seite sich wieder meldet.
- **Ist `haproxy.cfg` nicht ganz zu lesen, ändert `syncPortal` nichts** (`readWholeConfig`). Ein Vorgang leert die
  Datei kurz, bevor er sie schreibt. Als „kein Portal“ gelesen, wären alle Freischaltungen weg.
- **Der Stand des Kontos zählt mit.** Neues Passwort, Sperre, entferntes Konto, entzogene Gruppe: `syncPortal`
  rechnet nach jeder Handlung an Konten neu, dazu jede Minute (`strix-admin` läuft am Server vorbei).
- **Fällt eine Adresse vor ihrem Ende weg, enden ihre laufenden Verbindungen**, auch die im alten Prozess
  nach einem Neuladen (über den Master-Socket, `oldWorkers`). Aber nur, was allein über die Freischaltung
  erlaubt war (verglichen wird mit dem, was HAProxy zuletzt gesagt bekam, nicht mit der Datei: die schreibt schon der
  Vorgang, der etwas ändert): eine feste Adresse behält ihre Verbindung, und an einem Ziel mit Anmeldung, Passwort oder
  offenen Pfaden wird nichts getrennt, weil dort nicht zu sagen ist, worüber jemand kam.
- **Beim gewöhnlichen Ablaufen bleiben laufende Verbindungen offen.** Neue gehen nicht mehr.

## Die Adresse

- **Sie kommt nur aus der Verbindung, die HAProxy sieht.** Das Backend der Portalseite setzt
  `X-Forwarded-For` selbst, was auch immer im Block der globalen Einstellungen steht. Nie zählt ein Wert,
  den der Browser mitschickt.
- **Steht ein CDN oder Proxy davor, schaltet Strix nichts frei**, soweit er sich nennt (`PROXY_HEADERS`): die
  Adresse wäre seine, und die teilen sich fremde Besucher. Dasselbe gilt für die eigenen Adressen des
  Servers. Ein Proxy, der sich nicht nennt, ist nicht zu erkennen: vor ihm geht es nur mit dem PROXY-Protokoll.
- **Eine fremde Seite kann niemanden freischalten.** Der Weg zum Anbieter beginnt nur mit einem Klick auf der
  Portalseite (`startedHere`): wer dort noch angemeldet ist, bekäme davon sonst nichts mit.
- **IPv6 gilt als /64**, weil Geräte ihre Adresse darin wechseln.
- **IPv4 und IPv6:** Wer beides hat, kommt mit dem Browser über das eine und mit SSH vielleicht über das
  andere. Hat die Domain A und AAAA, richtet Strix nach dem Anlegen zwei weitere Namen ein, einen nur mit
  A und einen nur mit AAAA (`vpn-v4.example.org`, `vpn-v6.example.org`), neben dem Namen und nicht
  darunter, damit auch ein Wildcard-Zertifikat passt. Die Seite ruft beide auf und bringt einen Nachweis
  mit, der eine Minute gilt und von Strix unterschrieben ist. Hat der Server nur IPv4, reicht IPv4.
- **Ein zweiter Lauf, nicht derselbe.** Scheitert das Zertifikat für die zwei Namen (IPv6 von außen zu),
  steht das Portal trotzdem und erfasst eine Adresse. Die Seite in Strix sagt es und bietet „Einrichten“ an.
- Ändert sich die Adresse des Anschlusses, zieht der tägliche Lauf die beiden Einträge nach.

## Die Portalseite

Ein Ziel in der Gruppe `STRIX`, dessen Backend Strix ist. `PORTAL_PAGE_LINES` lässt nur vier genaue Pfade
durch (`/`, `/.strix/anmelden`, `/.strix/portal`, `/.strix/adresse`), alles andere ist 404. **Ohne diese
Zeilen stünde die Oberfläche offen**, deshalb gehen sie bei keiner Änderung verloren (`replaceService`), und
ein Ziel, an dem eine davon fehlt, lässt sich nur noch ansehen.

Unter „Ziele" steht sie nicht, wie das Ziel der Oberfläche. Ausschalten heißt pausieren: Zertifikat und
DNS-Eintrag bleiben. Vorher nennt die Rückfrage, welche Einträge danach für alle zu sind.

Am Ziel der Oberfläche selbst braucht es neben angemeldeten Adressen mindestens eine feste
(`refuseSurfaceLockout`). Sonst käme niemand mehr hinein, der das Portal wieder einschalten könnte.

## Hochverfügbarkeit

**Freischaltungen gelten je Knoten.** Der Ordner `strix-portal` und die Tabelle `portal_grants` gehen nicht
mit: jede Anmeldung wäre sonst ein Abgleich, der auf dem Folgeknoten HAProxy neu lädt. Auswahl, Portalseite,
Zertifikat und Dauer kommen mit. Wechselt die gemeinsame Adresse den Knoten, meldet sich die offene Seite
dort mit einem Cookie, den der andere Knoten nicht kennt, und zeigt die Anmeldung. Bis dahin ist zu.

## Protokoll

`portal_opened` (auch bei einer weiteren Adresse), `portal_ended`, `portal_removed`, `portal_updated`.
Fehlversuche stehen als `login_failed` und `2fa_failed` mit „Captive Portal". Ablaufen und Verlängern
stehen nirgends.

## Prüfen

`pnpm haproxy:verify-portal` (Docker, 2.8, 3.0 und die mitgelieferte Fassung): zu vor der Anmeldung, offen
danach, zu nach Ablauf ohne Strix, offen nach Neuladen und Neustart, für HTTP und TCP, dazu das Trennen und
die Pfade der Portalseite. `tests/portal/portal-flow.test.ts` läuft gegen eine Datenbank,
`tests/haproxy/portal.test.ts` hält die Datei fest.

## Auswahl und Aussehen

- **Ohne Auswahl sieht jeder nur „Kein Zugriff“.** Deshalb fragt der Assistent des Portals gleich, was darüber
  erreichbar sein soll und für wen (`lib/portal/access.ts`), und die Seite bietet es danach unter „Darüber
  erreichbar“ an. Geschrieben wird dasselbe wie im Dialog des Ziels, dort ändert man es auch wieder. Beim
  Einrichten wartet die Auswahl, bis die Seite steht, ohne Frist (`pageAfter`): der Vorgang kann lange hinter
  anderen anstehen. Es zählt die Datei und nicht sein Ausgang, denn mit einem gescheiterten DNS-Eintrag endet er als
  Fehler, und die Seite steht trotzdem. Ein Eintrag hält die übrigen nicht auf. Entsteht für ihn kein Vorgang,
  steht er als gescheitert unter „Vorgänge“ und geht als `run_failed` hinaus (`recordRefused`).
- **Eine bisher offene Weiterleitung ist danach für alle anderen zu.** Das steht vor dem Speichern da.
- **Das Aussehen kommt aus der Darstellung**, oder aus den Fehlerseiten, wenn jemand die selbst gestaltet hat. Unter
  „Gestalten“ bekommt das Portal ein eigenes (`lib/portal/design-store.ts`, dieselbe Form und dieselben Felder wie
  die Fehlerseiten). Die Seite schickt Strix und nicht HAProxy: das Logo darf 256 KB haben statt gut 10, und
  gespeichert gilt es sofort. Das Symbol im Tab steckt in der Seite, weil unter dieser Domain keine Datei erreichbar ist. Welches es ist,
  entscheidet `accessIcon`: das eigene, das der Darstellung, der Anfangsbuchstabe des Namens, das Logo, das Zeichen von Strix.
- **Die Gestaltung geht beim Abgleich mit** ([`hochverfuegbarkeit.md`](hochverfuegbarkeit.md)).

## Was eine Adresse nicht unterscheiden kann

Freigeschaltet ist der ganze Anschluss: hinter einer IPv4 stehen alle Geräte im selben Netz. An einem Port wie SSH
sieht HAProxy nur die Adresse und den verschlüsselten Strom, einen zweiten Faktor kann es dort nicht verlangen. Den
muss der Dienst selbst haben (SSH-Schlüssel), oder ein VPN davor. Vor einer Website geht es: die Sperre auf Benutzer gilt
je Browser, dort braucht es das Portal nicht. Die Auswahl der Ziele sagt das, sobald eine Website dabei ist.
