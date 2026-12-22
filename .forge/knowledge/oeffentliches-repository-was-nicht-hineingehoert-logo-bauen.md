---
title: "Öffentliches Repository: was nicht hineingehört, Logo bauen, Veröffentlichung über GHCR"
summary: "Welche Angaben nie ins öffentliche Git dürfen (auch nicht in .forge/knowledge), woraus alle Fassungen des Logos entstehen und was ein Push auf main bei bestehenden Installationen auslöst."
tags: ["entscheidung","build","ui","veröffentlichung"]
updated: "2026-12-22T13:36:20.350Z"
---

# Öffentliches Repository, Logo, Veröffentlichung

## Was nicht ins Repository gehört (auch nicht in `.forge/knowledge`)
- Keine Namen von Vorgängerprojekten, Firmen oder Kunden, keine echten Domains, IPs, Servernamen, Mailadressen, lokalen Pfade mit Benutzernamen. Beispiele: `example.org`, `10.0.0.x`, `<repo>`.
- Der frühere Name des Projekts: nur an den Stellen, die `docs/betrieb.md` am Ende von „Installationen von vor der Umbenennung" nennt.
- `ui/` und `lib/auth/core/` sind eigener Code: kein `vendor/`, kein Token zum Bauen.

## Logo
Tyto ist die Gattung der Schleiereule. Drei Zeichnungen in `assets/brand/build.mjs` (Schild mit Eulengesicht, Augen und Schnabel, Schriftzug). `node assets/brand/build.mjs` schreibt alle Fassungen: `public/tyto-*`, Favicons, Mail-PNG und `ui/static/logo.ts`. Danach sind die Prüfsummen der Standard-Fehlerseiten neu, siehe den Eintrag zum Design.

## Veröffentlichung
- Ein Push auf `main` prüft und baut `ghcr.io/tjorvenhu/tyto:latest` (`.github/workflows/image.yml`). Installationen mit eingeschaltetem Update spielen das in der folgenden Nacht ein. Größere Umbauten deshalb erst auf einem Branch.
- Kennungen in `haproxy.cfg` und auf der Platte sind danach fest. Wer eine umbenennt, ergänzt die Umstellung in `lib/legacy/` samt Test.
