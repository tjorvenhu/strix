---
title: "Design: light-dark() in Teilbäumen (.browserslistrc), Farben, Standardseiten, Captive Portal, Bedienung, Suche"
summary: "Warum color-scheme auf einem Teilbaum im Build wirkungslos war, warum Seiten für Besucher keinen dunklen Modus haben, warum das Captive Portal aussieht wie Strix und keine eigene Gestaltung hat, wie Vorgänge, Suche und Klickbarkeit gedacht sind. Vor Änderungen an ui/ lesen."
tags: ["ui","stolperfalle","build","konvention","entscheidung"]
updated: "2027-01-01T00:48:52.632Z"
---

## Farben

- Ohne passende Browserliste schreibt Lightning CSS (nur im Build) jedes `light-dark(a, b)` in `var(--lightningcss-light, a) var(--lightningcss-dark, b)` um. In Variablen an `:root` steht die Farbe dann an der Wurzel fest, `color-scheme` auf einem Teilbaum ändert nichts mehr. Deshalb `.browserslistrc`. Prüfen: im gebauten `.next/static` darf `lightningcss-light` nicht vorkommen.
- `color-mix` in `srgb`, nicht `oklch`: fast graue Töne bekommen dort im Dunkeln einen roten Stich.
- `var(--accent)` in einer Variablen an `:root` ist dort schon ausgerechnet. Wer in einem Teilbaum `--accent` ändert, muss `--primary` neu setzen.
- Ein `badge-status` im Seitentitel erbt dessen Zeichenabstand als feste Länge: `.page-title .badge-status` setzt ihn zurück.

## Fehlerseiten, Passwortabfrage, Bot-Prüfung, Anmeldung vor Websites

Alle sind dieselbe Karte aus `ui/static/page.ts`, deutsch und englisch in einem Dokument. Der Umschalter ist reines CSS, was HAProxy ausliefert, muss unter 16 KB bleiben. Jedes Byte mehr CSS geht vom Platz für das Logo ab.

- **Kein dunkler Modus auf Seiten für Besucher** (Entscheidung des Nutzers, 31.12.2026), auch nicht am Portal. In 1.1.6 folgten sie dem Gerät auch mit eigenen Farben, das wollte er nicht: alle sollen dieselbe Seite sehen. Nicht wieder einbauen, auch keinen Umschalter in der Vorschau. Die Oberfläche von Strix behält ihren dunklen Modus.
- Der Nutzer will Bewegung auf diesen Seiten: Inhalt nacheinander, Knopf mit Spinner, Zeichen das sich zeichnet. Kein Glow.
- Ein Hinweis auf „Darstellung" steht nur, wo dort etwas gesetzt ist: ohne die Enterprise-Funktion gibt es die Seite nicht.
- Ändert sich die Karte oder das Logo, scheitern `tests/haproxy/page-design.test.ts` und `page-files.test.ts`: Prüfsummen für beide Sprachen (`locale`) neu rechnen und in `lib/haproxy/page-history.ts` als neuen Block ergänzen. Alte Blöcke bleiben, sonst zieht Strix bestehende Fehlerseiten nicht nach.

## Captive Portal

- **Sieht aus wie Strix, nicht wie eine Fehlerseite** (Entscheidung des Nutzers, 01.01.2027): Kopfleiste, breite Karten, Schrift und Animationen der Oberfläche (`ui/static/portal.ts`). Die eigene Gestaltung samt Seite „Gestalten" gab es in 1.1.5 bis 1.1.8 und ist auf seinen Wunsch weg. Logo, Name, Pille, Farbe und Symbol kommen nur aus der „Darstellung". Nicht wieder einbauen.
- Unter der Domain des Portals ist keine Datei erreichbar: Schrift und Symbol stecken in der Seite. Eine eingebettete Schrift blockiert der Browser still, solange die CSP kein `font-src data:` erlaubt (`next.config.ts`, `/api/access/`). Zu sehen nur in der Konsole.
- Ein Favicon als SVG kann da und trotzdem leer sein (Zeichnung außerhalb der `viewBox`): ansehen, nicht nur auf das `<link>` prüfen. Ein `<image>` mit einem SVG ohne feste Maße ignoriert `preserveAspectRatio="… slice"`, es braucht seine echte Breite.

## Bedienung (Wünsche des Nutzers, Dezember 2026)

- Möglichst alles ist anklickbar, vor allem IP-Adressen und Konten, auf jeder Seite (`components/DetailLinks.tsx`).
- Die Suche muss jede Einstellung finden, auch ausgeschaltete Funktionen, unter anderen Wörtern und mit Tippfehlern (`components/shell/searchIndex.ts`).
- Experimentelles und Enterprise-Funktionen werden einzeln per Klick auf die Kachel geschaltet, blau heißt an. Kein Schalter für alle.
- Keine Aussagen wie „noch nicht erprobt" in Oberfläche, README oder Doku.
- Keine Kommandoausgabe: laufende Vorgänge zeigen grobe Schritte (`components/runs/progress.ts`), Technik nur zugeklappt. Ein Lauf dauert lokal unter einer Sekunde, deshalb hält `useRunProgress` jeden Schritt mindestens 420 ms.
- „Ziel anlegen" sind zwei Felder, alles Weitere auf Wunsch. Nach der Gruppe fragt der Knopf nicht: gibt es mehrere, steht die erste im Kopf des Fensters und lässt sich dort wechseln (`GroupPick`). Fehlt jede, entsteht die erste (`STANDARD`) im selben Klick (`useTargetActions`).
- Der Assistent fragt nur, was er zum Einrichten braucht. Neue Fragen gehören auf ihre Seite, nicht in den Assistenten.
- `/zugriff` liegt nicht unter `/reverse-proxy/`, weil dort eine Gruppe gleichen Namens verdeckt würde.

## Eine Seite umziehen

Eine Zeile in `redirects` (`next.config.ts`), dann nach Texten suchen, die den alten Ort nennen: Meldungen in `lib/`, Mails, `lib/i18n/en`, README, docs. Ungenutzte Übersetzungen entfernt `pnpm i18n:prune`.
