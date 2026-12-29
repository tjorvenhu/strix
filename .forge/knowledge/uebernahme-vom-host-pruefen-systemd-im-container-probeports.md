---
title: "Übernahme eines HAProxy vom Host durchspielen: systemd im Container, Probeports, Übergabe unter Last messen"
summary: "Wie man einen alten Server mit HAProxy unter systemd in einem Container nachstellt, Strix im selben Netz daneben startet und die Übergabe von 80/443 unter Last misst, und welche Fallen dabei Zeit gekostet haben (SO_REUSEPORT, Port im Host-Header, EC-Schlüssel von LibreSSL)."
tags: ["haproxy","tests","docker","stolperfalle","ablauf"]
updated: "2026-12-29T14:00:00.000Z"
---

# Übernahme vom Host durchspielen

## Aufbau
1. „Alter Server“: Abbild `debian:trixie` mit `systemd systemd-sysv haproxy curl iproute2`, gestartet mit `--privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock` und `/sbin/init`. Ports hier veröffentlichen, die anderen Container teilen sich sein Netz (`--network container:<name>`): das ist dasselbe Bild wie das Netz des Hosts.
2. Konfiguration aus `tests/takeover/fixture.ts` (`HOST_CONFIG`), Ziele auf ein zweites HAProxy an 127.0.0.1.
3. Strix, Postgres und HAProxy per `docker run` daneben, Volumes und Variablen wie in `docker-compose.dev.yml`. HAProxy beginnt von selbst auf 8080 und 8443, weil 80 und 443 belegt sind.
4. Last: Node-Skript mit neuen und stehenden Verbindungen über HTTP und HTTPS, das je Fehlercode zählt.

## Fallen
- **Zwei HAProxy als root auf demselben Port starten beide.** Der Kernel verteilt die Verbindungen (SO_REUSEPORT). Ein frisches neben einem laufenden nimmt sofort die Hälfte weg.
- **`systemctl stop haproxy` beendet hart** (SIGTERM), und `SIGUSR1` von Hand startet die Unit neu (`Restart=always`). Weich geht es mit einem Drop-in `KillSignal=SIGUSR1`.
- **Mit einem Port in der Adresse trifft keine Host-ACL**: `curl --resolve name:8443` schickt `Host: name:8443` und bekommt 404. Zum Prüfen `curl --connect-to ::127.0.0.1:8443 https://name/`.
- **Testzertifikate mit EC-Schlüssel nicht mit dem openssl von macOS erzeugen**: LibreSSL schreibt die Kurvenparameter aus, und Browser brechen mit „decode error“ ab. openssl im Container nehmen.
- `/tmp` ist unter systemd ein tmpfs: `docker cp` sieht Dateien darin nicht, `docker exec … cat` schon.
