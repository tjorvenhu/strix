---
title: "Echten Stack lokal ansehen (docker-compose.dev.yml) und Design prüfen: Testkonto, Ziele, light-dark, Stolperfallen"
summary: "Wie man Tyto mit echtem HAProxy unter Docker Desktop mit Zielen und Testdaten ansieht, und was beim Design in hell und dunkel und bei den Schutzregeln auffiel."
tags: ["dev-umgebung","vorschau","ui","stolperfalle","docker"]
updated: "2026-12-22T11:34:51.517Z"
---

# Echten Stack lokal ansehen

Besser als der Dev-Server mit gemocktem fetch, sobald Ziele, Zertifikate oder Läufe zu sehen sein sollen.

1. `docker compose -f docker-compose.dev.yml up -d --build hapm`, danach IMMER `… up -d --force-recreate haproxy`: HAProxy teilt sich das Netz des neu angelegten Containers und hängt sonst am alten.
2. Ziele: kleines Skript mit `renderBaseConfig`, `addScope`, `addService` unter `scripts/` (nicht committen), mit `pnpm exec tsx` laufen lassen, die Datei per `docker cp` nach `/etc/haproxy/haproxy.cfg`, ein selbst signiertes `*.example.test` nach `/etc/haproxy/certs/`, dann `hapm-reload` im Container. Aufruf mit `curl -sk --resolve shop.example.test:8443:127.0.0.1`.
3. Konto: Zeilen in `auth_users` und `auth_accounts` per `docker exec hapm-dev-postgres psql -U hapm -d hapm`, Hash aus `hashPassword` in `bin/admin-password.mjs`.
4. In Git Bash `MSYS_NO_PATHCONV=1` setzen, dann aber kein `-o /dev/null` bei curl. Das Abbild `haproxy` liest ohne `-f` unter `/usr/local/etc/haproxy`.
5. Tests mit tar, gpg oder Bash laufen neben einem Docker-Build in die 5-Sekunden-Frist: nacheinander.

# Design

- Farben stehen als `light-dark(hell, dunkel)` in `ui/css/08-shell-tokens.css`. `color-mix` in `srgb`, nicht `oklch`: fast graue Töne bekommen dort im Dunkeln einen roten Stich.
- `var(--accent)` in einer Variablen an `:root` ist dort schon ausgerechnet. Wer in einem Teilbaum `--accent` ändert, muss `--primary` neu setzen.
- Die Vorschau teilt Cookies zwischen `localhost:3000` und `localhost:7080` (auch `hapm-theme`).

# Schutzregeln

Doku in `docs/schutzregeln.md`. Wer `shieldLines` ändert, macht den Block jeder bestehenden Installation „von Hand geändert", solange `parseShield` die alte Fassung nicht mehr erkennt. Prüfen mit `pnpm haproxy:verify-shield`.
