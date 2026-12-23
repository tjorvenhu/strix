---
title: "Antwort geht beim Neuladen von HAProxy verloren: Browser wiederholt POST von selbst (409 trotz Erfolg)"
summary: "Warum eine Handlung, die HAProxy in der Anfrage neu lädt, „fehlgeschlagen“ melden kann, obwohl sie durch ist, welche Routen das betrifft und wie man es mit einem kleinen Proxy nachstellt. Vor neuen synchronen Schreibwegen an haproxy.cfg lesen."
tags: ["haproxy","stolperfalle","ui","tests"]
updated: "2026-12-23T09:12:53.289Z"
---

# Antwort geht beim Neuladen von HAProxy verloren

Die Oberfläche steht hinter dem HAProxy, den eine Handlung neu lädt. Reißt die Verbindung dabei ab (gesehen bei HTTP/3 im Browser, im Log `CD--` mit 400), ist die Änderung trotzdem geschrieben. Chrome schickt die Anfrage danach **von selbst** noch einmal, auch ein POST. Die Wiederholung bekommt 409, weil nichts mehr zu tun ist, und der Nutzer liest „fehlgeschlagen“, obwohl er einmal geklickt hat.

- Deshalb nach einem Fehlschlag den Stand neu lesen und danach urteilen, nicht nur bei `TypeError` (`answerLost`), sondern auch bei einer Absage. Vorbild: `settled` in `BaseConfigPanel.tsx`.
- Läufe mit `runId` trifft es kaum, sie antworten vor dem Neuladen. Synchron laden neu: Grundkonfiguration, Fehlerseiten, eigene Zertifizierungsstellen, hochgeladene Zertifikate. Nur die Grundkonfiguration ist bisher abgesichert.
- Widerlegt: Es liegt nicht allgemein an HTTP/3. curl (`debian:trixie-slim`, `--http3-only`) übersteht das Neuladen mitten in einer Anfrage und mitten im Senden, mit und ohne `setcap cap_net_bind_service`.

## Nachstellen

Ein Node-Proxy auf `localhost:7081` vor dem Dev-Stack auf 7080: leitet alles weiter, setzt `Host` und `Origin` auf 7080 und zerstört bei der ersten schreibenden Anfrage den Socket, sobald die Antwort von Strix da ist. Cookies gelten für alle Ports von `localhost`, die Sitzung der Vorschau bleibt also.
