---
title: "Strix lokal ansehen: echter Stack oder Dev-Server, Testkonto, Testdaten, TOTP, Assistent, bekannte rote Tests"
summary: "Wann der echte Stack (docker-compose.dev.yml) und wann der Dev-Server reicht, wie man ohne Passwort, HAProxy, psql oder Handy an Konto, Ziele, Statistik, Assistent und zweiten Faktor kommt, und welche Tests unter Windows und macOS immer scheitern."
tags: ["dev-umgebung","vorschau","tests","ablauf","stolperfalle"]
updated: "2026-12-22T16:15:59.330Z"
---

# Strix lokal ansehen

Der Dev-Server reicht für alles, was nur die Datenbank braucht. Sobald Ziele, Zertifikate oder Läufe zu sehen sein sollen, den echten Stack nehmen: `/etc/haproxy` ist fest verdrahtet, ohne HAProxy zeigen diese Seiten nur den Fehlerzustand.

## Echter Stack (Docker Desktop)

1. `docker compose -f docker-compose.dev.yml up -d --build strix`, danach IMMER `… up -d --force-recreate haproxy`: HAProxy teilt sich das Netz des neu angelegten Containers und hängt sonst am alten. Oberfläche auf 7080, HAProxy auf 8080 und 8443. `scripts/verify/compose.yml` belegt dieselben Ports: nie beide zugleich.
2. Ziele: ein Skript mit `renderBaseConfig`, `addScope`, `addService` unter `scripts/` (nicht committen), mit `pnpm exec tsx` laufen lassen, die Datei per `docker cp` nach `/etc/haproxy/haproxy.cfg`, ein selbst signiertes `*.example.test` nach `/etc/haproxy/certs/`, dann `strix-reload` im Container. Aufruf: `curl -sk --resolve shop.example.test:8443:127.0.0.1 https://shop.example.test:8443/`.
3. Datenbank: `docker exec strix-dev-postgres psql -U strix -d strix`.
4. Git Bash: `MSYS_NO_PATHCONV=1` für Container-Pfade, dann aber kein `-o /dev/null` bei curl. Das Abbild `haproxy` liest ohne `-f` unter `/usr/local/etc/haproxy`.
5. Die Vorschau teilt Cookies zwischen `localhost:3000` und `localhost:7080` (auch `strix-theme`).

## Dev-Server

- Ohne Datenbank wartet er 60 s auf den Socket `/var/run/postgresql` und beendet sich. Erst `dev_control database start`, dann den Dev-Server neu starten. Die URL aus der Antwort von `dev_control` nehmen: der Port kann ein anderer sein als vorher in `dev_environment`. Ein Worktree hat einen eigenen Port (nicht 3000).
- Neue Collection in `COLLECTIONS` (`lib/types.ts`): die Tabelle entsteht beim Start, also neu starten. Ebenso nach `pnpm build` im selben Ordner („… is not a function").
- Kein `psql` unter Windows: ein kleines Node-Skript außerhalb des Repos, das `postgres` über `createRequire('<worktree>/package.json')` lädt. Jede Collection ist eine Tabelle `(id, created_at, updated_at, data jsonb)`, die Zeitstempel haben keine Vorgabe.

## Konto ohne Passwort

Ein Wegwerf-Konto in die Datenbank schreiben: `auth_users` (`id, name, email, email_verified`) und `auth_accounts` (`provider_id = 'credential'`, `account_id = user_id`, `password` aus `hashPassword` in `bin/admin-password.mjs`). Danach die Zeile in `auth_users` löschen, die anderen gehen mit. `strix-admin reset-password` dafür nicht nehmen: es beendet die Sitzungen des echten Testkontos.

Die Sperre nach fünf Anmeldungen in 15 Minuten zählt auch gelungene: `rate-limit.json` im Datenordner löschen und neu starten.

## Zweiter Faktor ohne Handy

`two_factor.data.secret` ist AES-GCM (`iv:tag:daten`, hex), der Schlüssel `sha256(encryptionKey)` (`lib/crypto.ts`), `encryptionKey` steht im Dev-Server in `.data/secrets.json`. Entschlüsseln, dann `new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }).generate()`. Wiederherstellungscodes stehen nur einmal im Dialog (Screenshot), in der Datenbank nur als HMAC. Altbestand ohne Codes: `update two_factor set data = data - 'recoveryCodes' - 'recoveryCodesCreatedAt'`.

## Assistent (`/setup`)

- Schritte springen über `/setup?schritt=<step>` (nur schon erreichte). Welche es gibt, sagt `setupPath` (`lib/setup/rules.ts`).
- Stand setzen: Tabelle `setup_state`, Zeile `main`, `data` nach `SetupState` (`lib/types.ts`). Von vorn: `data || '{"exposure":null,"dns":"pending","certificates":"pending","address":"pending","execution":null}'`. Erfolgsansicht: `address` und `certificates` auf `"set"`, `domain` gesetzt, `execution` mit `running:false` und allen `stages[].status = "ok"`.
- Ein Dialog im Assistenten muss per `createPortal` an `document.body`: die Karte trägt eine `transform`-Animation, `position: fixed` wäre an sie gebunden.

## Seiten ohne HAProxy: Wegwerf-Seite

Eine Client-Seite unter `app/(app)/` anlegen (nie committen), darin die echte Seite oder Komponente rendern und auf Modulebene `window.fetch` umhängen (`{ success: true, data: … }`, auch für POST und DELETE). `apiFetch` geht darüber, Toasts und `useConfirm` laufen echt durch. Die reinen Module (`lib/haproxy/config.ts`, `base-config-diff.ts`, `certs.ts`) laufen auch im Browser und rechnen die Antwort.

## Statistik und Log

- Die Statistik liest nur `haproxy_metrics`: je Minute eine Runde, alle Zeilen mit **demselben** `collectedAt`, `serverId: 'local'`, `kind` `frontend` oder `backend`, Werte als Differenz zur vorigen Runde. Eine zweite Runde in derselben Minute verdoppelt die Raten. Ist die letzte älter als drei Minuten, zeigen die Kacheln absichtlich Striche.
- Sekundenwerte kommen vom Stats-Socket und fehlen im Dev-Server immer.
- `startLogFollower()` läuft nur unter Linux. Für die Log-Tabelle `HAPROXY_LOG_FILE` kurz auf eine Datei umbiegen (Zeilen `2026-11-25T08:00:00Z haproxy: <text>`).

## Vorschau-Werkzeuge

- `button:text-is(...)` ist ungültig, genau trifft `xpath=//button[normalize-space(.)='Übernehmen']`.
- Seiten der App scrollen innen: `fullPage` zeigt nicht mehr, dafür `height: 2000`. Eine andere `height` lädt die Seite neu, ein offener Dialog ist dann weg.
- React Strict Mode führt Effekte doppelt aus: ein Merker („schon gescrollt") darf erst im Timeout gesetzt werden, sonst räumt das zweite Rendern den Timer weg.

## Tests, die lokal rot sind

- Windows: zwei Fälle `registerAccountScript` in `tests/acme-server.test.ts` (ein Pfad `C:\…` in `. "$0"`). Tests aus Git Bash starten, sonst fehlt die Bash.
- macOS: Tests, die GNU-Werkzeuge brauchen (`tests/backup/*`, `tests/docker/put-file.test.ts`, `tests/haproxy/prune.test.ts`: `head -n -N`, GNU-tar).
- Tests mit tar, gpg oder Bash laufen neben einem Docker-Build in die 5-Sekunden-Frist: nacheinander.
