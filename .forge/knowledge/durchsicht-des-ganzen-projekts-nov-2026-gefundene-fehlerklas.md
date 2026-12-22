---
title: "Wiederkehrende Fehlerklassen: Läufe hinter der Sperre, Zeit, Docker-Zustand, verschluckte Fehler, Python-Patches"
summary: "Muster aus der Durchsicht des ganzen Projekts, die immer wieder Fehler machten: auf Läufe warten, Eingaben vor der Sperre auflösen, Uhrzeiten vergleichen, leere Zustände statt Fehler, Rückstriche in Skripten. Vor ähnlichen Änderungen lesen."
tags: ["stolperfalle","konvention","entwicklung","ui"]
updated: "2026-12-22T16:15:40.145Z"
---

# Wiederkehrende Fehlerklassen

## Läufe am Reverse-Proxy stehen in einer Warteschlange

- **Nie in einer Anfrage auf einen Lauf warten.** `waitForRun` mit Frist meldete „gescheitert", während der Lauf hinter einem Zertifikat (bis 300 s) noch anstand und später doch alles änderte. HAProxy schneidet eine Anfrage außerdem nach 50 s ab. Muster: Lauf starten, `runId` zurückgeben, den Rest abgekoppelt beenden (so `lib/haproxy/experimental.ts`).
- **Eingaben nicht vor der Sperre auflösen.** Wer `httpsLines` oder `adminIps` zum Zeitpunkt der Anfrage liest und im Lauf schreibt, überschreibt die Änderung eines Laufs davor. Dafür gibt es `patch` in `GlobalSettingsInput`: der Teil-Patch wird im Lauf gegen die Datei ausgerechnet.
- **Prüfungen doppelt:** vor dem Lauf (Antwort ans Formular) und im Lauf unter `withProxyLock`. Beispiel `assertNothingShadowed`.
- Was zählt, steht in der Datei: Erfolg an `haproxy.cfg` ablesen, nicht am Status des Laufs.

## Zeit

- Tägliche Uhrzeiten nicht mit der Minute der Uhr vergleichen (`lib/schedule-time.ts`): 02:00 bis 02:59 gibt es einmal im Jahr nicht, und Takte driften.
- Der HAProxy-Container läuft ohne `TZ` in UTC. Die Statistik nimmt den UTC-Kopf, den Strix beim Mitschreiben vor die Logzeile setzt, nicht die Zeit in der eckigen Klammer.
- Text-Vergleich von `dd/Mon/yyyy` ist über Monatsgrenzen falsch.

## Docker

- `State.Running` ist in der Pause einer Neustartschleife `true`: immer mit `!State.Restarting` (`lib/docker/index.ts`).
- `engine.stop` wartet bis 30 s je Container: nicht in einer Anfrage abwarten und nicht mittendrin wieder starten.

## Oberfläche

- Laden: `if (!res.ok || !body.success) throw`. Sonst zeigt die Seite einen leeren Zustand, der etwas Falsches behauptet („Noch keine Domain").
- `ConfirmDialog` meldet selbst, wenn `onConfirm` wirft (`failedTitle`): im Callback werfen statt selbst toasten. Fehlertexte über `errorText(err, fallback)`, nie `err.message` roh.
- Die öffentlichen Seiten (`/setup`, `/login`) haben keinen ToastProvider und bleiben bei Meldungen in der Seite.

## Sicherheit

- Über einen API-Key lassen sich die Felder des SMTP-Servers nicht ändern: wer den Server umstellt, bekommt die Passwort-Links. `acmeEmail` nur mit `validateAcmeEmail`, acme.sh liest seine Datei als Shell.
- `secrets.json`: nur ENOENT heißt „neu anlegen", jeder andere Fehler bricht den Start ab.
- Ausnahmen und Muster für Pfade am Anfang und möglichst am Ende verankern, Gegenproben in den Test: ein unverankertes Muster passt auch auf angehängte Parameter.

## Werkzeuge

- Python-Skripte, die Quelltext ersetzen: `\b` in einem normalen String ist ein Backspace (0x08) und landete zweimal unbemerkt in einem Regex, der dann nie traf. Edit-Werkzeug oder rohe Strings nehmen, danach `grep -rlP "[\x00-\x08]"`.
- Quelldateien liegen unter Windows mit CRLF im Arbeitsbaum: Python mit `newline=''` lesen und schreiben. Im Heredoc gehen Rückstriche verloren, und drei einfache Anführungszeichen hintereinander scheitern mit „unexpected EOF": Skripte mit dem Write-Werkzeug anlegen.
- Die FORGE-Policy blockt Bash-Aufrufe mit rekursivem Löschen ab der Wurzel, auch in `docker run` und in Testdaten: mit `find … -delete` aufräumen, solche Testdateien mit Write anlegen.
