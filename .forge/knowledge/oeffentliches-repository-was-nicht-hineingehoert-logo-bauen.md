---
title: "Öffentliches Repository: was nicht hineingehört, Logo bauen, Veröffentlichung über GHCR"
summary: "Welche Angaben nie ins öffentliche Git dürfen (auch nicht in .forge/knowledge), woraus alle Fassungen des Logos entstehen und was ein Push auf main bei bestehenden Installationen auslöst."
tags: ["entscheidung","build","ui","veröffentlichung"]
updated: "2026-12-31T15:22:55.385Z"
---

# Öffentliches Repository, Logo, Veröffentlichung

## Was nicht ins Repository gehört (auch nicht in `.forge/knowledge`)
- Keine Namen von Vorgängerprojekten, Firmen oder Kunden, keine echten Domains, IPs, Servernamen, Mailadressen, lokalen Pfade mit Benutzernamen. Beispiele: `example.org`, `10.0.0.x`, `<repo>`.
- Die früheren Namen des Projekts: nur an den Stellen, die `docs/betrieb.md` am Ende von „Installationen von vor der Umbenennung" nennt.
- `ui/` und `lib/auth/core/` sind eigener Code: kein `vendor/`, kein Token zum Bauen.

## Logo
Strix ist lateinisch für Eule und die Gattung der Käuze. Drei Zeichnungen in `assets/brand/build.mjs` (Schild mit Eulengesicht, Augen und Schnabel, Schriftzug). `node assets/brand/build.mjs` schreibt alle Fassungen: `public/strix-*`, Favicons, Mail-PNG und `ui/static/logo.ts`. Danach sind die Prüfsummen der Standard-Fehlerseiten neu: `lib/haproxy/page-history.ts` (dazu, die alten bleiben) und `tests/haproxy/page-design.test.ts`. Ändert sich das Seitenverhältnis, auch `LOGO_SIZE` in `ui/mail/layout.ts`.

## Veröffentlichung
- Ein Push auf `main` prüft und baut `ghcr.io/tjorvenhu/strix:latest` (`.github/workflows/image.yml`) und veröffentlicht dasselbe Abbild unter den früheren Namen: bestehende Installationen suchen ihr Update nur dort. Ein Push, der nur Doku ändert (`docs/**`, `**/*.md`, `.github/ISSUE_TEMPLATE/**`), baut nichts. Mit eingeschaltetem Update spielen sie es in der folgenden Nacht ein. Größere Umbauten deshalb erst auf einem Branch, Push auf `main` nur nach ausdrücklichem Ja des Nutzers.
- Nach dem Push prüfen, ob alle Namen denselben Digest liefern und ohne Anmeldung abrufbar sind. Ein neues Paket in GHCR kann privat entstehen.
- Prüfskripte vor dem Push einmal unter Linux laufen lassen (Docker-in-Docker): `mkdtemp` legt Ordner dort mit 0700 an, und das HAProxy-Abbild läuft als eigener Benutzer. Unter Windows fällt das nicht auf.
- Kennungen in `haproxy.cfg` und auf der Platte sind danach fest. Wer eine umbenennt, ergänzt die Umstellung in `lib/legacy/` samt Test.
