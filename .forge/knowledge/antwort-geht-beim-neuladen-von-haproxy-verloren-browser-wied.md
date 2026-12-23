---
title: "HTTP/3 reißt beim Neuladen von HAProxy ab (setcap im Host-Netz), Browser wiederholt POST, onlyOnce und fetchOnce"
summary: "Warum im Host-Netz ohne setcap cap_net_bind_service jede HTTP/3-Verbindung beim Neuladen stirbt und im Dev-Stack nicht, wie man es nachstellt, und wie onlyOnce (lib/answers.ts) verlorene Antworten auffängt. Vor Änderungen an base-config.ts und vor neuen schreibenden Routen unter /api/haproxy lesen."
tags: ["haproxy","stolperfalle","ui","tests","konvention"]
updated: "2026-12-23T09:45:18.661Z"
---

# HTTP/3 reißt beim Neuladen von HAProxy ab

## Ursache (nachgewiesen, Dezember 2026, HAProxy 3.4.9)

HAProxy öffnet je QUIC-Verbindung einen eigenen Socket auf Port 443. Nach dem Start läuft es als Benutzer `haproxy` und darf das nur, wenn `net.ipv4.ip_unprivileged_port_start` höchstens 443 ist. In einem Docker-Netz ist der Wert 0, **im Host-Netz (Produktion) 1024**. Dann teilen sich alle Verbindungen den Socket des Listeners, nach dem Neuladen landen ihre Pakete beim neuen Prozess, und der kennt sie nicht. Besucher über HTTP/3 hängen, bis ihr Browser nach rund zehn Sekunden auf HTTP/2 wechselt. HTTP/1 und HTTP/2 sind nicht betroffen.

`setcap cap_net_bind_service` in `global` behebt es und steht seit dem 23.12.2026 in `base-config.ts`. Bestehende Installationen bekommen die Zeile unter „HAProxy“, „Grundkonfiguration“ als „Fehlt“ angeboten. Das Neuladen beim Übernehmen selbst reißt laufende HTTP/3-Verbindungen noch einmal ab, erst danach nicht mehr.

Grenzen:

- HAProxy 2.8, 3.0 und 3.4 kennen die Zeile, 2.6 lehnt sie bei `haproxy -c` ab.
- Hat der Container das Recht selbst nicht (`cap_drop: NET_BIND_SERVICE`), nimmt `haproxy -c` die Datei an, aber der Prozess startet nicht („Failed to preset the capabilities“). Die Compose-Dateien von Strix nehmen keine Rechte weg.

**Der Dev-Stack zeigt den Fehler nicht von selbst.** Erst die Grenze setzen:
`docker run --rm --privileged --network container:strix-dev alpine sysctl -w net.ipv4.ip_unprivileged_port_start=1024`, dann HAProxy neu starten. Prüfen mit curl aus `debian:trixie-slim` (`--http3-only`), das während des Neuladens weiter sendet (`-T -` mit einem langsamen Rumpf). Eine Anfrage, die nur wartet, übersteht es.

## Verlorene Antworten

Die Oberfläche steht hinter demselben HAProxy. Riss die Verbindung ab, war die Änderung trotzdem geschrieben. Chrome schickt die Anfrage danach **von selbst** bis zu sechsmal noch einmal, auch ein POST, und die Wiederholung bekam 409.

- `onlyOnce` (`lib/answers.ts`) um die Route, `fetchOnce` (`ui/tool/lostAnswer.ts`) in `apiFetch`: die Wiederholung bekommt die Antwort der ersten, eine verlorene holt der Browser unter `/api/answers/<kennung>` ab. Überlebt den Neustart von HAProxy, nicht den von Strix.
- Neue schreibende Route unter `/api/haproxy`: `export const POST = onlyOnce(async (request) => …)`. `tests/security/answers.test.ts` prüft es.
- Wächter lesen Routen am Quelltext. Beide Schreibweisen kennt nur `handlers` in `tests/helpers/route-handlers.ts`.
- `crypto.randomUUID` gibt es im Browser nur über HTTPS, Strix wird aber über HTTP eingerichtet. Deshalb `getRandomValues`.

Abriss nachstellen: ein Node-Proxy auf `localhost:7081` vor dem Dev-Stack auf 7080, der `Host` und `Origin` auf 7080 setzt und bei schreibenden Anfragen den Socket zerstört, sobald die Antwort von Strix da ist. DELETE mit Rumpf braucht in Node eine `Content-Length`.
