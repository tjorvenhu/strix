---
title: "README-Aufnahmen: Videos (animiertes WebP) und Bilder vom Dev-Stack mit Beispieldaten, alle dunkel"
summary: "Wie die Videos und Bilder in docs/images/de und /en entstehen (alle im dunklen Design) und was dabei schiefging. Vor dem Erneuern der Aufnahmen lesen."
tags: ["ablauf","veröffentlichung","vorschau","stolperfalle"]
updated: "2026-12-31T16:17:31.959Z"
---

# Aufnahmen für die README

`docs/images/de` und `docs/images/en`, je drei Videos (`ziel`, `sperren`, `statistik`) und zwölf Bilder (`uebersicht`, `ziele`, `fehlerseiten`, `abgewiesen`, `sicherung`, `schutzregeln`, `oidc`, `rollen`, `dns`, `erweitert`, `portal`, `cname`). `cname` steht in `docs/installation*.md`, alle anderen in der README. Beide Sprachen gemeinsam erneuern. **Alle im dunklen Design** (Wunsch des Nutzers, Dezember 2026): keine helle Fassung, kein `<picture>` in der README.

## Ablauf
1. Dev-Stack (`docker-compose.dev.yml`), Ziele unter `*.example.org`. Dahinter EIN Node-Container im Netz `strix-dev_default` mit `--network-alias` je Ziel (nextcloud, immich, …), der je nach Host 4 bis 40 ms wartet, sonst steht überall „1 ms“.
2. Zertifikat echt ausstellen: Pebble (`scripts/verify/pebble.json`, Alias `pebble`, `PEBBLE_VA_NOSLEEP=1`, `-dnsserver <challtestsrv>:8053`) und `pebble-challtestsrv -defaultIPv4 <IP von strix-dev>`. Die Einstellungen des Dev-Stacks zeigen schon dorthin.
3. `haproxy_metrics` direkt vor jeder Aufnahme leeren und per `generate_series` mit 26 Stunden füllen (alle Zeilen einer Runde mit demselben `collectedAt`, Tageskurve nach Uhrzeit). Jeder Reload in den Videos hinterlässt sonst Zacken. Im Log jede Zeile auf ihre Uhrzeit innerhalb der letzten 24 Stunden setzen, ISO-Zeit und Zeit in eckigen Klammern.
4. Während der Aufnahme echten Verkehr schicken: Adressen aus dem Log per `ip addr add … dev lo` (Container mit `--network container:strix-dev --cap-add NET_ADMIN`) und `localAddress` in Node, sonst steht das Docker-Netz ganz oben in der Statistik. Adressen auf einer Sperrliste weglassen. Übersicht rund 45 s stehen lassen.
5. Chrome headless über CDP, `prefers-color-scheme: dark` und Cookie `strix-theme=dark`. Bilder: Fenster 1440 x 900 mit Faktor 1,111 ergibt 1600 x 1000, `captureScreenshot` als WebP, Qualität 88. Videos: Fenster 1280 x 800, `Page.startScreencast`, der gezeichnete Mauszeiger steht in einem `popover`, sonst liegt er unter den Menüs. Umwandeln mit `linuxserver/ffmpeg` (`libwebp_anim`, 1120 px): 0,9 bis 2,1 MB je Video. GitHub spielt animiertes WebP in `<img>` ab, ein `<video>` auf eine Datei im Repo nicht.
6. Englisch: die gespeicherte Sprache am Konto (`user_state`, Feld `locale`) gewinnt vor dem Cookie `strix-lang`. Auf der Anmeldeseite vor Websites auf „English“ klicken, unter Fehlerseiten die Sprache der Vorgabetexte auf English stellen (nicht speichern). Den Anbieter für `oidc` umbenennen („Company“), sonst steht dort „Sign in with Firma“.
7. Vor der Aufnahme die Version in `package.json` anheben und bauen: sie steht unten in der Seitenleiste. Ein Push, der nur `docs/**` und `*.md` ändert, baut kein Abbild.

## Stolperfallen
- **Qualität der Videos mindestens 92.** Darunter bleiben im Dunkeln Reste des vorigen Bildes als Rechtecke stehen, auf hellem Grund fiel das nicht auf. Lange Scrollwege kosten am meisten Platz.
- **Echte Adressen:** im Log stehen auch fremde IPs. Vor dem Bild jede durch Dokumentations-IPs (203.0.113.x, 198.51.100.x, 192.0.2.x) ersetzen, per `MutationObserver`, weil die Seiten sich selbst aktualisieren. Die Container-Kennung in der Übersicht ebenso.
- **Namen von diesem Rechner:** Beim Eintippen eines Ziels schlägt Strix die laufenden Container vor. Für das Video `ziel` die Vorschläge leeren.
- **Neues Ziel im Video:** ein Name, der alphabetisch vorn steht (`chat.example.org`), und die Liste auf „Nicht getrennt“, sonst erscheint es unterhalb des Ausschnitts.
- **Doppelte Auflösung:** Chrome zusätzlich mit `--force-device-scale-factor` starten, sonst ist die Vorschau der Fehlerseiten (iframe) verkleinert.
- Anmeldebremse: eine Sitzung wiederverwenden. `hashPassword` aus `bin/admin-password.mjs` ist asynchron. Passwörter der Testkonten vorher sichern und danach zurücksetzen.
- Zum Durchsehen eines animierten WebP: `ImageDecoder` im Browser, ffmpeg liest das Format nicht.
