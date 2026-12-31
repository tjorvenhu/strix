<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/strix-logo-white.svg">
  <img src="public/strix-logo.svg" alt="Strix" width="260">
</picture>

### Der Reverse-Proxy mit Weboberfläche. HAProxy, ohne eine Zeile Konfiguration.

Domain eintragen, Ziel eintragen, fertig. Zertifikat, Konfiguration und Neuladen erledigt Strix.

[![Build](https://github.com/tjorvenhu/strix/actions/workflows/image.yml/badge.svg?branch=main)](https://github.com/tjorvenhu/strix/actions/workflows/image.yml)
[![Lizenz: AGPL-3.0](https://img.shields.io/badge/Lizenz-AGPL--3.0-blue.svg)](LICENSE)
[![Abbild](https://img.shields.io/badge/ghcr.io-tjorvenhu%2Fstrix-2a7d5f?logo=docker&logoColor=white)](https://github.com/tjorvenhu/strix/pkgs/container/strix)
![Plattformen](https://img.shields.io/badge/linux-amd64%20%7C%20arm64-555)
[![Entwickelt mit Anthropic Claude](https://img.shields.io/badge/Entwickelt_mit-Anthropic_Claude-D97757?logo=claude&logoColor=white)](#entwickelt-mit-anthropic-claude)

**Deutsch** · [English](README.en.md)

[Schnellstart](#schnellstart) · [Funktionen](#funktionen) · [Installation](docs/installation.md) · [Dokumentation](#dokumentation) · [Mitmachen](#mitmachen)

</div>

<p align="center">
  <img src="docs/images/de/ziel.webp" alt="Video: In Strix eine Domain und ihr Ziel eintragen. Strix holt das Zertifikat und schaltet das Ziel live." width="100%">
</p>
<p align="center"><sub>Ein neues Ziel in Echtzeit: Domain und Dienst eintragen, Strix holt das Zertifikat und schaltet live. Alle Aufnahmen zeigen Beispieldaten.</sub></p>

## Entwickelt mit Anthropic Claude

**Strix ist mithilfe von [Claude](https://claude.com/claude-code), dem KI-Modell von Anthropic, entstanden:** Code, Tests, Oberfläche und Dokumentation. Ein Mensch gibt vor, was gebaut wird, und entscheidet, was veröffentlicht wird. Wie das abläuft und wie der Code geprüft wird, steht unter [So entsteht Strix](#so-entsteht-strix).

## Was ist Strix?

Strix ist eine Weboberfläche für [HAProxy](https://www.haproxy.org). Es läuft als kleiner Docker-Stack auf dem Server, der Ihr Reverse-Proxy sein soll. Im Browser legen Sie fest, welche Domain wohin zeigt.

- **Kein Vorwissen nötig.** Ein Assistent führt durch die Einrichtung. Für ein neues Ziel reichen zwei Felder.
- **Nichts geht kaputt.** HAProxy prüft jede Änderung, bevor sie gilt. Lehnt es sie ab, läuft die bisherige Konfiguration weiter.
- **Alles in einem.** Zertifikate, Anmeldung vor Websites, Schutzregeln, Statistik und Sicherung sind eingebaut. Kein weiterer Container, kein fremder Dienst.
- **Sie bleiben unabhängig.** Strix schreibt eine gewöhnliche `haproxy.cfg`. Auf Wunsch laden Sie ein Paket herunter, mit dem HAProxy ganz ohne Strix startet.

## Schnellstart

Auf einem Linux-Server mit Docker, als root:

```bash
mkdir -p /opt/strix && cd /opt/strix
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/strix/main/docker-compose.yml
docker compose up -d
```

Danach `http://<IP-des-Servers>:7080` öffnen. Der Assistent führt durch den Rest.

<details>
<summary><b>Docker fehlt noch?</b> Das Installationsskript bringt es mit</summary>

Für einen frischen Debian- oder Ubuntu-Server, als root:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh
```

</details>

| Sie brauchen | |
|---|---|
| **Server** | Linux, `amd64` oder `arm64`, ab 1 GB Arbeitsspeicher |
| **Software** | Docker mit dem Compose-Plugin |
| **Ports** | 80 und 443 frei, 7080 für die Einrichtung |

Portainer und Dockge, Firmennetz mit Proxy, alle Einstellungen, Umzug und Fehlerbehebung: [Installation und Betrieb](docs/installation.md).

## Funktionen

### Alles auf einen Blick

<p align="center">
  <img src="docs/images/de/uebersicht.webp" alt="Die Übersicht von Strix: Live-Verkehr, Anfragen der letzten Stunde und Zertifikate mit Restlaufzeit" width="100%">
</p>

Live-Verkehr im Sekundentakt, Zustand der Ziele, Laufzeit der Zertifikate. Hell und dunkel, auf Deutsch und Englisch, auch auf dem Handy.

### Websites nur für bestimmte Personen

<p align="center">
  <img src="docs/images/de/sperren.webp" alt="Video: Eine Website auf zwei Benutzer beschränken. Danach meldet sich eine Benutzerin an und sieht die Seite." width="100%">
</p>

Wählen Sie aus, welche Personen oder Gruppen eine Website öffnen dürfen. Besucher melden sich an, bevor sie die Seite sehen, mit ihrem Strix-Konto oder mit dem Konto Ihrer Firma. Das funktioniert auch bei Diensten ohne eigene Anmeldung. Kennt ein Dienst die Anmeldung per Kopfzeile, sagt Strix ihm, wer davor sitzt. Für einfache Fälle genügt ein gemeinsames Passwort oder eine Liste erlaubter IP-Adressen.

### SSH und andere Ports erst nach der Anmeldung

<p align="center">
  <img src="docs/images/de/portal.webp" alt="Captive Portal: drei freigeschaltete Personen mit Adresse und Restzeit, daneben die Einstellungen der Portalseite" width="100%">
</p>

Mit dem Captive Portal bleibt ein Port zu, bis sich jemand auf einer Webseite anmeldet. Danach ist der eigene Anschluss für eine Stunde offen, für SSH, Remote-Desktop oder eine App, die keine Anmeldung davor verträgt. Danach geht er von selbst wieder zu.

### Sehen, wer zugreift, und gleich handeln

<p align="center">
  <img src="docs/images/de/statistik.webp" alt="Video: In der Statistik ein Land anklicken, die aufgerufenen Pfade ansehen und das Land sperren." width="100%">
</p>

Land, Adresse, Pfad oder Statuscode anklicken und immer tiefer hineinsehen. Eine Adresse oder ein ganzes Land sperren Sie direkt aus der Statistik.

### Angriffe abweisen, mit Begründung

<p align="center">
  <img src="docs/images/de/abgewiesen.webp" alt="Die Liste abgewiesener Anfragen: Adresse, Grund, aufgerufene Seite und der Knopf Ausnahme anlegen" width="100%">
</p>

HAProxy erkennt typische Angriffe, Adressen auf öffentlichen Sperrlisten und Versuche, Passwörter zu raten. Dazu kommt eine Bot-Prüfung ohne fremden Dienst. Bei jeder Abweisung steht der Grund. Traf es den Falschen, legen Sie daneben eine Ausnahme an.

> [!WARNING]
> Die Schutzregeln sind **experimentell** und aus, bis Sie sie einschalten. Sie können auch gewollte Besucher aussperren und ersetzen keine vollwertige Web Application Firewall. Was sie erkennen und was nicht: [`docs/schutzregeln.md`](docs/schutzregeln.md).

### Und außerdem

<table>
<tr>
<td width="50%"><img src="docs/images/de/ziele.webp" alt="Alle Ziele mit Zustand, Sperre und Verkehr der letzten 24 Stunden"></td>
<td width="50%"><img src="docs/images/de/fehlerseiten.webp" alt="Fehlerseiten auswählen, mit Vorschau"></td>
</tr>
<tr>
<td align="center"><sub>Ziele mit Zustand und Sperre</sub></td>
<td align="center"><sub>Fehlerseiten: fertig, selbst gestaltet oder als eigene Datei</sub></td>
</tr>
<tr>
<td><img src="docs/images/de/oidc.webp" alt="Anmeldeseite vor einer Website: E-Mail und Passwort, darunter der Knopf „Mit Firma anmelden“"></td>
<td><img src="docs/images/de/rollen.webp" alt="Benutzerliste mit den vier Rollen Alles, Reverse-Proxy, Nur lesen und Nur Websites"></td>
</tr>
<tr>
<td align="center"><sub>Anmeldung mit dem Firmenkonto über OIDC (Enterprise-Funktion)</sub></td>
<td align="center"><sub>Vier Rollen, von „Alles“ bis „Nur Websites“</sub></td>
</tr>
<tr>
<td><img src="docs/images/de/dns.webp" alt="Eine Domain anbinden: Auswahl der DNS-Anbieter mit Suche, darunter Hetzner, Cloudflare, IONOS und netcup"></td>
<td><img src="docs/images/de/erweitert.webp" alt="Ein Ziel bearbeiten, Reiter „Erweitert“: Pfad umschreiben und Client-Zertifikate verlangen"></td>
</tr>
<tr>
<td align="center"><sub>DNS bei zwölf Anbietern</sub></td>
<td align="center"><sub>Seltenes steht unter „Erweitert“</sub></td>
</tr>
<tr>
<td><img src="docs/images/de/sicherung.webp" alt="Sicherung herunterladen, täglich ablegen oder HAProxy ohne Strix mitnehmen"></td>
<td><img src="docs/images/de/schutzregeln.webp" alt="Schutzregeln einstellen: Angriffsmuster, Sperren und auffälliges Verhalten"></td>
</tr>
<tr>
<td align="center"><sub>Sicherung, auch als HAProxy ohne Strix</sub></td>
<td align="center"><sub>Schutzregeln in wenigen Schaltern</sub></td>
</tr>
</table>

| Bereich | Was Strix kann |
|---|---|
| **Weiterleiten** | Domains auf Dienste im Netz, Lastverteilung mit Reserve, HTTP-Weiterleitungen, TCP-Ports, einzelne Pfade auf einen anderen Dienst, Pfade umschreiben, Antworten komprimieren, TLS zum Ziel durchreichen, PROXY-Protokoll. Dazu Import einer vorhandenen `haproxy.cfg` mit Vorschau, Übernahme eines laufenden HAProxy samt Zertifikaten ([Umzug](docs/installation.md#umzug-von-einem-haproxy-auf-dem-host)) |
| **Zertifikate** | Let's Encrypt, ZeroSSL oder ein eigener ACME-Server, automatisch erneuert, auch als Wildcard. Strix spricht ACME selbst, ohne Zusatzprogramm. Eigene Zertifikate lassen sich hochladen. Client-Zertifikate (mTLS) je Ziel, mit Sperrliste |
| **DNS** | Einträge lesen und anlegen bei Hetzner, Cloudflare, IONOS, netcup, INWX, deSEC, OVHcloud, Route 53, Azure DNS und DigitalOcean, auf einem eigenen Nameserver (RFC 2136) oder in Infoblox. Bei jedem anderen Anbieter genügt für Zertifikate ein einmal angelegter CNAME-Eintrag |
| **Zugriff** | Benutzer, Benutzergruppen, Passwort oder erlaubte Adressen je Website, Ausnahmen für einzelne Pfade, Länder für alle oder je Ziel, Captive Portal für Ports, Grenze für zu viele Anfragen |
| **Konten** | Vier Rollen, Benutzergruppen, zweiter Faktor, Passkeys |
| **Überwachen** | Statistik, Log mit Suche, Meldungen per Mail, Slack, Teams, Discord, Telegram, Mattermost oder Webhook, Metriken für Prometheus |
| **Betreiben** | Updates auf Klick oder von selbst, tägliche und verschlüsselte Sicherung, die letzten 50 Stände der Konfiguration zum Zurückholen |
| **Größere Umgebungen** | Anmeldung über OIDC, geprüft mit Keycloak, zweiter Server als Reserve, Weiterleitung des Audit-Logs an ein SIEM, eigenes Logo und eigene Farbe |
| **Für Kenner** | Eigene HAProxy-Zeilen je Ziel. HAProxy prüft sie vorher, und Strix zeigt, was sich ändert |
| **Automatisieren** | API mit Token und ein [MCP-Server](docs/mcp.md), um Strix aus Claude und anderen KI-Clients zu steuern |

Was unter „Größere Umgebungen“ steht, zeigt Strix erst, wenn Sie es unter „Allgemein“ einschalten, jede Funktion für sich. Es kostet nichts.

Noch an keinem echten Konto erprobt sind IONOS, netcup, INWX, deSEC, OVHcloud, Route 53, Azure DNS, DigitalOcean und Infoblox. Geprüft sind sie gegen nachgebaute Schnittstellen. Dasselbe gilt für die Anmeldung mit Entra ID, Google und Authentik: sie folgt deren Dokumentation. Rückmeldungen sind willkommen.

<details>
<summary><b>Strix aus Claude steuern</b></summary>

In Strix unter „API und MCP“ einen API-Key anlegen, dann etwa in Claude Code:

```bash
claude mcp add --scope user --transport http strix https://strix.example.org/api/mcp \
  --header "Authorization: Bearer strix_…"
```

Ein Key hat eines von drei Rechten: nur lesen, Reverse-Proxy oder alles. Mit „Alles“ darf er, was Strix kann, auch Ziele entfernen und Updates einspielen. Geben Sie das nur Clients, denen Sie es zutrauen. Weitere Clients und alle Werkzeuge: [`docs/mcp.md`](docs/mcp.md).

</details>

## So ist Strix gebaut

Drei Container und ein Ordner für die Daten:

```mermaid
flowchart LR
    Besucher([Besucher]) -->|80, 443| HAProxy
    Admin([Sie im Browser]) -->|eigene Domain oder Port 7080| Strix

    subgraph Server["Ihr Server"]
        HAProxy["<b>strix-haproxy</b><br/>offizielles HAProxy-Abbild"]
        Strix["<b>strix</b><br/>Oberfläche und Zertifikate"]
        Postgres[("<b>strix-postgres</b><br/>ohne Netz")]
    end

    Strix -->|prüfen, neu laden| HAProxy
    Strix -->|Unix-Socket| Postgres
    HAProxy --> Ziele([Ihre Dienste])
```

Steht Strix still, läuft HAProxy weiter und Ihre Websites bleiben erreichbar. Nur neue Anmeldungen vor Websites für bestimmte Benutzer warten dann auf Strix. Wer schon angemeldet ist, kommt weiter durch.

| Ordner in `data/` | Inhalt |
|---|---|
| `haproxy/` | Konfiguration, Zertifikate, Fehlerseiten, Sperrlisten |
| `strix/` | Schlüssel und Geheimnisse von Strix |
| `acme/` | Konten bei den Zertifizierungsstellen, Stand der Erneuerung |
| `postgres/` | Konten, Einstellungen, Historie |
| `log/` | Log von HAProxy, Quelle der Statistik |

**Technik:** Next.js, TypeScript, PostgreSQL, HAProxy 3.4.

## So entsteht Strix

Strix wird mit **[Claude Code](https://claude.com/claude-code)** von Anthropic entwickelt. Beiträge von Claude tragen in der Git-Historie den Vermerk `Co-Authored-By: Claude`.

Was mit KI entsteht, muss dieselben Prüfungen bestehen wie jeder andere Code. Vor jeder Veröffentlichung laufen automatisch:

- über 4800 Tests, dazu Typprüfung und Linter
- Prüfungen gegen echtes HAProxy in mehreren Fassungen: Konfiguration, Anmeldung, Captive Portal, Client-Zertifikate, Schutzregeln, Fehlerseiten
- das Ausstellen von Zertifikaten gegen einen Testserver für ACME (Pebble) und einen echten Nameserver (BIND)

Die Vorgaben, nach denen Claude hier arbeitet, stehen offen in [`CLAUDE.md`](CLAUDE.md). Strix ist ein unabhängiges Projekt und kein Produkt von Anthropic.

## Sicherheit

Drei Dinge vor dem produktiven Einsatz:

1. **Port 7080 schließen**, sobald Strix unter seiner eigenen Domain läuft. Bis dahin spricht die Oberfläche dort unverschlüsselt.

   ```bash
   echo "STRIX_BIND=127.0.0.1" >> .env && docker compose up -d
   ```

2. **Verwaltungskonten sparsam vergeben und den zweiten Faktor einschalten.** Strix hat Zugriff auf den Docker-Socket. Wer Strix verwaltet, hat damit Zugriff auf den Server. Konten nur für Websites kommen nicht in die Oberfläche.
3. **Den Datenordner schützen.** Er enthält private Schlüssel. Das Installationsskript erledigt das, sonst: `chmod 700 /opt/strix/data`.

Strix öffnet keine Firewall. Eine Lücke gefunden? Bitte nicht als öffentliches Issue melden, sondern wie in [`SECURITY.md`](SECURITY.md) beschrieben.

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [Installation und Betrieb](docs/installation.md) | Alle Wege der Installation, Einstellungen, Updates, Sicherung, Umzug, Fehlerbehebung |
| [Schutzregeln](docs/schutzregeln.md) | Was erkannt wird, Sperren, Bot-Prüfung, Grenzen |
| [Hochverfügbarkeit](docs/hochverfuegbarkeit.md) | Zweiter Server als Reserve |
| [Captive Portal](docs/captive-portal.md) | Ports und Websites erst nach der Anmeldung öffnen |
| [DNS](docs/dns.md) | Alle Anbieter, eigener Nameserver, Zertifikate über einen CNAME-Eintrag |
| [API](docs/reverse-proxy-api.md) und [MCP](docs/mcp.md) | Strix aus Skripten und KI-Clients steuern |
| [Audit-Log](docs/protokoll.md) | Lesen, Export, Weiterleitung an ein SIEM |
| [Reverse-Proxy](docs/reverse-proxy.md) und [Betrieb](docs/betrieb.md) | Wie Strix innen arbeitet und warum |

## Mitmachen

Fehler und Wünsche gerne als [Issue](https://github.com/tjorvenhu/strix/issues), Änderungen als Pull Request. Wie man Strix lokal startet, testet und baut, steht in [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Lizenz

Copyright (C) 2026 Tjorven Hüther. Strix ist freie Software unter der [GNU Affero General Public License, Version 3](LICENSE). Sie dürfen Strix benutzen, ändern und weitergeben. Wer eine geänderte Fassung weitergibt oder anderen über ein Netz anbietet, muss ihren Quelltext unter derselben Lizenz zugänglich machen. Eine Gewährleistung gibt es nicht.

<details>
<summary><b>Lizenzen und Marken Dritter</b></summary>

- Die mitgelieferte Länder-Tabelle stammt von [DB-IP](https://db-ip.com) („IP to Country Lite“, CC BY 4.0). Neue Stände und die Tabelle der Netzbetreiber („IP to ASN Lite“) holt Strix selbst von dort.
- Netze von VPN-Anbietern und Rechenzentren kommen von [X4BNet](https://github.com/X4BNet/lists_vpn) (MIT), Tor-Ausgänge vom [Tor-Projekt](https://check.torproject.org/), die Adressen von Suchmaschinen und iCloud Privat-Relay von ihren Betreibern.
- Die Flaggen stammen aus [`flag-icons`](https://github.com/lipis/flag-icons) (MIT).
- Die Zeichen von Hetzner und Cloudflare stammen aus [Simple Icons](https://simpleicons.org) (CC0).
- HAProxy, Claude, Anthropic und die genannten DNS- und Anmeldeanbieter sind Marken ihrer Inhaber. Strix steht mit keinem von ihnen in Verbindung.

</details>
