---
title: "Antwort geht beim Neuladen von HAProxy verloren: Browser wiederholt POST von selbst, onlyOnce und fetchOnce"
summary: "Warum eine Handlung, die HAProxy in der Anfrage neu lädt, „fehlgeschlagen“ meldete, obwohl sie durch war, wie onlyOnce (lib/answers.ts) das verhindert, und wie man einen Abriss nachstellt. Vor neuen schreibenden Routen unter /api/haproxy lesen."
tags: ["haproxy","stolperfalle","ui","tests","konvention"]
updated: "2026-12-23T09:22:02.680Z"
---

# Antwort geht beim Neuladen von HAProxy verloren

Die Oberfläche steht hinter dem HAProxy, den eine Handlung neu lädt. Reißt die Verbindung dabei ab (gesehen bei HTTP/3 im Browser, im Log `CD--`), ist die Änderung trotzdem geschrieben. Chrome schickt die Anfrage danach **von selbst** bis zu sechsmal noch einmal, auch ein POST, mit denselben Kopfzeilen. Die Wiederholung bekam 409, und der Nutzer las „fehlgeschlagen“, obwohl er einmal geklickt hatte.

- Lösung: `onlyOnce` (`lib/answers.ts`) um die Route, `fetchOnce` (`ui/tool/lostAnswer.ts`) in `apiFetch`. Die Wiederholung bekommt die Antwort der ersten, eine verlorene holt der Browser unter `/api/answers/<kennung>` ab. Überlebt auch den Neustart von HAProxy, nicht den von Strix.
- Neue schreibende Route unter `/api/haproxy`: `export const POST = onlyOnce(async (request) => …)`. `tests/security/answers.test.ts` prüft es.
- Wächter lesen Routen am Quelltext. Beide Schreibweisen kennt nur `handlers` in `tests/helpers/route-handlers.ts`: kein eigenes Muster schreiben, sonst prüft der Test still an Routen vorbei.
- `crypto.randomUUID` gibt es im Browser nur über HTTPS, Strix wird aber über HTTP eingerichtet. Deshalb `getRandomValues`.
- Widerlegt: Es liegt nicht allgemein an HTTP/3. curl (`debian:trixie-slim`, `--http3-only`) übersteht das Neuladen mitten in einer Anfrage und mitten im Senden, mit und ohne `setcap cap_net_bind_service`.

## Nachstellen

Ein Node-Proxy auf `localhost:7081` vor dem Dev-Stack auf 7080: leitet alles weiter, setzt `Host` und `Origin` auf 7080 und zerstört bei schreibenden Anfragen den Socket, sobald die Antwort von Strix da ist. Cookies gelten für alle Ports von `localhost`, die Sitzung der Vorschau bleibt also. Den Neustart von HAProxy prüft man mit einem Skript über `127.0.0.1:8443` mit `Host: strix.example.test`. DELETE mit Rumpf braucht in Node eine `Content-Length`.
