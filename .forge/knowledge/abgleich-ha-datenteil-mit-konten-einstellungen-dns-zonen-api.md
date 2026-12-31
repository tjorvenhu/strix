---
title: "Abgleich (HA): Datenteil mit Konten, Einstellungen, DNS-Zonen, API-Keys. Stolperfallen und Tests"
summary: "Was beim Bau des Datenteils zwischen zwei Knoten auffiel: Fingerabdruck nur über Stabiles, Zeitstempel aus auth_*, Einstellungen nicht über updateSettings, Tests gegen Postgres. Vor Änderungen an lib/sync/data*.ts und lib/db/account-rows.ts lesen."
tags: ["stolperfalle","tests","architektur","konvention"]
updated: "2026-12-31T18:42:00.706Z"
---

# Abgleich: der Datenteil

Was übertragen wird, warum, und welche Datei was tut, steht in `docs/hochverfuegbarkeit.md` („Der Datenteil", „Für den, der es ändert"). Hier nur, was beim Bauen auffiel.

- **Fingerabdruck nur über Stabiles.** Was eine Anmeldung ändert (Zähler eines Passkeys, `lastTotpStep`, `lastUsedAt` eines Keys, `user_state`), gehört nicht hinein, sonst ist jede Anmeldung ein Abgleich. Geheimnisse im Klartext vergleichen: `encrypt` liefert bei jedem Aufruf ein anderes Chiffrat. Dasselbe gilt für alles, was aus einer Restdauer zurückgerechnet wird: das schwankt je Aufruf.
- **Eine Quelle, die nicht immer lesbar ist,** bekommt einen eigenen Fingerabdruck, der im Paket fehlen darf (`null` = „dort bleibt, was ist"). Sonst löscht ein Lesefehler auf dem Hauptknoten den Stand auf dem Folgeknoten.
- **Zeitstempel aus `auth_*` als Text lesen** (`to_char(... at time zone 'UTC', ...)`), wie `ROW_COLUMNS` in `lib/db/sql.ts`: Drizzle stellt an der geteilten Verbindung um, wie `timestamptz` ankommt. In postgres.js gehen `where id = any(${liste})` (auch leer) und `db.unsafe('…')` als Fragment in einer Vorlage.
- **Einstellungen nicht über `updateSettings` einsetzen**: das löschte beim Wechsel der Adresse alle Passkeys, die im selben Paket kommen. `data-apply.ts` prüft mit `settingsPatch` und schreibt die Zeile direkt.
- **Zwei Knoten brauchen dieselbe Fassung des Abgleichs:** eine Änderung an Form oder Fingerabdruck hebt `SYNC_PROTOCOL`, sonst gleichen sie endlos ab. Ausnahme ist das Aussehen: ein Teil, der fehlen darf, mit eigenem Fingerabdruck (`lookFingerprint`), den ein älterer Knoten übergeht.

## Tests

- `tests/sync/data-apply.test.ts` läuft nur mit `TEST_DATABASE_URL`. Die FORGE-Testdatenbank taugt dafür, der Test legt ein eigenes Schema an und räumt es weg.
- `lib/sync/send.ts` merkt sich über die Tests hinweg, wann zuletzt nachgezogen wurde (`repaired`). `beforeEach` in `tests/sync/send.test.ts` leert das, sonst frisst ein Test dem nächsten das Stundenbudget weg.
