---
title: "Eigenheiten von gpg, HAProxy (SNI, Proben über HTTP/2 und 3), BIND, Pebble und Node BlockList"
summary: "Was an fremden Werkzeugen erst gegen echte Container auffiel: gpg ohne Agent, verifyhost ab HAProxy 3.3, curl und HTTP/3, BlockList mit IPv4 und IPv6. Vor Änderungen an lib/backup, lib/dns, HTTPS zum Ziel und Prüfskripten lesen."
tags: ["stolperfalle","docker","haproxy","acme","tests"]
updated: "2026-12-22T18:15:55.263Z"
---

# Eigenheiten fremder Werkzeuge

## gpg (verschlüsselte Sicherung, `lib/backup/`)

- Im Abbild liegt nur `gpg`, ohne gpg-agent. `--symmetric` und `--decrypt` gehen dann nur mit `--passphrase-file` oder `--passphrase-fd`, `--batch --pinentry-mode loopback` und einem beschreibbaren `--homedir`. Fehlt der Ordner, endet gpg mit Exit 2, obwohl die Datei geschrieben ist.
- `localExec` (`lib/ssh.ts`) gibt das Kommando als Argument an `bash -c`: ein Heredoc aus `withStdin` steht samt Inhalt in `ps`. Für den Sicherungsschlüssel deshalb eine Datei (600).
- Ein verändertes Archiv schreibt gpg erst heraus und meldet den Fehler am Ende. In eine `.part`-Datei entschlüsseln und erst nach `DECRYPTION_OKAY` und Exit 0 umbenennen, nie `gpg | tar`. Ein falscher Schlüssel ist `BAD_PASSPHRASE` im `--status-fd`.
- Unter Git Bash braucht gpg Pfade als `/c/…`.
- Mit `pipefail` beendet ein `grep` ohne Treffer das Skript: `{ grep … || true; }`.

## HAProxy

- Gegen welchen Namen das Zertifikat des Ziels geprüft wird, bestimmt der SNI. `verifyhost` allein prüft bis 3.2 gegen den Namen, ab 3.3 nicht mehr. Strix schreibt deshalb nur SNI und `check-sni`. Mit falschem `check-sni` nimmt HAProxy das Ziel aus dem Betrieb.
- `X509Certificate.ca` von Node ist `false` für selbst signierte Roots der Fassung 1, `isVersion1` (`lib/haproxy/backend-ca.ts`) liest die Fassung aus dem DER.
- `BackendTls` enthält den Template-Typ `ca:${string}`: ein `Record<BackendTls, …>` kompiliert, liefert für `ca:x` aber `undefined`. Für Beschriftungen `backendTlsKind()`.
- Master-Socket unter Docker Desktop: `-S 0.0.0.0:9999` über TCP und `--tmpfs /run/haproxy`, ein eingebundener Windows- oder Mac-Ordner trägt keinen Unix-Socket.
- Echte Kommandos aus `provision.ts` prüfen: `@/lib/ssh` so mocken, dass `sshExec` per `docker exec -i <box> bash -c <command>` in einen HAProxy-Container geht (`-u root`, `--entrypoint sleep`, Stub für `strix-reload`).

## Proben über HTTP/2 und HTTP/3

- curl mit HTTP/3 gibt es fertig in `debian:trixie-slim`. `curlimages/curl` und Alpine haben keins, curl aus Git Bash kann nicht einmal HTTP/2.
- Jede Probe prüft `%{http_version}`: sonst weicht curl still auf eine ältere Fassung aus, und der Test sagt nichts.
- Was ein Sample-Fetch über HTTP/2 liefert (`url` trägt dort Schema und Host, `pathq` nicht): `bind :8080 proto h2` mit `http-request return … lf-string "%[url] %[pathq]"`, Anfrage mit `curl --http2-prior-knowledge`.
- Gegenprobe: den Fehler kurz wieder einbauen, das Prüfskript muss rot werden.

## Node `BlockList`

`check()` prüft eine IPv4-Adresse auch in der Form `::ffff:…` gegen die IPv6-Netze derselben Liste. Mit `::/8` darin trifft jede IPv4-Adresse. Deshalb je eine Liste für IPv4 und IPv6 (`lib/haproxy/blocklists.ts`).

## DNS-01 über eigene Nameserver (`lib/acme/dns-challenge.ts`)

- Strix setzt den TXT-Eintrag über `lib/dns/` und fragt die Nameserver der Zone selbst, höchstens fünf Minuten. Öffentliche Auflöser sehen eine interne Zone nicht.
- Gegen eine echte Infoblox-Appliance ist nichts davon geprüft.
- Eigene CA einer Appliance oder eines ACME-Servers liegt unter `/root/.acme.sh/strix-trust/`.

## BIND und Pebble unter Docker Desktop

- BIND: Zonendateien mit `docker cp` hineinlegen und `chown`, ein eingebundener Ordner ist für das Journal nicht beschreibbar.
- Pebble: das Abbild hat keine Shell (`docker cp` statt `exec cat`). `PEBBLE_AUTHZREUSE=0` setzen, sonst überspringt die Erneuerung die Challenge.
- OpenSSL in Git Bash: `-subj "/CN=…"` braucht `MSYS_NO_PATHCONV=1` und dann relative Pfade.
