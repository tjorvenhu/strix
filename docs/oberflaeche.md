# Oberfläche: Regeln für Aufbau, Texte und Meldungen

Was auf jeder Seite gleich ist und warum. Wer eine Seite baut oder ändert,
hält sich daran, auch wenn die Aufgabe nur „ein Feld dazu" heißt. Wo eine Regel
geprüft wird, steht der Test dabei: er ist die Regel, dieses Dokument erklärt
sie nur.

## Seitenkopf

- **Der Titel einer Seite ist ihr Name in der Seitenleiste** (`components/Sidebar.tsx`)
  und im Titel des Browsers: „Ziele", „DNS", „Statistik", „Logs". Nicht eine
  zweite, längere Fassung („Reverse-Proxy-Protokolle").
- **Der Kopf steht frei auf dem Grund der Seite** (`.page-header`), ohne Kasten, ohne
  Linie und ohne Pfad darüber: wo man ist, zeigt die Seitenleiste. Beim Scrollen wird er zu
  einer schmalen Leiste, die stehen bleibt: „Speichern“ ist immer erreichbar.
- **Unterseiten nehmen `components/PageHeading.tsx`**: Titel, darunter ein
  kurzer Satz, der Rückweg klein darüber. Den Rückweg zeigt er nur auf Seiten ohne eigenen Eintrag in der
  Leiste (der Import), und er nennt die Seite, auf die er führt.
  Kein Symbol neben dem Titel.
- Unter dem Titel steht höchstens ein kurzer Satz, was die Seite ist. Die
  Erklärung dazu steht hinter dem „i" neben dem Titel (siehe „Lange Texte").
- Der Knopf zum Neuladen ist `components/RefreshButton.tsx`: nur das Symbol, der Name
  „Aktualisieren" im Tooltip, rechts im Kopf oder in der Leiste seiner Liste. Jede Seite
  aktualisiert sich selbst, er ist nie die Handlung der Seite.

## Aussehen

- **Hell und dunkel sind gleichwertig.** Jede Farbe steht einmal als
  `light-dark(hell, dunkel)` in `ui/css/08-shell-tokens.css`. Ohne Wahl gilt das
  System, der Umschalter in der Kopfzeile setzt ein Cookie (`lib/theme.ts`), das
  das Wurzel-Layout liest: nichts blitzt auf. Ein Teilbaum, der immer hell oder
  dunkel sein soll (Vorschau eines Logos), setzt `color-scheme`.
- **Kopfzeile und Seitenleiste sind der Rahmen**: eine eigene Fläche mit einer Linie zum Inhalt.
  Im Inhalt läuft keine Linie quer durch, abgesetzt sind nur die Karten: ein Rahmen und eine Spur
  Schatten (`--shadow-raised`). In einer Karte trennt `--line`, kaum zu sehen. Kopf und Fuß eines
  Fensters haben keine Linie, was darunter wegscrollt, läuft weich aus.
- **Reiter sind eine Leiste** (`.tabs`), auf der die Fläche zum gewählten gleitet, kein
  Unterstrich. Was auf dem Grund der Seite ohne Rahmen steht, nimmt `--tint`.
  Einen richtigen Schatten hat nur, was schwebt (Menü, Dialog, Toast, laufender
  Vorgang), und was man gerade anhebt (`--shadow-lift`).
- **Ecken: je größer die Fläche, desto runder.** Marken 6 px, Knöpfe und Felder
  8, Flächen in Karten 10, Karten 12, Fenster 16, immer über die Variablen
  (`--radius-sm` bis `--radius-xl`). Keine Pillen.
- **Ein Symbol vor einem Titel steht für sich**, ohne farbige Kachel dahinter, auf Karten,
  in Abschnitten und in Dialogen. Eine Zwischenüberschrift ist so groß wie der Titel einer
  Karte. Beschriftungen stehen in normaler Schreibung, nicht in Großbuchstaben.
- **Die Karte eines Ziels** (`components/reverse-proxy/TargetCard.tsx`): Name, wohin es
  geht, alle Marken. Die Karte ist der Knopf zum Bearbeiten, alles andere steht im Menü.
  Keine Marke fällt in ein „+1". Liste und Karte nehmen dieselben Marken
  (`serviceBadges.tsx`), auch für das, was für alle Ziele gilt (Bot-Prüfung).
