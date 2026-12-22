---
title: "Updates: nur Strix folgt einer Registry, HAProxy als mitgelieferte Fassung (bundle.json, pnpm bundle)"
summary: "Warum HAProxy nicht seiner Registry folgt, warum jede fremde Fassung vor dem Ausliefern gegen echte Container geprüft wird und wie man das unter macOS mit Colima tut."
tags: ["updates","entscheidung","docker","acme","stolperfalle"]
updated: "2026-12-22T18:15:19.518Z"
---

# Updates: mitgelieferte Fassungen

Ablauf, Angleichen und die Zustände von `bundleRelation` stehen in `docs/betrieb.md`, „Updates".

## Entscheidung (Dezember 2026, Wunsch des Nutzers)
Selbsttätige Updates je Bestandteil haben zweimal Installationen still kaputt gemacht: acme.sh 3.1.8 lehnte ec-256 ab, und eine neue Fassung eines inzwischen entfernten Bestandteils wies jede Anfrage über HTTP/2 und 3 ab. Seitdem aktualisiert sich nur Strix selbst, HAProxy kommt in geprüfter Fassung mit. acme.sh gibt es seit 0.9 nicht mehr, Strix stellt Zertifikate selbst aus (`lib/acme/`).

**Lehre daraus, für jede fremde Fassung:** vor dem Ausliefern gegen echte Container prüfen, auch bei einer Korrekturfassung. Und zwar über alle Wege, die Benutzer nehmen (HTTP/1.1, 2 und 3), mit einer Gegenprobe, die rot werden muss. Tags, nie `latest` oder `lts`.

## Neue Fassung mitliefern
`pnpm bundle` zeigt mitgeliefert gegen neueste, `pnpm bundle set haproxy <fassung>` trägt sie in `bundle.json` und die Compose-Dateien ein. Dann `pnpm haproxy:verify-pages`, `-tls`, `-shield`, `-access`, `-config` und `pnpm acme:verify`. Die CI lässt dieselben laufen, ohne Erfolg kein Abbild. Nicht in der CI: `pnpm sync:verify` und `pnpm dns:verify`, vor einem Release von Hand.

## Prüfen unter macOS (Colima)
- `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock` für die Docker-CLI, `DOCKER_SOCKET=…` für den Code von Strix.
- **`TMPDIR=$HOME/<ordner>` setzen:** Colima bindet nur das Home ein. Mit dem Vorgabe-`TMPDIR` sehen die Container leere Ordner, `haproxy -c` druckt nur die Hilfe, alle Prüfungen scheitern.
- Das Angleichen ohne Abbild durchspielen: ein tsx-Skript außerhalb des Repos importiert `lib/updates/check.ts` und `align.ts`, dazu `DOCKER_SOCKET`, `STRIX_HAPROXY_CONTAINER=<testcontainer>` und `DATABASE_URL` der FORGE-Testdatenbank.

## Zu bedenken
`latest` folgt `main`: mit dem Schalter an spielt jede Installation nachts ein, was dort liegt. Wenn das nicht gewollt ist: `latest` nur bei Tags.
