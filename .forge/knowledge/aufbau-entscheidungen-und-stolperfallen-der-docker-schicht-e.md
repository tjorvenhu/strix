---
title: "Aufbau: Entscheidungen und Stolperfallen der Docker-Schicht (Engine, Netz, acme.sh, Postgres)"
summary: "Warum der Stack so geschnitten ist und welche Fehler erst gegen echtes Docker, HAProxy und acme.sh auffielen. Vor Änderungen an lib/docker, lib/acme.ts, lib/bootstrap.ts oder dem Update-Ablauf lesen."
tags: ["architektur","docker","stolperfalle","updates","acme"]
updated: "2026-12-22T16:15:28.323Z"
---

# Aufbau und Docker-Schicht

Einzelheiten in `CLAUDE.md` und `docs/betrieb.md`. Hier, was man nicht aus dem Code liest.

## Entscheidungen
- Ein Knoten, kein SSH, keine Serverliste. Postgres für alles: ein früher Stand mit SQLite wurde verworfen, weil die Anmeldung Postgres braucht und es eine Datenbank für alles geben soll. Kleine Werte in der Compose-Datei, leer etwa 25 MiB.
- Daten in Ordnern unter `STRIX_STORAGE` statt in Volumes: man soll angeben können, wo alles liegt, und alles restlos entfernen können. `docker-compose.dev.yml` und `scripts/verify/compose.yml` bleiben bei Volumes, unter Docker Desktop trägt ein eingebundener Ordner keinen Unix-Socket.

## Docker
- **Nach `docker pull` unter demselben Tag kann das alte Abbild sofort weg sein** (containerd-Image-Store). `recreateBody` braucht es, um Einstellungen des Containers von Vorgaben des Abbilds zu trennen: es wird VOR dem Holen gelesen und dem Helfer über `STRIX_OLD_IMAGE` mitgegeben.
- **`network_mode: service:x` wird zu `container:<kennung>`.** Wird x ersetzt, hängt der andere Container an einem toten Netz. `reattachDependents` legt ihn neu an (nur im Dev-Stack).
- **Im Netz des Hosts ist der Hostname des Containers der des Hosts.** Die eigene Kennung kommt aus `/proc/self/mountinfo`.
- **`docker image rm name` löst nur den Namen, wenn das Abbild einen zweiten trägt,** auch wenn ein fremder Container darunter läuft. Vorher `docker ps -aq --filter ancestor=<abbild>` fragen.

## acme.sh
- `--list --listraw` hat eine Spalte `Profile` bekommen: `parseAcmeList` findet die Spalten über die Kopfzeile, nie über die Position.
- Ein gescheiterter Antrag bleibt in der Liste (`Created` leer). `findCertificateFor` nimmt nur Einträge mit `createdAt`.
- `ensureAcme` darf die Zertifizierungsstelle nur bei der Installation setzen. Die Adresse des Kontos steht in `ca/<server>/ca.conf` (`CA_EMAIL`).
- Let's Encrypt lehnt Adressen unter `example.org` ab und verschickt seit Juni 2025 keine Ablaufwarnungen mehr.

## HAProxy
- Der Master-Socket beantwortet `reload` mit `Success=1` oder `Success=0` samt Ausgabe des Starts.
- Mit `strict-sni` kommt für einen unbekannten Namen keine TLS-Verbindung zustande, die 404-Seite sieht man dort nur über HTTP.
- Ohne eine einzige Gruppe fehlt der Anhalt, wohin die Marker gehören: `firstScopeAnchor` nimmt das Frontend mit `# Globale HTTPS-Settings`.

## Adresse des Aufrufers
Kommt aus `bin/remote-addr.mjs` (Vorlader, `x-strix-remote-addr`). `X-Forwarded-For` gilt nur, wenn die Anfrage von 127.0.0.1 kommt.

## Sicherung von Hand auspacken
Die Namen im Archiv sind uneinheitlich (`./database.sql` und `./data/…` mit `./`, `haproxy/…` und `.acme.sh/…` ohne), `tar … ./haproxy` findet nichts: das ganze Archiv auspacken und von dort kopieren. Auf dem Server heißen die Ordner anders (`strix/` statt `data/`, `acme/` statt `.acme.sh/`).

## Prüfen
`scripts/verify/README.md`: Stack unter Docker Desktop, Pebble als Test-CA, lokale Registry für das Update von Strix.
