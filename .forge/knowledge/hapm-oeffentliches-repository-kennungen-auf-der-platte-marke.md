---
title: "Tyto (früher HAPM): Name, Kennungen auf der Platte, Logo, Veröffentlichung über GHCR und install.sh"
summary: "Seit Dezember 2026 heißt das Produkt Tyto. Welche Kennungen weiter hapm heißen, woraus das Logo entsteht, was nicht ins öffentliche Repository gehört und wie Abbild und Installation entstehen."
tags: ["entscheidung","build","ui","veröffentlichung"]
updated: "2026-12-22T11:34:43.182Z"
---

# Tyto (früher HAPM)

Der Nutzer wollte im Dezember 2026 einen eigenen Namen, ein neues Logo und ein dichteres Design mit hell und dunkel. Tyto ist die Gattung der Schleiereule. Texte sagen Tyto, Kennungen bleiben hapm: bestehende Installationen sollen ohne Umzug weiterlaufen.

## Was weiter hapm heißt (nie umbenennen)
- In haproxy.cfg und auf der Platte: Cookie `HAPMSRV`, `hapm_lock_<id>`, `/etc/haproxy/hapm-*`, `.hapm-original`, `# hapm-app:`, Backend `hapm_bans`, Cookie `hapm_bot`, der Kopfkommentar „verwaltet von HAPM", die Marke `# CrowdSec: Verbindung zum Bouncer (HAPM)`.
- Die Gruppe `HAPM` (`SETUP_SCOPE`), Container `hapm*`, Abbild `ghcr.io/tjorvenhu/hapm`, `HAPM_*` in der Umgebung, Token-Präfix `hapm_`, MCP-Name `hapm`.
- CEF-Kopf und User-Agent der SIEM-Weiterleitung (`HAPM|HAPM`): Filter beim Empfänger hängen daran. Kommentar `HAPM` an DNS-Einträgen.

## Logo
Drei Zeichnungen in `assets/brand/build.mjs` (Schild mit Eulengesicht, Augen und Schnabel, Schriftzug). `node assets/brand/build.mjs` schreibt alle Fassungen: `public/tyto-*`, Favicons, Mail-PNG und `ui/static/logo.ts`. Danach sind die Prüfsummen der Standard-Fehlerseiten neu: `tests/haproxy/page-design.test.ts` und ein weiterer Block in `lib/haproxy/page-history.ts` (alte Zahlen bleiben, sonst zieht Tyto bestehende Fehlerseiten nicht nach).

## Was nicht ins Repository gehört (auch nicht in `.forge/knowledge`)
- Keine Namen von Vorgängerprojekten, Firmen oder Kunden, keine echten Domains, IPs, Servernamen, Mailadressen, lokalen Pfade mit Benutzernamen. Beispiele: `example.org`, `10.0.0.x`, `<repo>`.
- `ui/` und `lib/auth/core/` sind eigener Code: kein `vendor/`, kein Token zum Bauen.

## Veröffentlichung
- `.github/workflows/image.yml`: ein Push auf `main` prüft und baut `ghcr.io/tjorvenhu/hapm:latest` (amd64, arm64). Installationen auf `latest` bieten das danach als Update an. Größere Umbauten deshalb erst auf einem Branch.
- `install.sh` siehe Eintrag zu Datenordner und install.sh.
- Eine frische Installation hat keine Gruppe (`firstScopeAnchor` in `lib/haproxy/config.ts`).
