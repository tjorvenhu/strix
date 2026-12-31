---
title: "HAProxy zur Laufzeit und Bedingungen: Map tauschen, Master-Socket, parse_acl_cond (OR, Klammern), unauflösbare Namen"
summary: "Was bei Captive Portal, eigenen Zeilen, OIDC und Abgleich an HAProxy und Next.js erst beim echten Prüfen auffiel. Vor Änderungen an portal*, custom-lines, stats-socket, Abgleich-Tests und an der CSP einer Route lesen."
tags: ["haproxy","stolperfalle","tests","entscheidung"]
updated: "2026-12-31T14:59:27.659Z"
---

# HAProxy zur Laufzeit, Bedingungen, Anmeldung

## Listen zur Laufzeit
- **Map-Dateien statt stick-table** für alles, was ein Ende hat und ein Neuladen überleben soll (Freischaltungen, Benutzer in Kopfzeilen): eine Tabelle ist nach dem Neuladen leer. Das Ende steht als Unix-Zeit im Wert, HAProxy vergleicht selbst mit `date`.
- Tauschen in einem Zug: `prepare map`, `add map @v … <<`, `commit map @v` (`replaceMap` in `lib/haproxy/stats-socket.ts`). HAProxy liest höchstens 16 KB je Kommando.
- **Was wegfiel, mit dem vergleichen, was der Prozess zuletzt bekam, nie mit der Datei.** Der Vorgang schreibt die Datei schon vor der Prüfung neu, danach ist kein Unterschied mehr zu sehen, und Verbindungen blieben offen.
- **Der Master-Socket schließt nach einer Antwort nicht.** `;quit` anhängen, sonst wartet jede Frage bis zum Zeitlimit. Alte Prozesse nach einem Neuladen erreicht man nur darüber (`@!<pid> …`).

## Bedingungen zerlegen (`custom-lines.ts`)
Strix setzt den Host vor jede Alternative. Eine übersehene Alternative gilt für ALLE Ziele und hebt fremde Sperren auf. HAProxy (`parse_acl_cond`) liest: `or` in jeder Schreibweise, beliebig viele `!` davor (`!||` trennt auch), `{` endet am ersten `}`, geschachtelt wird nichts, Anführungszeichen und `\x7c` verschwinden vorher. Genau so zerlegen, nicht „vernünftiger“.

Kommentare, die wie Überschriften von Strix aussehen (`# Schutzregeln`), ablehnen: `blockRange` hielte sie für den eigenen Block, der nächste Vorgang löscht, was darunter steht. Eine neue Überschrift gehört in `OWN_COMMENTS`.

## Rumpf einer Anfrage
Kommt für eine Liste Text (`"allowedSources": "10.0.0.1"`), nie still als leer lesen: bei einer Sperre heißt leer „offen für alle“. Dafür `asList` (`blocks.ts`).

## Prüfen
- `haproxy -c` braucht rund 8 s je Name, der sich nicht auflösen lässt. Beim Abgleich zweier Knoten in Docker brauchen beide Netze dieselben Aliase für die Ziele, sonst hängt der Lauf minutenlang auf „läuft“.
- Mit `network_mode: service:strix` verliert der HAProxy-Container nach jedem Neustart von Strix sein Netz (überall 000). Im Betrieb (Host-Netz) gibt es das nicht: HAProxy mit neu starten.
- Zwei Fassungen prüfen: `docker compose` mit dem veröffentlichten Abbild, Ziele anlegen, Abbild tauschen, `haproxy.cfg` vergleichen. Zurück auf die alte zeigt sie unbekannte Ziele nur zum Lesen.
- Die Anmeldebremse liegt in `/data/rate-limit.json` und überlebt einen Neustart. Sitzung wiederverwenden.

## Next.js und Anmeldung
- Kopfzeilen, die eine Route setzt, verlieren gegen `headers()` in `next.config.ts`. Eine eigene CSP für eine Route gehört dorthin.
- Nach der Rückkehr von einem Anbieter schickt der Browser `SameSite=Strict`-Cookies nicht mit. Mit einer eigenen Seite (`meta refresh`) weitergehen statt mit 303.
- `lib/haproxy/provision.ts` darf Better-Auth nicht laden, auch nicht über Umwege.
- Neue Konten über OIDC nur mit bestätigter Adresse: Ziele bekommen sie als `Remote-User`. In Keycloak ist `emailVerified` bei von Hand angelegten Benutzern aus.
