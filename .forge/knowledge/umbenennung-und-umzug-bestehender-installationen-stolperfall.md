---
title: "Umbenennung und Umzug bestehender Installationen: Stolperfallen und Prüfen mit Docker-in-Docker"
summary: "Was beim Umbenennen des Projekts still brach (Schlüssel-Ableitungen, Skriptname im Updater, Sperr- und Bot-Seiten, Sortierung der Sicherungen, gemischte Installationen) und wie man Update und Umzug durchspielt. Vor dem Umbenennen einer Kennung lesen."
tags: ["stolperfalle","updates","docker","ablauf","tests"]
updated: "2026-12-22T16:15:16.333Z"
---

# Umbenennung und Umzug bestehender Installationen

Das Projekt hieß zweimal anders, bis 0.6 und in 0.7. Vorgabe des Nutzers: die früheren Namen kommen nirgends mehr vor, auch nicht in Doku, Wissen oder Commit-Texten. Wer sie im Code braucht, nimmt `OLD_NAMES` aus `bin/legacy-name.mjs`. Ablauf, Reihenfolge und die erlaubten Stellen stehen in `docs/betrieb.md`, „Installationen von vor der Umbenennung". Hier, was beim Umbau danebenging oder fast danebenging.

## Stolperfallen

- **Es gibt gemischte Installationen.** Wer von 0.6 auf 0.7 nur das Abbild getauscht hat, trägt an Compose-Datei, Containern und Datenbank den ersten Namen und in `haproxy.cfg` den zweiten. Jede Umstellung sieht deshalb einzeln nach allen Namen. Welchen die Container haben, sagen nur Variablen aus der Compose-Datei: ein Abbild setzt selbst welche mit seinem eigenen Namen (`FROM_IMAGE`).
- **Schlüssel-Ableitungen mit dem Namen darin brechen still.** Suchen und Ersetzen ändert auch das Salz, kein Test und kein Typecheck merkt es: `keyFingerprint` (die Rückspielung lehnt ab), `digest` in `lib/recovery-codes.ts` (Codes auf Papier gelten nicht mehr), der Abgleich (`lib/sync/envelope.ts`, beide Knoten brauchen dieselbe Fassung). Vor jeder Umbenennung nach `createHmac`, `createHash`, `hkdfSync` und `setAAD` suchen.
- **Der Updater der alten Fassung ruft im neuen Abbild den alten Skriptnamen auf,** und acme.sh hat sich das alte Kommando zum Neuladen je Zertifikat gemerkt. Deshalb die Verweise im `Dockerfile`, für jeden früheren Namen.
- **Wer nur das Abbild tauscht, behält Compose-Datei, Variablen, Container und Datenbank.** Daran darf der Start nichts umbenennen: scheitert das Update, muss das alte Abbild wieder hochkommen.
- **Sperrseite, Seite der Bot-Prüfung und haproxy.cfg wechseln zusammen.** Feldname, Variablen (`txn.…`) und Cookie nennt auch die Konfiguration. Nur eines umgestellt heißt: niemand kommt mehr durch, und `haproxy -c` sieht daran nichts Falsches.
- **Sortieren nach dem ganzen Dateinamen** räumte die neuen Sicherungen vor den alten weg, sobald der neue Name im Alphabet vor dem alten steht. Sortiert wird nach dem Zeitpunkt (`sort -t - -k 3`).
- **Das Ziel der Oberfläche** heißt wie das Projekt, weil der Assistent es so anlegt. Es wird samt Statistik mit umbenannt, eine Domain oder ein Backend mit dem Wort darin nicht.
- **Eine alte Kopie von install.sh holt die neue docker-compose.yml.** Mit der alten `.env` startete sie zweite Container auf denselben Daten. Deshalb bricht die Compose-Datei selbst ab (`x-umzug`). Und `install.sh` hält die alten Container erst an, wenn alle neuen Abbilder da sind.
- **Postgres liest `POSTGRES_DB` nur beim ersten Start,** und ein Benutzer kann sich nicht selbst umbenennen (`lib/db/legacy.ts`).
- **Testdaten tragen den Namen auch kodiert:** Zertifikate in den Fixtures heißen deshalb „Example Test CA", der Schlüsselname in `tests/dns/dns-wire.test.ts` steht als Bytes mit Länge.

## So prüft man es

Gegen echte alte Stände, nicht gegen nachgebaute Dateien. Docker-in-Docker spielt den Server:

1. Je Fall ein `docker run -d --privileged --name … docker:dind`, die Abbilder mit `docker save … | docker exec -i … docker load` hinein. Drei Fälle: 0.6.1 rein, 0.7.1 rein, 0.6.1 mit dem Abbild von 0.7.1 (gemischt).
2. Die Compose-Datei aus dem jeweiligen Tag nehmen. Konto über `/api/setup` anlegen, Zertifikate hochladen (`/api/setup/certificates` mit `{"source":"upload"}`, so braucht es kein ACME), ein Ziel für die Oberfläche, eins mit Passwortsperre, ein offenes. In 0.7 dazu Schutzregeln einschalten.
3. **(a) Update wie in der Oberfläche:** `docker run --rm -v /var/run/docker.sock:/var/run/docker.sock <neues Abbild> node /app/bin/<alter Name>-ctl.mjs replace <container> <abbild>`. **(b) Umzug:** das neue install.sh mit `STRIX_SOURCE=file:///<ordner>`.
4. Danach: Ziele erreichbar, Sperre lässt mit dem Passwort durch (303), Anmeldung gilt noch, kein früherer Name in `haproxy.cfg`, Ordnern und Datenbank. Die Umstellung läuft 20 Sekunden nach dem Start. Ein offener Tab braucht danach ein neues CSRF-Token (neu laden).

Git Bash: `MSYS_NO_PATHCONV=1` für `docker exec`, aber nicht für `docker cp`.
