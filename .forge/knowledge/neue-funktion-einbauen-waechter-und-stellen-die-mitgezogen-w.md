---
title: "Neue Funktion einbauen: Wächter und Stellen, die mitgezogen werden müssen (Protokoll, Mails, Sperre, Abgleich, Health)"
summary: "Welche Tabellen, Tests und Listen eine neue Handlung, Mail, Einstellung, Prüfung, Schutzregel oder ein neuer Ordner unter /etc/haproxy mit anfassen muss, und was bei parallelen Worktrees auffiel."
tags: ["konvention","stolperfalle","tests","entwicklung"]
updated: "2026-12-22T16:16:53.112Z"
---

# Neue Funktion einbauen: was mitgezogen werden muss

- **Neue `AuditAction` (`lib/audit.ts`)**: Zeile in `AUDIT_ACTIONS` (`lib/audit-log/labels.ts`) und Übersetzung. Ein neuer Bereich kommt in `AUDIT_AREAS`, `AUDIT_AREA_LABELS` und `SYNCED_AREAS` (`lib/sync/kick.ts`).
- **Neue Benachrichtigung**: Typ in `NOTIFICATION_EVENT_TYPES` (`lib/types.ts`), Variante in `lib/notifications/events.ts`, Mail in `mails.ts`, kurzer Text und Dringlichkeit in `channel-message.ts`, Beispiele in `tests/notifications/mails.test.ts` und `channel-format.test.ts`. `mails.test.ts` greift per Index auf `SAMPLES` zu: neue Beispiele hinten anfügen, nie davor.
- **Kanäle (Slack, Webhook, …)**: die Adresse ist das Geheimnis. Fehlermeldungen von Node nennen den Host, deshalb nie `err.message` weitergeben (`channel-transport.ts` übersetzt über den Code). Der Zustand in `notification_state` darf kein Feld `lastSentAt` tragen, sonst räumt `pruneStates` ihn weg.
- **Neuer Schreibweg am Proxy**: über `withProxyLock`. Ein Test, der eine Funktion dahinter direkt ruft, braucht `vi.mock('@/lib/sync/role', () => ({ assertProxyWritable: async () => undefined, isReplica: async () => false }))`, sonst läuft er ohne Datenbank in die 5-Sekunden-Frist.
- **Neue Route unter `/api/internal`**: Zeile je Methode in `ROUTES` (`lib/service-access.ts`), sonst ist sie nur für Keys mit „Alles“ offen, und schreibende Handler in `idempotent(…)` (`lib/idempotency.ts`). Neues MCP-Werkzeug: `area: 'proxy'`, wenn es zu einem Ziel gehört. Tests: `tests/security/service-access.test.ts`, `idempotency.test.ts`, `tests/mcp/route.test.ts`.
- **Neues Feld an einem Ziel**: auch in `mergeServicePatch` (`lib/haproxy/patch.ts`), sonst setzt ein `PATCH` über die API es zurück. `tests/haproxy/patch.test.ts` fällt dann auf.
- **Wer `bind`-Zeilen liest oder schreibt**, rechnet mit den gemeinten Ports (`inRealPorts`, `fromTrialPorts` in `lib/haproxy/trial-ports.ts`): HAProxy kann zur Probe auf anderen lauschen.
- **Neue Einstellung**: soll sie auf beiden Knoten gelten, in `SYNCED_SETTINGS` (`lib/sync/data.ts`) eintragen.
- **Neuer Ordner unter `/etc/haproxy`**: schreibt ihn jeder Knoten selbst, gehört er in `EXCLUDED` (`lib/sync/bundle.ts`). Der Name ist danach eine feste Kennung.
- **Neue Regel, die Besucher fälschlich aussperren kann**: an den Schalter „Experimentelle Funktionen" hängen (`lib/haproxy/experimental.ts`), `ExperimentalBadge` daran. Wer `shieldLines` ändert, muss die alte Fassung weiter erkennen (`parseShield`), sonst gilt der Block jeder bestehenden Installation als von Hand geändert. Prüfen mit `pnpm haproxy:verify-shield`.
- **Etwas, das ausfallen kann**: eine Prüfung in `judge` (`lib/system/health.ts`, Eingabe über `HealthExtras`), eine Metrik in `lib/system/metrics.ts`, gelesen in `lib/system/monitoring.ts`, Zeile in `docs/strix-api.md` („Überwachung"). Diese Namen bleiben für immer.
- **Englisches Wörterbuch**: ein Schlüssel steht in genau einer Datei, vorher nach dem deutschen Text suchen. Kurze Wörter sind oft schon mit anderer Bedeutung belegt („Weiterleitung" = Redirect). `pnpm vitest run tests/i18n` listet fehlende und ungenutzte Schlüssel, `pnpm i18n:prune` entfernt die ungenutzten.
- **Eigenes Stylesheet einer Seite**: in `PAGE_CSS` (`tests/ui/css-classes.test.ts`) eintragen.

## Parallele Agenten in Worktrees

- Rote Tests, die nicht von einem selbst stammen, erst auf dem Zweig des Hauptordners suchen (`git log HEAD..<zweig>`): oft sind sie dort schon behoben. Dann mergen statt doppelt reparieren.
- Worktrees unter `.claude/worktrees/` liegen im Projektordner: solange dort geschrieben wird, lädt der Dev-Server jede Seite ständig neu. Vorschau erst nach dem Zusammenführen, Worktrees danach entfernen.
- Konflikte entstehen an denselben Stellen (`lib/audit.ts`, `lib/types.ts`, `lib/scheduler.ts`, `lib/i18n/en/*`, `components/Sidebar.tsx`, `Dockerfile`, `package.json`, docs, CLAUDE.md). Fast immer gilt „beide behalten".
- Die Ports 55441 bis 55445 lassen sich unter Windows teils nicht binden (reserviert), ein Test-Postgres geht auf 127.0.0.1:25442 oder 15444.
- `next dev` in einem Worktree legt dort eine `AGENTS.md` an: nicht committen.
