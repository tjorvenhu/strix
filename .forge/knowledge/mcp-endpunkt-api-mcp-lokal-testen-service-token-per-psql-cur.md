---
title: "Routen, interne API und /api/mcp lokal per curl (Sitzung mit CSRF, API-Key in der Datenbank), CSP einer Route"
summary: "Wie man geschützte Routen, /api/internal und den MCP-Endpunkt ohne Oberfläche gegen den Dev-Server aufruft, was ohne HAProxy und Docker geht, und warum eine Route ihre eigene Content-Security-Policy nicht setzen kann."
tags: ["mcp","tests","dev-umgebung","ablauf","stolperfalle"]
updated: "2026-12-22T16:16:40.623Z"
---

# Routen, interne API und MCP lokal aufrufen

## Mit Sitzung (Routen der Oberfläche)

```bash
B=http://localhost:<port>
curl -s -c jar -b jar -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"…","password":"…"}'
# data.csrfToken aus der Antwort (oder aus GET /api/auth/me) als Kopfzeile mitschicken
curl -s -b jar -X PATCH $B/api/… -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -d '…'
```

Nützlich, wenn die Vorschau etwas nicht kann, etwa eine Datei in ein `<input type="file">` legen: Bilder als Base64 an die Route schicken.

## Mit API-Key (`/api/internal`, `/api/mcp`)

Gespeichert wird nur der SHA-256 des Klartexts (`lib/service-auth.ts`). Ein Key muss mit `strix_` beginnen:

```bash
TOKEN=strix_localtest…
HASH=$(printf %s "$TOKEN" | sha256sum | cut -d' ' -f1)
psql "$DATABASE_URL" -c "insert into service_tokens (id, created_at, updated_at, data) values ('mcptest1', now(), now(), '{\"name\":\"mcp-test\",\"prefix\":\"strix_localte\",\"tokenHash\":\"$HASH\",\"allowedIps\":[],\"revokedAt\":null}'::jsonb)"
```

Unter Windows ohne `psql` dasselbe per Node-Skript mit `sql.json({...})`. Die Tabellen gibt es erst, wenn der Dev-Server einmal angefragt wurde (`/api/health`). Zeile danach löschen.

- MCP: POST mit `accept: application/json, text/event-stream` (sonst 406). Zustandslos, `tools/list` und `tools/call` gehen ohne `initialize`.
- Meldungen ohne `Accept-Language` sind englisch (`lib/mcp/locale.ts`).
- Ohne HAProxy und Docker laufen nur die Werkzeuge, die allein die Datenbank brauchen (Einstellungen, Läufe, Statistik, DNS-Zonen). `get_proxy` liefert `error`, schreibende Werkzeuge am Proxy scheitern an der Vorabprüfung.
- In Tests liest `getClientIP` (`lib/audit.ts`) den letzten Eintrag von `x-forwarded-for`, nie `x-real-ip`.

## CSP einer Route wird überschrieben

`next.config.ts` setzt unter `headers()` für `/(.*)` eine `Content-Security-Policy`. Next legt diese Regeln **über** die Antwort: setzt ein Route-Handler selbst eine, kommt trotzdem die allgemeine an (geprüft mit `curl -D -`).

Lösung: eine zweite Regel in `next.config.ts` **nach** der allgemeinen mit engerem `source`, die spätere gewinnt. Beispiel ist die `sandbox`-CSP für hochgeladene SVGs (`/api/branding/…`). Änderungen dort brauchen einen Neustart des Dev-Servers.
