---
title: "Neuer Schreibweg an haproxy.cfg und neue HaproxyAction: withConfigOrigin, Listen, Tests mit nachgebauter Maschine"
summary: "Was ein neuer Schreibweg an haproxy.cfg für die Fassungen setzen muss, welche Listen eine neue HaproxyAction braucht (auch die, die der Typecheck nicht findet) und wie man Läufe ohne HAProxy gegen Postgres testet."
tags: ["haproxy","konvention","stolperfalle","tests"]
updated: "2026-12-29T19:56:21.157Z"
---

# Neuer Schreibweg, neue Art von Lauf

Aufbau und Regeln stehen in `docs/reverse-proxy.md`, „Fassungen der Konfiguration". Hier nur, was man leicht übersieht.

## Neuer Schreibweg an haproxy.cfg

- `installAndReload` (`lib/haproxy/provision.ts`) hält den Stand vor und nach dem Schreiben fest. Wer geschrieben hat, kommt über `withConfigOrigin` (`config-version-store.ts`, AsyncLocalStorage). Läufe über `startHaproxyRun` haben es. **Wer ohne Lauf schreibt**, muss selbst einwickeln, sonst steht „Fassung nicht gespeichert" in den Schritten.
- Ein neues Geheimnis in der Datei (Header, Token, Schlüssel) braucht ein Muster samt Test in `lib/haproxy/config-secrets.ts`: der Unterschied geht auch an API und MCP.
- Ein neuer Ordner unter `/etc/haproxy`, den der Vorgang vor `haproxy -c` selbst füllt (`prepareConfig` in `provision.ts`, von `stageAndCheck` aufgerufen), gehört in `WRITTEN_BY_RUN` (`config-version-check.ts`), sonst lehnt das Zurückholen zu Unrecht ab.
- Neue oder geänderte Zeilen gegen echtes HAProxy prüfen: `pnpm haproxy:verify-config`, dort zählt eine Warnung als Fehler. Einen neuen Zusatz der Oberfläche in das Skript aufnehmen.

## Neue `HaproxyAction`

Der Typecheck findet die `Record<HaproxyAction, …>`: `AUDIT_ACTIONS` in `runner.ts`, `ACTION_LABELS` in `app/(app)/dashboard/page.tsx` und `components/reverse-proxy/runLabels.ts`, `RUN_ACTION_LABELS` in `lib/notifications/mails.ts`.

**Er findet nicht:** `ACTIONS` in `app/api/haproxy/runs/route.ts`, `RUN_ACTIONS` in `lib/haproxy/api-actions.ts` (fehlt sie, zeigt der Filter ungefiltert alles), `haproxyPhases` in `components/runPhases.ts`, den Typ `Run` in `docs/reverse-proxy-api.md`.

## Testen

- `tests/haproxy/config-versions.test.ts` fährt echte Läufe: `lib/ssh` ist eine nachgebaute Maschine im Speicher, die Datenbank ein echtes Postgres (`TEST_DATABASE_URL`). Gutes Muster für andere Läufe.
- Das Kommando, das die Konfiguration schreibt, enthält ihren ganzen Text. Ein `command.includes('/etc/haproxy/…')` in der Nachbildung trifft deshalb auch das Schreiben: immer am Anfang des Kommandos prüfen.