- **Die Liste der Ziele** (`TargetTable.tsx`) zeigt je Ziel zwei Zeilen und rechts, was darüber lief.
  Der Zustand ist ein Punkt, ein Wort steht nur daneben, wenn etwas nicht stimmt: achtmal
  „Erreichbar" in Grün übertönt den einen Ausfall. Gestörtes steht immer oben, egal wonach sortiert ist.
  Sortiert wird mit einem Klick auf den Spaltenkopf, ein zweiter dreht um. Gesperrte Ziele stehen von
  Haus aus in einem eigenen Abschnitt (`targetSections`), auf Wunsch teilt die Liste nach Gruppe oder gar nicht.
  Eine Spalte, die in jeder Zeile dasselbe sagt, gibt es nicht.
- **Volle Farbflächen tragen `--primary-fg`**, nie Weiß: im Dunkeln sind sie
  hell, und die Schrift darauf ist dunkel.
- **Eine Kennzahl, die Einträge derselben Seite zählt, ist ihr Filter** (`TargetSummary.tsx`): der Klick
  zeigt genau so viele, wie sie nennt, der zweite wieder alle. Der Rahmen (`is-active`) heißt, dass
  gerade etwas ausgeblendet ist. Führt sie auf eine andere Seite, dann zu ihrem Wert, nicht nur dorthin.
- **Eine Kennzahl** (`.kpi`) zeigt oben die Beschriftung, rechts leise das
  Symbol, darunter die Zahl. Statusklassen haben überall dieselbe Farbe
  (`--viz-2xx` bis `--viz-5xx`).
- **Ein Hinweis** (`.alert`) hat Schrift in der Farbe der Seite. Den Ton tragen
  Rahmen, Fläche und Symbol.

## Ein Baustein je Sache

Was es schon gibt, wird benutzt und nicht nachgebaut, auch nicht mit denselben Klassen: die Kopien
laufen auseinander. Geprüft von `tests/ui/shared-parts.test.ts`.

| Sache | Baustein |
|---|---|
| Kennzahl | `ui/tool/Kpi.tsx` |
| Wahl aus wenigen kurzen Möglichkeiten | `ui/tool/Segmented.tsx` |
| Suchfeld über einer Liste | `ui/tool/SearchField.tsx` |
| Länder sperren oder zulassen | `components/reverse-proxy/CountryRulePick.tsx` |
| Blättern | `ui/tool/Pager.tsx` |
| Bezeichnung und Wert (`.dash-kv`) | `ui/tool/KvRow.tsx` |
| Kopieren | `useCopy` (`ui/tool/useCopy.ts`), ein Wert zum Eintragen woanders `components/CopyField.tsx` |
| Wahl des DNS-Anbieters, seine Felder | `components/dns/ProviderPicker.tsx`, `ProviderAccessFields.tsx` |
| Reiter einer Seite | `components/AreaTabs.tsx` |
| Zustand eines Laufs, Knopf für seine Schritte | `components/runs/RunBadge.tsx` |
| Historie von Läufen, Schritte in der Zeile | `components/runs/RunHistory.tsx` |
| Fenster und Fläche dahinter | `ui/tool/Overlay.tsx` |
| Dauer eines Laufs, wer ihn ausgelöst hat | `runDuration`, `triggeredByLabel` (`components/system/format.ts`) |
| Verlauf über die Zeit | `components/systems/MetricChart.tsx` |

- **Symbole:** Strichstärke und Größe in Knöpfen, Kartentiteln und leeren Zuständen setzt
  `ui/css/tool-vocabulary.css`, nicht das Symbol. `strokeWidth` steht nur an einem Haken im Kreis.
- **Adressen, Pfade, Kennungen** tragen `mono`, ein Wert, den es nicht gibt, `strix-muted`.
- **Eine Historie** hat überall dieselben Spalten: „Zeitpunkt", „Status", „Dauer" (`mm:ss`), „Ausgelöst von".

## Kopfzeile und Seitenleiste

- **Die Kopfzeile** (`ui/shell/ShellSidebar.tsx`) trägt Logo, Suche, den
  Zustand von HAProxy, die Umschalter für Farben und Sprache und das Konto.
  „unbekannt" ist grau, nicht grün.
- **Die Leiste wird schmal** (nur Symbole) über den Knopf links oben oder am
  Fuß, unter 1024 px ist sie eine Schublade. Gemerkt je Browser.
- **Vier Gruppen:** „Verkehr" (was durchgeht), „Sicherheit" (wer und was
  abgewiesen wird), „Betrieb" (was im Alltag anfällt: aktuell halten, sichern,
  nachsehen), „Einstellungen" (was man einmal einstellt).
