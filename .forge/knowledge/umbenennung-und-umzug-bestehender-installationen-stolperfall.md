---
title: "Umbenennung und Umzug bestehender Installationen: Stolperfallen und Prüfen mit Docker-in-Docker"
summary: "Was beim Umbenennen des Projekts still brach (Schlüssel-Ableitungen, alter Skriptname im Updater, Feldname der Sperrseiten, alte install.sh) und wie man Update und Umzug einer alten Installation durchspielt. Vor dem Umbenennen einer Kennung lesen."
tags: ["stolperfalle","updates","docker","ablauf","tests"]
updated: "2026-12-22T13:35:55.043Z"
---

# Umbenennung und Umzug bestehender Installationen

Bis 0.6 hieß das Projekt anders. Vorgabe des Nutzers: der frühere Name kommt nirgends mehr vor, auch nicht in Doku, Wissen oder Commit-Texten. Wer ihn im Code braucht, nimmt `OLD_NAME` aus `bin/legacy-name.mjs`. Ablauf, Reihenfolge und die erlaubten Stellen stehen in `docs/betrieb.md`, „Installationen von vor der Umbenennung". Hier, was beim Umbau danebenging oder fast danebenging.

## Stolperfallen

- **Schlüssel-Ableitungen mit dem Namen darin brechen still.** Suchen und Ersetzen ändert auch das Salz, kein Test und kein Typecheck merkt es: der Fingerabdruck des Schlüssels in der Sicherung (`keyFingerprint`, die Rückspielung lehnt ab), Wiederherstellungscodes (`digest` in `lib/recovery-codes.ts`, Codes auf Papier gelten nicht mehr), der Abgleich (`deriveKeys` und Kopfzeile in `lib/sync/envelope.ts`). Bei den ersten beiden prüft Tyto beide Namen. Beim Abgleich brauchen beide Knoten dieselbe Fassung. Vor jeder Umbenennung nach `createHmac`, `createHash`, `hkdfSync` und `setAAD` suchen.
- **Der Updater der alten Fassung ruft im neuen Abbild den alten Skriptnamen auf.** Der Code, der das Update ausführt, ist der alte. Ohne die Verweise im `Dockerfile` scheitert jedes Update von dort, und acme.sh lüde erneuerte Zertifikate nicht neu: es hat sich das Kommando je Zertifikat gemerkt.
- **Wer nur das Abbild tauscht, behält Compose-Datei, Variablen, Container und Datenbank.** Daran darf der Start nichts umbenennen: scheitert das Update, muss das alte Abbild wieder hochkommen.
- **Feldname in den Sperrseiten und in haproxy.cfg wechseln zusammen.** Das Formular schickt das Passwort unter einem Namen, den auch die Konfiguration nennt. Nur eines umgestellt heißt: niemand kommt mehr durch die Abfrage, und `haproxy -c` sieht daran nichts Falsches.
- **Eine alte Kopie von install.sh holt die neue docker-compose.yml.** Mit der alten `.env` startete sie zweite Container auf denselben Daten. Deshalb bricht die Compose-Datei selbst ab (`x-umzug`).
- **Postgres liest `POSTGRES_DB` nur beim ersten Start,** und ein Benutzer kann sich nicht selbst umbenennen (`lib/db/legacy.ts`).
- **Der zweite Name des Abbilds in der CI** muss bleiben, solange alte Installationen darunter nach Updates suchen.

## So prüft man es

Gegen einen echten alten Stand, nicht gegen nachgebaute Dateien. Docker-in-Docker spielt den Server, der eigene Rechner bleibt sauber:

1. `docker run -d --privileged --name umzug docker:dind`, das Repository und das neue Abbild (`docker save`) mit `docker cp` hinein, dort `docker load`.
2. Darin die alte Fassung aus GHCR mit dem install.sh von `main` aufsetzen. Ist die Umbenennung dort schon angekommen: Skript und Compose-Datei aus dem Tag `v0.6.1` nehmen. Konto, ein Ziel und eine Passwortsperre anlegen, damit es etwas umzustellen gibt.
3. Zwei Wege, je auf einem frischen Stand:
   - **(a) Update wie in der Oberfläche:** ein Helfer aus dem neuen Abbild führt `replace` aus, mit dem alten Skriptnamen, so wie der alte Updater es tut.
   - **(b) Umzug:** das neue install.sh mit `TYTO_SOURCE=file:///<repo im Container>`.
4. Danach prüfen: Anmeldung, Ziel erreichbar, Passwortsperre lässt durch, `haproxy.cfg` und Ordner tragen den neuen Namen (die Umstellung läuft erst 20 Sekunden nach dem Start), ein zweiter Lauf ändert nichts mehr.

Git Bash: `MSYS_NO_PATHCONV=1` für `docker exec`, aber nicht für `docker cp`, dort muss der Windows-Pfad umgeschrieben werden.
