---
title: "Cookies nach der Anmeldung, use() im I18nProvider, Tests mit Konto in einer Sprache"
summary: "Zwei Fehler, die nur bei gewählter Sprache auftraten: response.cookies.set verlor die Sitzung, use() vor useState ergab eine leere Seite. Vor Änderungen an Anmeldung, Cookies oder lib/i18n/react.tsx lesen."
tags: ["stolperfalle","ui","tests","vorschau"]
updated: "2026-12-31T09:56:40.573Z"
---

# Anmeldung und Sprache

- **`response.cookies.set` nie zusammen mit angehängten `Set-Cookie`-Zeilen.** Next schreibt damit alle Cookies der Antwort neu und kennt die nicht, die `forwardAuthCookies` mit `headers.append` angehängt hat. Konten mit gewählter Sprache bekamen nach dem Passwort keine Sitzung (Anmeldung 200, danach 401). Immer `headers.append('set-cookie', …)`. Test: `tests/auth/login-cookies.test.ts`.
- **Ein `use()`, das nach dem Warten wegfällt, darf vor keinem anderen Hook derselben Komponente stehen.** Beim zweiten Rendern bricht React ab (Fehler 467), und die Seite ist leer. `I18nProvider` wartet deshalb nur, den Zustand hält `LocaleState`. Betroffen war jeder Aufruf auf Englisch, nur im gebauten Stand zu sehen.
- **Beides fällt nur mit einem Konto auf, das eine Sprache gewählt hat** (`user_state.data.locale`), und mit englischem Browser. Vor einem Release den gebauten Stand einmal so durchgehen, nicht nur auf Deutsch mit frischem Konto.
- Seiten im gebauten Stand prüfen: Playwright im Container gegen `host.docker.internal:7080`. `waitForFunction` braucht `polling`, sonst scheitert es an der CSP (`unsafe-eval`). Die Grenze von fünf Anmeldungen je 15 Minuten gilt auch dort: `/data/rate-limit.json` löschen und neu starten.
