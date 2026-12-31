---
title: "Seite „Ziele“ und offene Verbindungen: Gruppen als Filter, Verkehr je Ziel, show sess und ss"
summary: "Warum Gruppen keine Seite mehr haben, welche Ansicht Vorgabe ist, wie Links auf ein Ziel aussehen, woher offene Verbindungen kommen und wie man beides im Dev-Stack prüft. Vor Änderungen an TargetTable, targetList, connections.ts oder LiveTraffic lesen."
tags: ["ui","haproxy","entscheidung","stolperfalle","vorschau"]
updated: "2026-12-31T00:36:11.626Z"
---

# Seite „Ziele“ und offene Verbindungen

## Entscheidungen (mit dem Nutzer, Dezember 2026)

- Eine Gruppe ist ein Filter (`?gruppe=<slug>`), keine Seite. Auswahl erst ab zwei Gruppen. `[scope]/page.tsx` leitet alte Adressen um, nicht `next.config.ts`: Umleitungen gelten dort vor den festen Seiten.
- Links auf ein Ziel nur über `targetHref` (`lib/haproxy/target-links.ts`).
- Vorgabe sind Karten und „Gesperrte getrennt“ (Wunsch des Nutzers, 2026-12-31, davor war es die Liste). Die Wahl merkt sich nur der Browser, nicht der Server: eine neue Vorgabe gilt deshalb auch auf bestehenden Installationen für jeden, der noch nie umgeschaltet hat.
- Die vier Kennzahlen sind Filter. Gestörtes steht immer oben, Grün ist nur ein Punkt.
- Eine Kachel führt zu ihrem Wert (`?wert=`), nicht nur auf die Seite, auf der er irgendwo steht.

## Offene Verbindungen

- `show sess` listet nur Verbindungen mit laufender Anfrage, dazu den eigenen Aufruf (`fe=GLOBAL`, `src=unix:…`). Wartende stehen nur in `ss -Htn state established`, HTTP/3 nur in `show sess`. Erst beides zusammen ergibt `scur` der Frontends, die Zahl der Kachel.
- Mit Filter auf den Zustand lässt `ss` die Spalte für den Zustand weg: die Adressen stehen dann in Spalte 3 und 4.

## Im Dev-Stack prüfen

- Ziele antworten lassen: einen Container im Netz `strix-dev_default` starten, mit `--network-alias` je Zielname (`wordpress`, `gitea`, …) und einem kleinen Node-Server. Fehlende Namen machen Start und jeden Lauf von HAProxy um 20 bis 40 s langsamer, bis dahin zeigt die Seite „Nicht geprüft“.
- Besucher mit eigener Adresse: je Besucher ein Container im selben Netz, der per `tls.connect` und `http2.connect` auf `strix-dev:443` geht. Vergleichen mit `show stat` (`scur` der FRONTEND-Zeilen).
- Die Messwerte der Beispieldaten altern: `collectedAt` in `haproxy_metrics` um den Abstand zu jetzt verschieben.
- Die alten Container-IDs überleben das Neuanlegen von `strix` nicht: danach immer `haproxy` mit `--force-recreate`.
