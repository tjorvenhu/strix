---
title: "Updates: nur Strix folgt einer Registry, HAProxy als mitgelieferte Fassung (bundle.json, pnpm bundle), Versionsnummern"
summary: "Warum HAProxy nicht seiner Registry folgt, wie eine neue Fassung vor dem Ausliefern geprüft wird (auch auf offene Fehlerberichte), was 3.4.10 geändert hat, wie die Nummer von Strix entsteht und Prüfen unter macOS."
tags: ["updates","entscheidung","docker","haproxy","stolperfalle"]
updated: "2026-12-31T09:56:54.634Z"
---

# Updates: mitgelieferte Fassungen

Ablauf, Angleichen und die Zustände von `bundleRelation` stehen in `docs/betrieb.md`, „Updates".

## Entscheidung (Dezember 2026, Wunsch des Nutzers)
Selbsttätige Updates je Bestandteil haben zweimal Installationen still kaputt gemacht: acme.sh 3.1.8 lehnte ec-256 ab, und eine neue Fassung eines inzwischen entfernten Bestandteils wies jede Anfrage über HTTP/2 und 3 ab. Seitdem aktualisiert sich nur Strix selbst, HAProxy kommt in geprüfter Fassung mit. acme.sh gibt es seit 0.9 nicht mehr, Strix stellt Zertifikate selbst aus (`lib/acme/`).

**Lehre daraus, für jede fremde Fassung:** vor dem Ausliefern gegen echte Container prüfen, auch bei einer Korrekturfassung. Und zwar über alle Wege, die Benutzer nehmen (HTTP/1.1, 2 und 3), mit einer Gegenprobe, die rot werden muss. Tags, nie `latest` oder `lts`. HAProxy bleibt auf der Linie mit Langzeitpflege (gerade Nummer).

## Neue Fassung mitliefern
1. Offene Fehlerberichte zur neuen Fassung lesen (github.com/haproxy/haproxy/issues), dazu `www.haproxy.org/bugs/bugs-<fassung>.html`.
2. `pnpm bundle` zeigt mitgeliefert gegen neueste, `pnpm bundle set haproxy <fassung>` trägt sie in `bundle.json` und die Compose-Dateien ein. `.env.example`, `docs/betrieb.md` und `docs/installation*.md` nennen sie auch und kommen von Hand mit.
3. `pnpm haproxy:verify-pages`, `-tls`, `-shield`, `-access`, `-config` und `pnpm acme:verify`. Die CI lässt dieselben laufen, ohne Erfolg kein Abbild. Nicht in der CI: `pnpm sync:verify` und `pnpm dns:verify`, vor einem Release von Hand.

**Seit 3.4.10 lehnt HAProxy Antworten mit fehlerhafter Chunk-Erweiterung ab** (`20000;    ` mit Leerzeichen, sehr alte Server): 502, bei großen Antworten ein Abbruch mit `PD--`. Kein Fehler, sondern gewollt (Bericht 3670). Meldet jemand 502 bei nur einem Ziel nach dem Update, hier zuerst schauen. Vereinzelt hängende Anfragen über HTTP/3 (Bericht 3640, etwa 1 von 2000 unter Last) gab es in 3.4.9 genauso, `tune.quic.fe.tx.pacing off` half in der Messung nicht.

## Versionsnummern
Das Label `org.opencontainers.image.version` überschrieb die CI bis 0.13 mit dem Namen des Branches, „Updates" zeigte deshalb „main". Jetzt zählt jeder Stand auf `main` die letzte Stelle von `package.json` um die Commits seitdem hoch. Die Nummer in `package.json` deshalb erst im letzten Commit vor dem Push heben, sonst beginnt sie nicht bei 0.

## Prüfen unter macOS (Colima)
- `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock` für die Docker-CLI, `DOCKER_SOCKET=…` für den Code von Strix.
- **`TMPDIR=$HOME/<ordner>` setzen:** Colima bindet nur das Home ein. Mit dem Vorgabe-`TMPDIR` sehen die Container leere Ordner, `haproxy -c` druckt nur die Hilfe, alle Prüfungen scheitern.
- Das Angleichen ohne Abbild durchspielen: ein tsx-Skript außerhalb des Repos importiert `lib/updates/check.ts` und `align.ts`, dazu `DOCKER_SOCKET`, `STRIX_HAPROXY_CONTAINER=<testcontainer>` und `DATABASE_URL` der FORGE-Testdatenbank.

## Zu bedenken
`latest` folgt `main`: mit dem Schalter an spielt jede Installation nachts ein, was dort liegt. Wenn das nicht gewollt ist: `latest` nur bei Tags.
