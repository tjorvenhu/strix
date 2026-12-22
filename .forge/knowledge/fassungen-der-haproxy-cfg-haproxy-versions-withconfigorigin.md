---
title: "Fassungen der haproxy.cfg (haproxy_versions, withConfigOrigin, maskSecrets) und neue Art von Lauf einbauen"
summary: "Was ein neuer Schreibweg an haproxy.cfg für die Fassungen setzen muss, welche Listen eine neue HaproxyAction braucht und wie man Läufe mit nachgebauter Maschine gegen Postgres testet."
tags: ["haproxy","konvention","stolperfalle","tests"]
updated: "2026-12-22T11:24:00.105Z"
---

# Fassungen der haproxy.cfg und eine neue Art von Lauf

Aufbau und Regeln stehen in `docs/reverse-proxy.md`, „Fassungen der Konfiguration". Hier nur, was man beim Weiterbauen leicht übersieht.

## Neuer Schreibweg an haproxy.cfg

- `installAndReload` (`lib/haproxy/provision.ts`) hält den Stand vor und nach dem Schreiben fest. Wer geschrieben hat, kommt über `withConfigOrigin` (`config-version-store.ts`, AsyncLocalStorage). Läufe über `startHaproxyRun` haben es. **Wer ohne Lauf schreibt** (wie `applyBaseConfig`, `lib/sync/apply.ts`), muss selbst einwickeln, sonst steht „Fassung nicht gespeichert" in den Schritten.
- Schreibt eine Funktion ein neues Geheimnis in die Datei (Header, Token, Schlüssel), gehört ein Muster samt Test in `lib/haproxy/config-secrets.ts`: der Unterschied geht auch an API und MCP.
- Legt eine Funktion einen neuen Ordner unter `/etc/haproxy` an, den der Vorgang vor `haproxy -c` selbst füllt (`stageAndCheck`), gehört er in `WRITTEN_BY_RUN` (`config-version-check.ts`), sonst lehnt das Zurückholen zu Unrecht ab.

## Neue `HaproxyAction`: Stellen, die mitgezogen werden

Der Typecheck findet die `Record<HaproxyAction, …>`: `AUDIT_ACTIONS` in `runner.ts`, `ACTION_LABELS` in `app/(app)/dashboard/page.tsx` und `logs/RunsView.tsx` (dort auch Icons), `RUN_ACTION_LABELS` in `lib/notifications/mails.ts`. **Er findet nicht:** `ACTIONS` in `app/api/haproxy/runs/route.ts`, `RUN_ACTIONS` in `lib/haproxy/api-actions.ts` (fehlt sie, zeigt der Filter ungefiltert alles), `haproxyPhases` in `components/runPhases.ts`, `APP_SYNC_ACTIONS` in `runner.ts` (wenn sich Ziele ändern), den Typ `Run` in `docs/reverse-proxy-api.md`.

## Testen

- `tests/haproxy/config-versions.test.ts` fährt echte Läufe: `lib/ssh` ist eine nachgebaute Maschine im Speicher, die Datenbank ein echtes Postgres (`TEST_DATABASE_URL`, die FORGE-Testdatenbank geht). Gutes Muster für andere Läufe.
- Stolperfalle dabei: das Kommando, das die Konfiguration schreibt, enthält ihren ganzen Text. Ein `command.includes('/etc/haproxy/hapm-lock')` in der Nachbildung trifft deshalb auch das Schreiben. Immer am Anfang des Kommandos prüfen.
