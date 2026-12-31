/**
 * Komprimierung je Ziel. HAProxy packt Textantworten auf dem Weg zum Besucher.
 *
 * ── Was HAProxy von selbst in Ruhe lässt ──
 *
 * Antworten, die schon gepackt sind (`Content-Encoding`), solche mit `Cache-Control: no-transform` und
 * jeden Besucher, dessen Browser es nicht kann. `compression offload` steht deshalb bewusst nicht da:
 * es nähme dem Ziel die Möglichkeit, selbst und vorab zu packen.
 *
 * ── Warum die Arten einzeln dastehen ──
 *
 * HAProxy vergleicht nur den Anfang: `text/` träfe auch `text/event-stream`. Server-Sent Events kämen
 * dann in Blöcken statt sofort. Ohne Liste packte es alles, auch Bilder und Archive. WebSocket ist
 * keine Antwort im Sinn der Komprimierung (101) und bleibt immer, wie es ist.
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-target-options.ts`).
 */
export const COMPRESSION_LINES: readonly string[] = [
  'compression algo gzip',
  'compression type text/html text/css text/plain text/javascript text/xml application/javascript application/json application/xml application/manifest+json image/svg+xml',
];
