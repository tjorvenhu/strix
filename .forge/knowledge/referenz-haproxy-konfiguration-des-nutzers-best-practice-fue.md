---
title: "Referenz-HAProxy-Konfiguration und was Strix bewusst anders macht (base-config.ts, Healthcheck, X-Real-IP, erlaubte IPs)"
summary: "Eine produktiv bewährte haproxy.cfg ist die Vorgabe für die Standardwerte von Strix. Tabelle der bewussten Abweichungen mit Grund, warum es keine Admin-IPs mehr gibt, und die Fälle, die als Vorbild gelten. Vor Änderungen an base-config.ts, config.ts oder dem Import lesen."
tags: ["haproxy","konvention","reverse-proxy","referenz","entscheidung"]
updated: "2026-12-23T15:33:23.085Z"
---

# Referenz-Konfiguration

Entscheidung des Nutzers (November 2026): eine produktiv betriebene, ausgearbeitete haproxy.cfg ist die Vorgabe für die Standardwerte von Strix. Seit Dezember 2026 geht Strix an einigen Stellen darüber hinaus, nach heutigem Stand der Empfehlungen. Weicht Strix für einen Fall ab, der hier vorkommt, steht es in der Tabelle, oder es ist ein Fehler.

**Datenschutz:** `.forge/` liegt im öffentlichen Git. Nie die echte Datei, ihre Domains, IPs oder Servernamen hier einfügen.

## Was Strix bewusst anders macht

| Zeile | Referenz | Strix | Grund |
|---|---|---|---|
| `daemon` | vorhanden | fehlt | Im Container läuft HAProxy im Vordergrund. |
| `log stdout format …` | `short` | `raw` | `lib/haproxy-log.ts` setzt den Kopf selbst, `short` brächte `<PRI>` vor jede Zeile. |
| `default-server init-addr last,libc,none` | fehlt | in `defaults` | Sonst startet HAProxy nicht, wenn ein einziger Zielname nicht auflösbar ist, und alle Ziele fehlen. `unresolved.ts` lädt neu, sobald der Name wieder da ist. Kein `resolvers`: der kennt `/etc/hosts` nicht. |
| `timeout tunnel 1h`, `timeout client-fin 30s` | nur je Backend bzw. fehlt | in `defaults` | WebSockets trennt HAProxy sonst nach 50 s Stille. |
| `hard-stop-after 1h` | fehlt | in `global` | Strix lädt bei jeder Änderung neu, ein offener WebSocket hielte jeden alten Prozess am Leben. |
| `setcap cap_net_bind_service` | fehlt | in `global` | Im Host-Netz reißt sonst jedes Neuladen die HTTP/3-Verbindungen ab. Einzelheiten im Eintrag „HTTP/3 reißt beim Neuladen von HAProxy ab“. |
| `option redispatch` | fehlt | in `defaults` | Bei Ausfall eines Servers geht die Anfrage an den nächsten. |
| `prefer-client-ciphers` | fehlt | in `ssl-default-bind-options` | Alle angebotenen Verfahren sind stark, das schnellste kennt der Client. |
| `http-check expect status` | `200-399` | `200-499` | 401, 403 und 404 heißen: das Ziel lebt. Eine Anwendung mit Anmeldung auf `/` bekam sonst 503. Die alte Zeile wird weiter gelesen und beim nächsten Speichern ersetzt. |
| `X-Real-IP %[src]` | fehlt | globale HTTPS-Zeilen | Siehe unten. |
| `del-header Forwarded`, `del-header Proxy` | fehlt | globale HTTPS-Zeilen | Kämen sonst ungeprüft vom Aufrufer an. |
| `acl admin_ips src …` | eine Liste für alle | `acl allow_<id> src …` je Ziel | Siehe unten. |

`pnpm haproxy:verify-config` prüft die Grundkonfiguration samt jedem Zusatz gegen HAProxy 2.8, 3.0 und die mitgelieferte Fassung, Warnungen zählen als Fehler. Jede neue Zeile braucht eine Begründung in `HINTS` (`base-config-diff.ts`) und steht in `docs/reverse-proxy.md`, „Warum die Grundkonfiguration so aussieht".

**Neue Vorgaben erreichen bestehende Installationen nicht von selbst.** Zeilen in `global` und `defaults` bietet der Abgleich der Grundkonfiguration an. Zeilen unter `# Globale HTTPS-Settings` schlägt er nie vor (`managedIndexes`): die trägt jeder selbst ein.

## Keine Admin-IPs mehr

Entscheidung des Nutzers (23.12.2026): keine zentrale Liste, die erlaubten Adressen stehen an jedem Ziel einzeln (`allowedIps`). Nicht wieder eine gemeinsame Liste einführen, auch nicht als Ausnahme für Länder- oder Ratensperre.

Umstieg alter Dateien: der Parser liest die alte Form, als stünden die Adressen am Ziel, und `settleAdminIps` (in `stageAndCheck`, hinter `syncShield`) schreibt die Datei beim ersten Vorgang um. Die Ausnahme in den Schutzregeln wird zu `freeIps` (`parseShield`). Im Zugriffsschutz bleibt sie, bis jemand ihn speichert (`formerExempt`): nur dort prüft `lockoutReason`, ob sich jemand aussperrt. Muster für künftige Formatwechsel: alte Form lesen können, beim nächsten Vorgang umschreiben, nie beim Start.

## X-Real-IP

HAProxy setzt die Kopfzeile nie von selbst und reicht eine vom Client unverändert durch. Ein Ziel, das sie liest (Vorgabe bei Vaultwarden), glaubt dann dem Aufrufer. Mit `set-header` kommt genau eine mit `src` an, auch wenn der Client zwei schickt (gemessen mit 2.4 bis lts). Je Ziel geht das nicht über die Maske: Kopfzeilen eines Ziels sind fester Text, `%[src]` würde zu `%%[src]` (`readHeaderLine`). Strix selbst liest `X-Real-IP` nie.

## Fälle, die als Vorbild gelten

- **Healthcheck:** `option httpchk`, `http-check send meth GET uri / ver HTTP/1.1 hdr Host <hauptdomain>`, dann `server … check`. Wildcard- und Sammeldienste ohne `check`.
- **Sperre auf Adressen:** `http-request deny deny_status 403 if host_<id> !allow_<id>`. Nur einzelne Domains gesperrt: eigene ACL `lock_<id>` mit genau diesen Domains.
- **Wildcards:** `acl host_<id> hdr(host),lower -m end -i .<basis>` (führender Punkt).
- **Pfad-Regeln:** eigene Backends `<id>_<regel>`, `acl path_<id>_<regel> path_beg …`, ihre `use_backend` vor dem des Dienstes, Pfad-Backends mit `check` ohne `option httpchk`.
- **Weiterleitung:** Backend nur mit `http-request redirect location <url> code 302`.
- **Passwortsperre:** die Zeilen aus `passwordLockRules` (`config.ts`), Zähler im Backend, Drosselung mit 429 nach mehr als 10 POST in 10 Minuten.
- **Gruppen:** `# BEGIN AUTO <GRUPPE> SERVICES` und `… BACKENDS`, je Eintrag `# AUTO: <id>`.
