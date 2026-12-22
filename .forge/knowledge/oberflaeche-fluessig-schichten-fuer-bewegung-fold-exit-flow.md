---
title: "Oberfläche flüssig: Schichten für Bewegung (Fold, Exit, Flow, Head), Fenster (Overlay), Platzhalter, Minifier-Fallen"
summary: "Welche Schichten in ui/tool Bewegung von außen machen, warum Fenster in Overlay stehen, was Lightning CSS an animation-timeline verwirft, wie man Ladezustände und Leerlauf misst. Vor Änderungen an Animationen, Fenstern, Seitenkopf, Skeletons oder ShellMenu lesen."
tags: ["ui","stolperfalle","konvention","build","entscheidung"]
updated: "2026-12-22T22:26:14.105Z"
---

# Bewegung und Laden

## Schichten (ui/tool, eingehängt in ToolShell)

Sie beobachten den Baum von außen, die Seiten tun nichts dafür.

- `FoldLayer`: was auf- und zuklappt. Greift nur, wenn sich in einem Elternelement ausschließlich klappbare Elemente ändern (höchstens vier), sonst ist es neuer Inhalt. Eigene Bereiche: `data-fold`. `FlowLayer` überspringt sie, sonst bewegen sich Tabellenzeilen doppelt.
- `ExitLayer`: Fenster, Suche, Vorschlagslisten, Tooltips blenden als Kopie aus. `Select` und `ShellMenu` tun das selbst.
- `ghost.ts`: Kopien verlieren `name` und `required`. Mit `name` schaltet ein kopierter Radioknopf den echten aus.
- `HeadLayer`: misst nur `--head` und `--title-end`. Das Schrumpfen des Seitenkopfs macht CSS (`animation-timeline: scroll()`), nur mit `transform` und `opacity`: eine echte Höhenänderung eines `sticky`-Elements ruckelt.

## Fenster

- Jedes Fenster steht in `Overlay` (Portal an `body`, geprüft in `tests/ui/overlay.test.ts`). `transform` ist der Bezugsrahmen für `position: fixed`: im Baum der Seite sprang ein Fenster, das während des Einblendens der Seite aufging, von oben in die Mitte.
- Was mit einem Ziel geht, steht in `useTargetActions` und läuft auf der Liste „Ziele“ wie in der Gruppe. Kein Knopf wechselt erst die Seite, um dort ein Fenster zu öffnen (Wunsch des Nutzers).
- Eine Aktion nie über die Adresse auslösen (`?aktion=…`): ein untergeschobener Link pausierte sonst ein Ziel. `?dienst=` und `?neu=1` öffnen nur ein Fenster.
- Rechtsklick auf eine Karte oder Zeile öffnet deren `ShellMenu`, auf Links und in Feldern bleibt das Menü des Browsers.

## Stolperfallen

- Lightning CSS verwirft `animation: linear both` ohne Namen, wenn der Name in einer anderen Regel steht. `animation-timing-function` und `animation-fill-mode` ausschreiben. Im Dev-Server fällt es nicht auf, nur im Build.
- `position: sticky` in einem scrollenden Element rechnet dessen `padding` mit: `top` um das Padding vermindern.
- In einem Raster zählt ein negativer Rand am leeren Element nicht, am Nachbarn schon (`tracks` in `FoldLayer`).
- Nie eine Animation ohne Ende: zwei pulsierende Punkte kosteten rund 2 s CPU je 15 s Leerlauf. Zustandspunkte pulsieren dreimal.
- `ShellMenu` ist `popover="manual"`, sonst schneidet `.table-wrap` das Menü ab.
- Farbe unter dem Zeiger ist `--surface-hover`, durchscheinend. Ein fester Farbton war in Menüs im Dunkeln nicht zu sehen.

## Laden

- `haproxy -v` ist je Container gemerkt (`knownVersion` in `provision.ts`), das war der langsamste Teil fast jeder Seite.
- `haproxy -c` und der Reload schlagen jeden Zielnamen nach. Fehlen viele, dauert das über eine Minute, deshalb `CHECK_MS` mit 180 s. Im Teststack passiert das ohne den Container mit den Beispiel-Zielen.
- `warmRequests.ts` lernt je Seite, was sie beim Öffnen liest, und holt es beim Zeigen auf den Link.
- Wörterbücher über `#i18n-dictionaries` (`imports` in `package.json`): im Browser lädt Englisch erst bei Bedarf.

## Prüfen

- Platzhalter: im Browser über CDP `Fetch.enable` auf `*/api/*` die GET-Antworten sechs Sekunden anhalten und jede Seite ansehen. So fallen leere Stellen und springende Reiter auf.
- Weiches Klappen und springende Fenster: nach dem Klick alle 30 ms Höhe oder Mitte lesen, die Zahlen dürfen nicht springen.

## Gestaltung (Wunsch des Nutzers, Dezember 2026)

Kopfzeile und Seitenleiste sind der Rahmen mit einer Linie zum Inhalt. Der Seitenkopf steht frei darauf, ohne Kasten, ohne Linie, ohne Pfad. Interne Kennungen (`blog_example_org`) stehen nirgends, wo es eine Domain gibt (`useTargetNames`).
