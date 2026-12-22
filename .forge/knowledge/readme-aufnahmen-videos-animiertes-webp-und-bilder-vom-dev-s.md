---
title: "README-Aufnahmen: Videos (animiertes WebP) und Bilder vom Dev-Stack mit Beispieldaten"
summary: "Wie die Videos und Bilder in docs/images/de und /en entstehen und was dabei schiefging. Vor dem Erneuern der Aufnahmen lesen."
tags: ["ablauf","veröffentlichung","vorschau","stolperfalle"]
updated: "2026-12-22T18:15:41.949Z"
---

# Aufnahmen für die README

`docs/images/de` und `docs/images/en`, je drei Videos (`ziel`, `sperren`, `statistik`) und sieben Bilder. Beide Sprachen gemeinsam erneuern.

## Ablauf
1. Dev-Stack (`docker-compose.dev.yml`), Ziele unter `*.example.org`, dahinter ein nginx mit mehreren `--network-alias` (nextcloud, immich, …), Pebble plus `pebble-challtestsrv` als ACME-Server, damit das Zertifikat echt ausgestellt wird.
2. `haproxy_metrics` mit 26 Stunden Minutenwerten füllen (alle Zeilen einer Runde mit demselben `collectedAt`) und während der Aufnahme echten Verkehr schicken, sonst haben die kleinen Kurven Lücken. Nach einem Neustart rund 45 s auf der Seite warten.
3. Chrome headless über CDP: `Page.startScreencast` liefert Einzelbilder mit Zeitstempel, ein gezeichneter Mauszeiger folgt den Klicks. Umwandeln mit dem Abbild `linuxserver/ffmpeg` (`libwebp_anim`, 20 Bilder/s, 1120 px, Qualität 72): 450 bis 750 KB je Video. GitHub spielt animiertes WebP in `<img>` ab, ein `<video>` auf eine Datei im Repo nicht.
4. Englisch: Cookie `strix-lang=en`. Die Anmeldeseite vor Websites ist eine feste Datei und beginnt in der eingestellten Sprache, dort auf „English" klicken.

## Stolperfallen
- **Echte Adressen:** im Log stehen auch fremde IPs. Vor dem Bild jede durch Dokumentations-IPs (203.0.113.x, 198.51.100.x, 192.0.2.x) ersetzen, per `MutationObserver`, weil die Seiten sich selbst aktualisieren. Die Container-Kennung in der Übersicht ebenso.
- **Doppelte Auflösung:** mit `deviceScaleFactor` nur über CDP erscheint die Vorschau der Fehlerseiten (iframe) verkleinert. Chrome zusätzlich mit `--force-device-scale-factor` starten. Das ist kein Fehler der Seite.
- Anmeldebremse: eine Sitzung wiederverwenden.
