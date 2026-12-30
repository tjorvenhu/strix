---
title: "Design: light-dark() in Teilbäumen (.browserslistrc), Farben, Standardseiten, Bedienung nach Wunsch des Nutzers"
summary: "Warum color-scheme auf einem Teilbaum im Build wirkungslos war, was bei color-mix und --accent auffiel, was beim Ändern der Karte für Fehler- und Sperrseiten mitgezogen wird, wie Vorgänge und Menü gedacht sind. Vor Änderungen an ui/ lesen."
tags: ["ui","stolperfalle","build","konvention","entscheidung"]
updated: "2026-12-30T23:50:57.145Z"
---

## Farben

- Ohne passende Browserliste schreibt Lightning CSS (nur im Build) jedes `light-dark(a, b)` in `var(--lightningcss-light, a) var(--lightningcss-dark, b)` um. In Variablen an `:root` steht die Farbe dann an der Wurzel fest, `color-scheme` auf einem Teilbaum ändert nichts mehr. Deshalb `.browserslistrc`. Prüfen: im gebauten `.next/static` darf `lightningcss-light` nicht vorkommen.
- `color-mix` in `srgb`, nicht `oklch`: fast graue Töne bekommen dort im Dunkeln einen roten Stich.
- `var(--accent)` in einer Variablen an `:root` ist dort schon ausgerechnet. Wer in einem Teilbaum `--accent` ändert, muss `--primary` neu setzen.
- Ein `badge-status` im Seitentitel erbt dessen Zeichenabstand als feste Länge: `.page-title .badge-status` setzt ihn zurück.

## Fehlerseiten, Passwortabfrage, Bot-Prüfung

Alle drei sind dieselbe Karte aus `ui/static/page.ts`, deutsch und englisch in einem Dokument. Der Umschalter ist reines CSS, die Antwort muss unter 16 KB bleiben.

Ändert sich die Karte oder das Logo, scheitern `tests/haproxy/page-design.test.ts` und `page-files.test.ts`: Prüfsummen für beide Sprachen (`locale`) neu rechnen und in `lib/haproxy/page-history.ts` als neuen Block ergänzen. Alte Blöcke bleiben, sonst zieht Strix bestehende Fehlerseiten nicht nach.

## Bedienung (Wünsche des Nutzers, Dezember 2026)

- Keine Kommandoausgabe: laufende Vorgänge zeigen grobe Schritte (`components/runs/progress.ts`), Technik nur zugeklappt. Ein Lauf dauert lokal unter einer Sekunde, deshalb hält `useRunProgress` jeden Schritt mindestens 420 ms.
- „Ziel anlegen" sind zwei Felder, alles Weitere auf Wunsch. Nach der Gruppe fragt der Knopf nicht: gibt es mehrere, steht die erste im Kopf des Fensters und lässt sich dort wechseln (`GroupPick`). Fehlt jede, entsteht die erste (`STANDARD`) im selben Klick (`useTargetActions`).
- Der Assistent fragt nur, was er zum Einrichten braucht. Neue Fragen gehören auf ihre Seite, nicht in den Assistenten.
- `/zugriff` liegt nicht unter `/reverse-proxy/`, weil dort eine Gruppe gleichen Namens verdeckt würde.

## Eine Seite umziehen

Eine Zeile in `redirects` (`next.config.ts`), dann nach Texten suchen, die den alten Ort nennen: Meldungen in `lib/`, Mails, `lib/i18n/en`, README, docs. Ungenutzte Übersetzungen entfernt `pnpm i18n:prune`.