- **Jede Einstellung hat genau einen Ort**, und zwar dort, wo ihre Wirkung zu
  sehen ist: wie Zertifikate entstehen unter „Zertifikate, Ausstellung", wer
  hereinkommt unter „Zugriff", frühere Fassungen der Konfiguration unter
  „HAProxy". Zwei Einträge dürfen nicht dasselbe heißen („Logs" und
  „Protokoll" war einmal so, heute „Logs" und „Audit-Log"). Zieht eine Seite
  um, leitet `next.config.ts` die alte Adresse weiter.
- **Was nur große Umgebungen brauchen, steht erst da, wenn es jemand einschaltet**
  („Enterprise-Funktionen" unter „Allgemein", jede für sich, Vorgabe aus): OIDC, Abgleich,
  Weiterleitung an SIEM, Zertifizierungsstellen, eigener ACME-Server, eigene Nameserver (RFC 2136,
  Infoblox), Darstellung. Die Liste und der Maßstab stehen in
  `lib/enterprise-features.ts`. Es ist keine Sperre: API, MCP und Assistent
  können weiter alles, und was eingerichtet ist, bleibt auch ausgeschaltet sichtbar
  (`lib/enterprise.ts`). Die Oberfläche fragt `session.features`.
- **Was Besucher fälschlich aussperren kann, ist experimentell.** Es trägt
  `components/ExperimentalBadge.tsx` und hängt an seiner Kachel unter „Experimentelle
  Funktionen" in „Allgemein" (`session.features.patterns`, `behaviour`, `lists`, `bot`): ist sie aus,
  wirkt es nicht und steht nirgends. Siehe
  [`schutzregeln.md`](schutzregeln.md#experimentell).
- **Die Suche (Strg K) kennt jede Einstellung**, nicht nur Seiten: `components/shell/searchIndex.ts` nennt
  Reiter und einzelne Einstellungen mit Suchwörtern in beiden Sprachen, dazu gibt es Handlungen (Farben,
  Sprache, Abmelden). Ein neuer Reiter ohne Eintrag macht `tests/ui/search-index.test.ts` rot.
- **Adressen und Konten sind überall anklickbar** (`components/DetailLinks.tsx`): `AddressButton` öffnet, was
  eine IP aufrief, `AccountButton`, was ein Konto darf und zuletzt tat. Beide Fenster hängen einmal im Rahmen
  (`DetailHost`). Wer das Recht dazu nicht hat, sieht Text. Eine IP oder E-Mail steht deshalb nie als nackter Text da.
- **Eine Seite fängt mit ihrem letzten Stand an** (`ui/tool/useKept.ts`) und frischt ihn im Hintergrund auf. Der
  Platzhalter steht nur beim ersten Öffnen. Nicht für Formulare, die ihre Felder einmal belegen, und bearbeiten
  lässt sich ein Ziel erst mit der neuen Antwort.
- **Eine Anfrage steht mit Domain und Pfad da**, wo Strix die Domain kennt (`lib/haproxy/target-hosts.ts`).

- **Eine Gruppe mit Überschrift klappt zu**, die Überschrift ist der Knopf
  (`ui/shell/ShellSidebarPanel.tsx`, der Stand in `ui/shell/useNavGroups.ts`).
  Gemerkt wird je Browser. Wer zu einer Seite wechselt (Link, Suche, direkter
  Aufruf), findet ihre Gruppe offen.
- **Eine zugeklappte Gruppe zeigt an der Überschrift, was sie verdeckt:** den
  Zähler ihrer Einträge und einen Punkt, wenn die aktuelle Seite darin liegt.
  Ein neuer Hinweis an einem Eintrag braucht deshalb auch eine Fassung für die
  Überschrift.

## Lange Texte

- **Eine Erklärung über 72 Zeichen (`LONG_TEXT`, `ui/primitives/hint-text`)
  steht nicht als Text unter einem Titel oder Feld, sondern hinter dem „i"
  (`InfoHint`).** Unter dem Titel bleibt ein kurzer Satz, am Feld nur, was man
  zum Ausfüllen braucht.
- **Sichtbar bleibt, was man vor dem Klick wissen muss:** Warnungen und Folgen
  („löscht alle Passkeys"), als `alert alert-warning` oder `alert-info`, nicht
  als langer grauer Absatz. Und der Zustand: Fehler, „noch nichts eingerichtet"
  mit dem, was zu tun ist.
- Geprüft von `tests/ui/long-text.test.ts`: jeder lange Text an einer dieser
  Stellen steht entweder hinter dem „i" oder mit Grund in der Liste der
  Ausnahmen im Test.

## Wortwahl

Das Glossar steht in [`i18n.md`](i18n.md). Für die Oberfläche zusätzlich:

- **Etwas wegnehmen heißt „Entfernen"**, nie „Löschen": Knopf, Tooltip, Titel
  der Rückfrage („… entfernen?"), Knopf der Rückfrage, Meldung („entfernt"),
  Fortschritt („Wird entfernt"). „Endgültig entfernen", wo der Name zur
  Bestätigung getippt wird. Geprüft in `tests/i18n` (kein Schlüssel endet auf
  „löschen"). Eigene Wörter haben nur: „Zurückziehen" (API-Key),
  „Zurücksetzen", „Leeren".
- Dieselbe Sache heißt überall gleich: „Speichern", „Aktualisieren" (neu
  laden), „Schritte ansehen" (das Fenster eines Laufs), „Dialog schließen"
  (das Kreuz), „noch nie" (ein Datum, das es nicht gibt).
- Kurze, konkrete Sätze. Kein Gedankenstrich, kein Emoji, „…" als ein Zeichen
  und ohne Leerzeichen davor, Anführungszeichen „so“.
- **Eine Erklärung sagt, was es für den Benutzer bedeutet, nicht, wie es gebaut
  ist.** Sie nennt keine Zeilen der Konfiguration, keine Marker und keine
  Wörter aus HAProxy wie ACL, Frontend, Backend oder Hook. Nicht „schreibt eine
  Deny-Regel ins Frontend", sondern „Besucher aus diesem Land sehen eine
  Fehlerseite". Ausnahmen sind Stellen, an denen jemand die Zeilen selbst
  bearbeitet, und „Technische Details" eines Laufs.
- Ein Wert, den es nicht gibt, ist `MISSING` (`lib/i18n/format.ts`), keine
  leere Zelle.

## Meldungen

- **Das Ergebnis einer Handlung ist ein Toast** unten rechts
  (`useToast().notify`): der Erfolg, und die Absage des Servers nach dem
  Absenden (Titel „… fehlgeschlagen", das Fenster bleibt offen, die Eingabe
  steht noch da). Kopieren meldet „Kopiert" als Toast.
- **Eine Meldung bleibt stehen** (`duration: 0`) nur für etwas, das auf jeder Seite gilt
  und das man abstellen kann: eine andere Domain als die eingetragene
  (`components/AddressNotice.tsx`). Weggeklickt kommt sie nicht wieder.
- **Als Text auf der Seite steht nur ein Zustand:** das Laden ist gescheitert
  (`alert alert-danger sys-block`, Text über `ErrorNote`), eine Warnung zum
  System, die Prüfung einer Eingabe VOR dem Absenden am Feld.
- **Auch vor der Anmeldung:** Anmeldung, „Passwort vergessen", „Passwort
  setzen" und der Assistent haben ihren eigenen `ToastProvider` im Layout
  (`errorDetails={false}`, das Fenster zu einer Kennung verlangt eine
  Sitzung). Die Absage des Servers ist dort ein Toast, am Feld steht nur die
  Prüfung vor dem Absenden („Die Passwörter stimmen nicht überein").
- Eine Rückfrage, deren `onConfirm` wirft, meldet das selbst
  (`ConfirmDialog`, Option `failedTitle`): im Callback werfen, nicht selbst
  einen Toast absetzen.
- Fehlertexte gehen durch `errorText(err, fallback)`
  (`components/errorText.ts`), nie `err.message` roh: sonst liest der Benutzer
  „Failed to fetch".
- **Ein unbekannter Fehler nennt nur eine Kennung** („Unbekannter Fehler.
  Kennung: F-3A9C1E"). Der Text dazu (Treiber, Pfade, Ausgabe eines Kommandos)
  bleibt auf dem Server (`lib/error-log.ts`) und im Log des Containers. Jede
  Meldung mit Kennung bietet „Anzeigen" an und öffnet die Einzelheiten
  (`components/ErrorDetails.tsx`, nur mit Sitzung). Deshalb: **was der Benutzer
  lesen soll, wirft die Route als `ApiError`**, nicht als `Error`.
- Laden prüft `if (!res.ok || !body.success) throw`. Sonst zeigt die Seite
  einen leeren Zustand, der etwas Falsches behauptet („Noch keine Domain").
- **Ein Schalter, dessen Wirkung dauert, sperrt nicht die Seite.** Er zeigt
  sofort den gewünschten Zustand mit einem Spinner daneben, die Änderung läuft
  im Hintergrund, und jeder andere Schalter bleibt bedienbar („Experimentelle
  Funktionen", `components/system/ExperimentalCard.tsx`).
- **Ein laufender Vorgang ist eine Karte unten rechts** (`startRun` in
  `components/runs/runs.ts`, `RunCard.tsx`), nie ein Fenster, das sich über die
  Arbeit legt. Sie sagt live in einem Satz, was geschieht („Zertifikat wird
  eingerichtet"), und am Ende, was jetzt gilt („Ist jetzt online"). Ein Erfolg
  geht von selbst, ein Fehler bleibt stehen. Die Karte ist die Meldung: kein
  Toast daneben.
- **Kommandos, Pfade und Ausgaben sieht niemand ungefragt.** Sie stehen im
  Fenster des Laufs (Klick auf die Karte) zugeklappt unter „Technische
  Details". Die groben Schritte dazu bildet `components/runs/progress.ts`. Einen
  Schritt, den der Lauf nicht tut, zeigt es nicht.

## Aufbau und Layout

Jede Seite wird vor „fertig" in drei Breiten angesehen: breit (1440), schmal
(1024) und Handy (400), in hell und dunkel, und mit vielen UND mit wenigen
Einträgen.

- **Karten in einer Reihe schließen bündig ab**, oben wie unten, und der Abstand
  zwischen zwei Karten ist überall derselbe (`--gap`), nebeneinander wie
  untereinander. Neben einer langen Spalte füllt die letzte Karte der kurzen
  auf. Das macht `ui/css/tool-vocabulary.css`, keine Seite setzt eigene Werte.
- **Kanten liegen untereinander.** Stehen zwei Reihen übereinander, trifft jede Kante der
  unteren eine Kante der oberen. Eine Seite nimmt dafür ein Raster: sechs Kacheln
  (`.kpi-six-grid`), darunter Karten zu zwei Dritteln und einem (`.strix-cols`) oder zwei
  Hälften (`.viz-grid`). Oder vier Kacheln, darunter vier oder zwei Karten
  (`.entity-grid.is-compact`). Nie drei unter vier oder acht unter sechs. Ein Verhältnis
  (`2fr 1fr`) verteilt den Abstand anders als gleiche Spalten und liegt ein paar Pixel daneben:
  immer gleiche Spalten nehmen und über zwei davon spannen.
- **Titel nebeneinander stehen auf einer Höhe**, auch wenn nur eine Karte einen Knopf im Kopf hat.
- **Bündig heißt nicht leer:** bliebe eine Karte dabei zur Hälfte leer, gehört
  mehr Nützliches hinein (die nächsten Abläufe neben dem Verkehr) oder sie
  gehört nicht neben die lange. Ein leerer Zustand steht in ihrer Mitte.
- **Keine Karte in einer Karte:** hat eine Karte nur einen Abschnitt, ist sie
  selbst sein Rahmen. Hat eine Seite mehrere Abschnitte, ist jeder eine Karte. Eine Liste
  aus Eingabefeldern (`.form-list`) hat keinen eigenen Rahmen, die Felder haben einen.
- **Lang neben kurz heißt Hauptspalte und Seitenspalte:** was mit den Daten
  wächst (Liste, Tabelle), steht in der breiten Spalte. Kurze Karten (Zustand,
  Erklärung) stehen in einer schmalen Spalte übereinander, nicht jede in
  einer eigenen halben Seite: `.strix-main-side`, die Karten der schmalen
  Spalte in `.strix-side`, alles in einem `.strix-fit` (`app/strix.css`).
  Mehrere Karten in der Hauptspalte stehen in einem `.strix-stack`.
  Umgebrochen wird nach dem Platz des Bereichs (Container-Abfrage), nicht nach
  der Breite des Fensters.
- **Was für alle Zeilen einer Liste gilt, steht einmal über der Liste**, nicht
  in jeder Zeile („Alle Ziele prüfen ist an" über den geschützten Zielen). In
  der Zeile steht nur die Ausnahme.
- **Ein leerer Zustand steht mittig in der Karte**, in der sonst die Liste
  stünde (`empty-state`), mit dem Satz, was zu tun ist. Kein grauer Hinweis
  unter einer leeren Tabelle.
- **Eine einzelne Karte bleibt eine Karte** (`.entity-grid`, `auto-fill`) und wird kein Streifen
  über die ganze Seite. Was nur ein Name und eine Zahl ist, braucht keine Karte: eine
  Gruppe unter „Ziele“ ist ein Filter (`?gruppe=`), keine Karte und keine eigene Seite.
- **Raster brechen nach der Breite um**, bis zu einer Spalte. Kennzahlen
  stehen in vollen Reihen: sechs als drei, zwei (`.kpi-six-grid`). Nie eine einzelne Kachel allein neben
  leerem Platz. Zählen sie etwas, trägt die Achse des Diagramms daneben nur
  ganze Zahlen (`integers`). Eine Seitenspalte rutscht unter die Hauptspalte, sobald
  die Hauptspalte sonst zu schmal würde (um 1100 px).
- **Tabellen auf dem Handy werden Karten je Zeile:** Klasse `table-cards` am
  `<table>` (`ui/css/tool-vocabulary.css`), dazu an jeder Zelle `data-label`:
  `"primary"` für die Hauptzelle (steht oben, ohne Etikett), `"actions"` für
  die Knöpfe (stehen unten, links), sonst der Text der Spaltenüberschrift
  (`data-label={t('Grund')}`). Ohne das läuft die Tabelle waagerecht, und
  der Knopf in der letzten Spalte ist nicht zu sehen. Eine Tabelle mit zwei
  Spalten braucht es nicht. Lange Kennungen ohne Leerzeichen brechen um
  (`overflow-wrap: anywhere`).
- **Auf dem Handy steht nichts rechtsbündig in einer eigenen Reihe.** Knöpfe
  im Seitenkopf, in einem Hinweis (`.strix-flag-actions`) und am Ende einer
  Leiste rücken nur dann nach rechts, wenn sie neben ihrem Text stehen.
  Brechen sie um, stehen sie links unter dem Text. Deshalb kein
  `margin-left: auto` ohne Rücknahme unter 640 px: besser wächst der Text
  daneben (`flex: 1`) und schiebt den Knopf.
- In einer Karte hat alles unter der Kopfzeile denselben Abstand (16 px, Regel
  in `ui/css/tool-vocabulary.css`): kein Element klebt am vorigen.
- Laden ist ein Skeleton (`SkeletonRows`, `SkeletonCards`), nichts ist ein
  `empty-state` mit Symbol, Überschrift und einem Satz, was zu tun ist.
- Farben und Abstände über die CSS-Variablen, Klassen aus `ui/css/tool.css`,
  seitenspezifisches in `app/strix.css`. Kein Inline-Stil für Abstände.

## Bewegung

- **Ein Wechsel des Reiters blendet den Inhalt kurz ein** (200 ms, 6 px von
  unten). Das macht die Leiste der Reiter selbst: `AreaTabs` setzt die Klasse,
  eine eigene Leiste (`.tabs`) nimmt `useTabMotion(value)` aus
  `components/AreaTabs.tsx`. Keine Seite baut dafür etwas Eigenes, und der
  Inhalt wird nicht neu aufgebaut (getippte Eingaben bleiben).
- **Bewegung steht im Design, nicht in der Seite** (`ui/css/motion.css`): Karten,
  Kacheln und Zeilen kommen beim Laden nacheinander, Kurven zeichnen sich,
  Fenster kommen und gehen (`ui/tool/ExitLayer.tsx`), der gewählte Reiter und
  das gewählte Feld gleiten. Eine Kennzahl, die sich ändert, nimmt `Roll`
  (`ui/primitives/Roll.tsx`): es rollen nur die Ziffern, die anders sind.
- **In Listen gleiten die Einträge von selbst** (`ui/tool/FlowLayer.tsx`): kommt einer dazu oder
  fällt einer weg, rücken die übrigen an ihren Platz. Gilt für `.entity-grid`, `.table`,
  `.dash-kv`, `.form-list` und `.reject-list`. Ein Eintrag braucht dafür einen festen `key`, ein
  Index als `key` bewegt den falschen.
- **Was auf- und zuklappt, wächst und schrumpft** (`ui/tool/FoldLayer.tsx`), der Rest der Seite
  rückt mit. Felder, Hinweise und Meldungen tun das von selbst, alles andere trägt `data-fold`.
  Der Pfeil daneben ist immer `ChevronRight`, er dreht sich über `aria-expanded`.
- **Jedes Fenster steht in `Overlay`** (`ui/tool/Overlay.tsx`), nie in einem eigenen
  `.modal-overlay`: im Baum der Seite wäre es an jede laufende Bewegung gebunden und spränge.
  Rolle, Name (aus `.modal-title`, sonst `label`), Fokus und Escape kommen von dort. `onDismiss` gilt
  für den Klick daneben und für Escape und hält selbst auf, was gerade speichert (`!saving && onClose()`).
- **Eine Aktion geht dort, wo man sie anklickt.** Ein Knopf schickt niemanden erst auf eine andere
  Seite, damit dort ein Fenster aufgeht. Was mit einem Ziel geht, steht in `useTargetActions`.
- **Was verschwindet, blendet aus** (`ExitLayer`): Fenster, Suche, Vorschlagslisten, Hinweise.
- **Was man drücken kann, gibt nach** (`scale` in `motion.css`). Ein neuer Knopf ohne `.btn`
  kommt dort in die Liste.
- **Ein Menü an einer Zeile oder Karte ist `ShellMenu`**: es liegt über allem und klappt nach oben,
  wo unten kein Platz ist. An einer Karte oder Zeile öffnet es auch ein Rechtsklick. Die Menüs der Ziele stehen einmal, in `TargetMenu.tsx`.
- **Einzelheiten, durch die man sich klickt, stehen im Fenster vom Rand** (`.sheet`,
  Vorbild `TrafficSheet.tsx`). Der angeklickte Name wandert in die Überschrift, der Inhalt
  gleitet in die Richtung, in die es geht (`document.startViewTransition`, `data-glide`).
  Der Weg steht als schlichte Reihe oben und führt zurück.
- **Bewegung sagt etwas**, sonst fehlt sie: woher etwas kommt, dass etwas
  geschieht (`is-working`), was gerade fertig wurde (`is-fresh`). Nachladen im
  Hintergrund bewegt nichts.
- Animiert werden `transform` und `opacity`, 120 bis 420 ms. **Füllmodus nur
  `backwards`:** ein stehender Transform wäre der Bezugsrahmen für Dialoge
  darin. Mit `prefers-reduced-motion` fällt die Bewegung weg.

## Geführte Dialoge und die Hinweiszeile

- **Ein Dialog, der etwas in mehreren Teilen anlegt, führt durch Schritte**
  (Ziel, TCP-Weiterleitung): im Kopf ein Symbol mit Titel und einem Satz,
  darunter die Schritte über die ganze Breite, im Fuß links „Schritt 2 von 4"
  und rechts der Knopf, der den nächsten Schritt beim Namen nennt („Weiter zum
  Ziel"). Die Bausteine sind `FormSteps` und `FormWizardFooter`
  (`components/reverse-proxy/FormWizard.tsx`), das Aussehen steht unter
  „Geführter Dialog" in `ui/css/tool-vocabulary.css` (`form-wizard-*`).
- Die Schritte sind Reiter: springen ist erlaubt, alles bleibt im Zustand des
  Formulars. **Anlegen und Speichern gehen aus jedem Schritt, sobald nichts
  mehr fehlt.** Spätere Schritte sind oft Zusätze, durch die niemand klicken
  muss. Solange etwas fehlt, ist „Weiter zu …" der eine betonte Knopf.
- **Was noch fehlt, steht als eine Zeile über dem Fuß** (`FormHint`,
  `components/FormHint.tsx`): mit Symbol, in einer Zeile, außerhalb des
  scrollenden Teils, also in jedem Schritt zu sehen. `warning` für das, was
  noch fehlt, `danger` für eine Eingabe, die so nicht geht. Dieselbe Zeile
  nimmt der Assistent der Einrichtung für seine Prüfung vor dem Absenden. Keine
  rote Meldung am Kopf eines Formulars und kein zweiter Kasten in einer Spalte.
- Auf dem Handy steht der Kopf in einer Zeile (ohne den Satz), die Schritte
  sind eine Reihe aus Symbolen, und nur der gewählte trägt seinen Namen. Die
  Knöpfe im Fuß teilen sich die ganze Breite.
- **Ein Domainfeld schlägt die angebundenen DNS-Zonen vor** (`DomainInput`,
  `suggestDomains` in `lib/dns/zones.ts`): wer `app` tippt, bekommt
  `app.<Zone>`. Die Liste sieht aus wie die der Auswahlliste.

## Knöpfe und Rückfragen

- Ein Knopf, der etwas am Server auslöst, ist währenddessen gesperrt und zeigt
  `Loader2` an der Stelle seines Symbols. Nach einem Fehler ist er wieder frei.
- Rückfragen: `danger` für Entfernen und Zurückspielen, `warning` für
  Überschreiben und Umstellen, ohne Angabe, wenn nichts verloren geht. Der Titel
  ist eine Frage. **Der Knopf ist blau, nur bei `danger` rot:** `warning` färbt
  allein das Symbol.
- Ein Knopf nur mit Symbol hat ein `aria-label`.
- Lange Listen zeigen das Wichtigste und klappen den Rest auf („Alle n
  anzeigen"), wie der Unterschied zwischen zwei Fassungen
  (`VersionDiffDialog.tsx`).

## Einfach zuerst

- **Ein Formular zeigt nur, was der Normalfall braucht.** Der Rest steht hinter „Weitere
  Einstellungen“ und hat eine Vorgabe, die passt. Vorbild ist „Ziel anlegen“: zwei Felder.
- **Eine Frage nur, wenn die Antwort etwas ändert.** Nach der Gruppe fragt
  niemand: sie steht klein im Kopf des Fensters (`GroupPick`), und nur, wenn es mehrere gibt. Gibt es einen Weg zum Zertifikat, fragt der Assistent nicht nach Zertifikaten.
- **Keine Warnung vor der ersten Eingabe.** Ein leeres Formular ist nicht falsch ausgefüllt.
- **Ein leerer Abschnitt entfällt**, wenn dort nichts erwartet wird.
- **Kein Schein, keine Verläufe, keine Jubel-Animation.** Auch der Abschluss eines Assistenten
  ist dieselbe Karte mit denselben Knöpfen wie jeder Schritt davor.

## Flüssig

- **Ein Platzhalter hat die Form dessen, was kommt** (`components/Skeleton.tsx`): `SkeletonTable`,
  `SkeletonTargets`, `SkeletonKpis`, `SkeletonChart`, `SkeletonForm`, `SkeletonRows`. Was ohne Daten
  schon feststeht (Titel, Reiter, Filter), steht sofort echt da, und der Platz eines Knopfs, der erst
  mit den Daten kommt, ist freigehalten (`SkeletonButton`). Nichts springt beim Eintreffen. Ein
  Ladekreis steht nur in einem Knopf, der gerade arbeitet.
- **Kein Muster ohne Ende.** Eine Bewegung, die nie aufhört, lässt den Browser auf jeder Seite
  ununterbrochen zeichnen. Was läuft (ein Vorgang, ein Platzhalter), darf sich bewegen, solange es
  läuft. Ein Zustand bewegt sich höchstens beim Erscheinen. Bewegt werden `transform` und `opacity`.
- **Daten kommen vor dem Klick.** `apiFetch` merkt sich, was eine Seite beim Öffnen liest, und holt
  es, sobald jemand auf ihren Link zeigt (`ui/tool/warmRequests.ts`). Beim Neuladen fragt schon das HTML
  dasselbe ab, bevor das Programm da ist. Eine neue Seite braucht dafür nichts.
- **Seiten auch.** Jede ist dynamisch (das Layout liest Cookies), und davon holt Next von selbst nichts
  vorab. `ToolShell` lädt die Seiten der Leiste nach dem Öffnen und jede beim Zeigen auf ihren Link.
  Links kommen aus `@/ui/tool/Link`, nicht aus `next/link`: dessen Vorladen fragt je Link zweimal und bekommt nichts.
  Eine Seite holt ihre Daten deshalb im Browser und nicht auf dem Server: was der Server mitgäbe, wäre alt.
- **Ein Lauf wird einmal abgefragt**, von seiner Karte. Seiten hören zu (`subscribeRunFinished`,
  `subscribeRunUpdates`). Was `usePolling` aufruft, gibt sein Versprechen zurück, dann stapelt sich nichts.
- **Schweres lädt nach.** Diagramme (`TimeSeriesChart`) und das englische Wörterbuch kommen erst,
  wenn sie gebraucht werden. Was sonst groß ist und nicht jede Seite braucht, ebenso. Nicht mit
  `next/dynamic`: React lässt dessen Platzhalter mindestens 300 ms stehen. Mehrere Diagramme zeichnen
  sich nacheinander, sonst hält das Öffnen der Seite an.
- **Kein `title` an einem Element.** Der Tooltip des Browsers sieht überall anders aus und kommt spät.
  `data-tooltip` zeigt den eigenen, mit `data-tooltip-cut` nur bei abgeschnittenem Text.
- **Gleiche Teile, ein Baustein:** ein Fenster mit Formular ist `FormDialog`, eine Zeile mit Schalter
  `SwitchRow`, der Knopf am Ende eines Formulars `SaveButton`, „Ihr Passwort“ `OwnPasswordField`, die
  Einstellungen von Strix liest und ändert `useSettings`.
- **Lesen, was zusammengehört, gleichzeitig.** Zwei unabhängige `await` nacheinander sind doppelte Wartezeit.
