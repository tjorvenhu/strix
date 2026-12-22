---
title: "light-dark() in Teilbäumen: Build schreibt Farben um (.browserslistrc), Bewegung und Menüführung von Tyto"
summary: "Warum color-scheme auf einem Teilbaum im Produktions-Build wirkungslos war, und wo Bewegung, bündige Reihen, Enterprise-Modus und umgezogene Seiten geregelt sind. Vor Änderungen an ui/css, Seitenleiste oder Einstellungsseiten lesen."
tags: ["ui","stolperfalle","build","konvention","entscheidung"]
updated: "2026-12-22T12:05:11.687Z"
---

## light-dark() und color-scheme auf einem Teilbaum

- Ohne passende Browserliste schreibt Lightning CSS (Next, nur im Build) jedes `light-dark(a, b)` in `var(--lightningcss-light, a) var(--lightningcss-dark, b)` um. In Variablen an `:root` steht die Farbe dann an der Wurzel fest: `color-scheme: light` auf einem Teilbaum ändert nichts mehr. Aufgefallen an „Darstellung": dunkles Logo auf dunkler Fläche.
- Lösung: `.browserslistrc` (Chrome 123, Firefox 120, Safari 17.5). Prüfen: im gebauten `.next/static` darf `lightningcss-light` nicht vorkommen.

## Menüführung (Dezember 2026)

- Jede Einstellung hat einen Ort: Ausstellung von Zertifikaten samt DNS-Zugangsdaten unter „Zertifikate, Ausstellung" (`components/system/IssuancePanel.tsx`), Admin-IPs, Sperren und Länder unter `/zugriff`, Fassungen unter „HAProxy". `/zugriff` liegt nicht unter `/reverse-proxy/`, weil dort eine Gruppe gleichen Namens verdeckt würde.
- Alte Adressen leitet `next.config.ts` weiter (`redirects`). Wer eine Seite umzieht, ergänzt dort eine Zeile und sucht nach Texten, die den Ort nennen (Meldungen in `lib/`, Mails, `lib/i18n/en`, README, docs).
- Enterprise-Modus: Liste in `lib/enterprise-features.ts`, „eingerichtet bleibt sichtbar" in `lib/enterprise.ts`, Oberfläche fragt `session.features`. Er blendet nur aus, API und MCP können alles.

## Laufende Vorgänge

- Der Nutzer will keine Kommandoausgabe sehen: Karte unten rechts, grobe Schritte aus `components/runs/progress.ts`, Technik nur zugeklappt im Fenster.
- Ein Lauf dauert lokal unter einer Sekunde. Damit man die Schritte sieht, hält `useRunProgress` jeden mindestens 420 ms.

## Ungenutzte Übersetzungen

- `tests/i18n/dictionary.test.ts` nennt fehlende und ungenutzte Schlüssel. Nach einem Umbau lohnt ein Wegwerf-Test, der die ungenutzten mit der TypeScript-API aus `lib/i18n/en/*.ts` entfernt, statt sie von Hand zu suchen.

## Standardseiten

- Ändert sich `ui/static/page.ts`, scheitern `tests/haproxy/page-design.test.ts` und `page-files.test.ts`: Prüfsummen für beide Sprachen (`locale`, nicht `language`) neu rechnen und in `lib/haproxy/page-history.ts` ergänzen, veröffentlichte alte bleiben stehen.
