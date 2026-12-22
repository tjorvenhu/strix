<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/strix-logo-white.svg">
  <img src="public/strix-logo.svg" alt="Strix" width="240">
</picture>

### HAProxy mit Weboberfläche. Ein Server, ein Befehl, fertig.

Domains, Zertifikate und Weiterleitungen im Browser anlegen.<br>
HAProxy, Let's Encrypt und die Grundkonfiguration richtet Strix selbst ein.

[![Build](https://github.com/tjorvenhu/strix/actions/workflows/image.yml/badge.svg?branch=main)](https://github.com/tjorvenhu/strix/actions/workflows/image.yml)
[![Lizenz: AGPL-3.0](https://img.shields.io/badge/Lizenz-AGPL--3.0-blue.svg)](LICENSE)
[![Abbild](https://img.shields.io/badge/ghcr.io-tjorvenhu%2Fstrix-2a7d5f?logo=docker&logoColor=white)](https://github.com/tjorvenhu/strix/pkgs/container/strix)
![Plattformen](https://img.shields.io/badge/Plattform-linux%2Famd64%20%7C%20linux%2Farm64-555)
![HAProxy](https://img.shields.io/badge/HAProxy-LTS-1f6feb)

**Deutsch** · [English](README.en.md)

</div>

---

<p align="center">
  <img src="docs/images/uebersicht.jpg" alt="Die Übersicht von Strix mit Live-Verkehr, Zertifikaten und Bestand" width="49%">
  <img src="docs/images/schutzregeln.jpg" alt="Die Schutzregeln: Angriffsmuster, Sperren und Bot-Prüfung" width="49%">
</p>
<p align="center">
  <img src="docs/images/ziele.jpg" alt="Alle Ziele in einer Liste, mit Zustand und Schutz" width="49%">
  <img src="docs/images/fehlerseiten.jpg" alt="Die Fehlerseiten in Strix mit Vorschau" width="49%">
</p>

## Inhalt

- [Was ist Strix?](#was-ist-strix)
- [Funktionen](#funktionen)
- [Schnellstart](#schnellstart)
- [Installation](#installation)
  - [Voraussetzungen](#voraussetzungen)
  - [Arbeitsspeicher und Speicherplatz](#arbeitsspeicher-und-speicherplatz)
  - [Weg 1: Nur mit Docker Compose](#weg-1-nur-mit-docker-compose)
  - [Weg 2: Mit dem Installationsskript](#weg-2-mit-dem-installationsskript)
  - [Weg 3: Portainer, Dockge und andere Oberflächen](#weg-3-portainer-dockge-und-andere-oberflächen)
  - [Firmennetz: Firewall und Proxy](#firmennetz-firewall-und-proxy)
- [Erste Schritte](#erste-schritte)
- [Einstellungen](#einstellungen)
- [Schutzregeln](#schutzregeln)
- [Mit Claude steuern (MCP)](#mit-claude-steuern-mcp)
- [Aufbau](#aufbau)
- [Betrieb](#betrieb)
- [Sicherheit](#sicherheit)
- [Fehlerbehebung](#fehlerbehebung)
- [Dokumentation](#dokumentation)
- [Mitmachen](#mitmachen)
- [Lizenz](#lizenz)

## Was ist Strix?

Strix ist eine Weboberfläche für [HAProxy](https://www.haproxy.org). Es läuft
als kleiner Docker-Stack auf dem Server, der Ihr Reverse-Proxy sein soll. Sie
legen dort im Browser fest, welche Domain wohin zeigt. Strix schreibt die
Konfiguration, prüft sie mit HAProxy, lädt neu und holt die Zertifikate.

- **Kein Konfigurationswissen nötig.** Ein Assistent führt durch die
  Einrichtung. Am Ende ist Strix selbst per HTTPS erreichbar.
- **`haproxy.cfg` bleibt die Wahrheit.** Strix liest die Datei bei jedem Aufruf
  und schreibt nur zwischen seine eigenen Markierungen. Was Sie von Hand daneben
  eintragen, bleibt unangetastet.
- **Sicher geändert.** Jede Änderung prüft HAProxy, bevor sie gilt. Lehnt
  HAProxy sie ab, bleibt die alte Konfiguration aktiv.

## Funktionen

<table>
<tr>
<td width="50%" valign="top">

**Reverse-Proxy**
- Domains auf ein Ziel im Netz, mit Zertifikat
- Lastverteilung auf mehrere Ziele, mit Gewichtung und Sitzungsbindung
- HTTP-Weiterleitungen (301, 302)
- TCP-Weiterleitungen für beliebige Ports, etwa Datenbanken
- Pfad-Regeln: ein Pfad derselben Domain auf einen anderen Port
- Gruppen, etwa „Websites“ und „Intern“
- Import einer bestehenden `haproxy.cfg` mit Vorschau

</td>
<td width="50%" valign="top">

**Zertifikate und DNS**
- Let's Encrypt über acme.sh, automatisch erneuert
- Wildcard-Zertifikate über DNS-01
- Zonen bei Cloudflare und Hetzner anbinden
- Eigener Nameserver über RFC 2136 (BIND mit TSIG-Schlüssel)
- Infoblox über die WAPI (noch an keiner echten Appliance erprobt)
- DNS-Eintrag zu einem Ziel auf Wunsch gleich mit anlegen
- Im Dialog sehen, worauf eine Domain gerade zeigt
- Server nur im eigenen Netz: jedes Zertifikat über DNS-01
- Eigener ACME-Server, etwa step-ca im eigenen Netz
- Zertifikate hochladen, wenn Strix nichts beantragen soll
- Eigene Zertifizierungsstellen hinterlegen: Ziele mit Zertifikat aus einer internen CA werden geprüft statt ungeprüft angebunden
- Eigener DNS-Server: Strix nennt die Einträge, statt sie anzulegen

</td>
</tr>
<tr>
<td valign="top">

**Schutz und Darstellung**
- Angriffsmuster ablehnen, wiederholte Treffer sperren: in HAProxy selbst, ohne weiteren Container
- Adressen sperren, die Passwörter raten oder nach Lücken suchen
- Öffentliche Sperrlisten: Spamhaus DROP, blocklist.de, Tor-Ausgänge
- Bot-Prüfung im Browser, für einzelne Ziele, bei Andrang oder für alle, ohne fremden Dienst
- Diese vier [Schutzregeln](#schutzregeln) sind experimentell und aus, bis Sie sie einschalten
- Adressen, Länder und zu viele Anfragen sperren (Zugriffsschutz)
- Domains nur für bestimmte IP-Adressen freigeben
- Passwortabfrage vor einer Domain, ausgeliefert von HAProxy selbst
- Fehlerseiten: Standard, selbst gestaltet oder eine eigene HTML-Datei
- Konten mit Passwort, zweitem Faktor und Passkeys

</td>
<td valign="top">

**Betrieb**
- Übersicht in Bereichen, die sich sortieren, zuklappen und ausblenden lassen
- Statistik: Anfragen, Statuscodes, Antwortzeiten, Länder
- Historie jedes Vorgangs mit seinen Schritten
- Das Log von HAProxy im Browser, mit Suche und Filter
- Fassungen der `haproxy.cfg`: die letzten 50 Stände, Unterschied zu heute, Zurückholen
- Protokoll: wer was wann geändert hat, mit Filter und Export (CSV, JSON Lines)
- Weiterleitung des Protokolls an ein SIEM: Syslog (UDP, TCP, TLS) und HTTP, etwa Splunk HEC
- Updates von Strix auf Klick oder selbsttätig, mit geprüften Fassungen von HAProxy und acme.sh
- Tägliche Sicherung, auf Wunsch verschlüsselt, und Zurückspielen über die Oberfläche
- Hochverfügbarkeit: ein zweiter Server übernimmt Konfiguration und Zertifikate
- Mails bei Ausfällen, ablaufenden Zertifikaten und Fehlern
- Dieselben Meldungen an Slack, Mattermost, Discord, Microsoft Teams, Telegram oder einen signierten Webhook
- API mit Token für Skripte und andere Dienste
- Überwachung von außen: Health-Endpunkt mit Urteil je Prüfung, Metriken für Prometheus
- MCP-Server: Strix aus Claude und anderen KI-Clients steuern
- Oberfläche auf Deutsch und Englisch
- Hell und dunkel, nach dem System oder von Hand
- Eigenes Logo, Name und Akzentfarbe, um Strix als eigenes Werkzeug zu zeigen

</td>
</tr>
</table>

## Schnellstart

Auf einem Linux-Server mit Docker, als root:

```bash
mkdir -p /opt/strix && cd /opt/strix
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/strix/main/docker-compose.yml
docker compose up -d
```

Dann im Browser `http://<IP-des-Servers>:7080` öffnen. Der Assistent führt
durch den Rest.

> [!TIP]
> Docker fehlt noch? Dann nehmen Sie das [Installationsskript](#weg-2-mit-dem-installationsskript).
> Es installiert Docker gleich mit.

## Installation

### Voraussetzungen

| Was | Warum |
|---|---|
| Ein **Linux**-Server, `amd64` oder `arm64` | Strix und HAProxy laufen im Netz des Hosts. Das geht nur unter Linux, nicht mit Docker Desktop auf Mac oder Windows |
| **Docker** mit dem **Compose-Plugin** (Compose v2) | `docker compose version` zeigt, ob es da ist. 2.20 oder neuer ist empfohlen |
| Ports **80** und **443** frei | Dort lauscht HAProxy. Für HTTP/3 zusätzlich 443 über UDP |
| Port **7080** erreichbar | Für die Einrichtung. Danach lässt er sich schließen, siehe [Sicherheit](#sicherheit) |
| Für Zertifikate von Let's Encrypt: Port 80 aus dem Internet erreichbar | Let's Encrypt prüft jede Domain über Port 80. Steht der Server nur im eigenen Netz, geht es über DNS-01 |
| Ausgehend HTTPS (TCP 443) | Für Abbilder, Zertifikate, Updates und, wenn eingeschaltet, die öffentlichen Sperrlisten. Welche Hosts genau: [Firmennetz](#firmennetz-firewall-und-proxy) |
| **1 GB** Arbeitsspeicher | Der Stack selbst braucht rund 250 MB, siehe [Arbeitsspeicher und Speicherplatz](#arbeitsspeicher-und-speicherplatz) |

### Arbeitsspeicher und Speicherplatz

Gemessen mit `docker stats` an einer Testinstallation im Leerlauf (amd64,
November 2026). Die Werte sind Richtwerte, kein Versprechen: sie hängen von
der Zahl der Verbindungen und vom Verkehr ab.

| Container | Arbeitsspeicher |
|---|---|
| Strix (Oberfläche, Zeitplan) | rund 120 MB |
| HAProxy | rund 95 MB |
| Postgres | rund 35 MB |
| **Summe** | **rund 250 MB** |

- **Ein Server mit 1 GB reicht**, Betriebssystem und Docker eingerechnet.
- **Was den Bedarf erhöht:** viele gleichzeitige Verbindungen (HAProxy). Während
  eines Updates oder einer Sicherung kommt kurz ein Helfer-Container dazu.
- **Selbst nachmessen:** `docker stats --no-stream` zeigt den Verbrauch jedes
  Containers.

Auf der Platte belegen die Abbilder rund 1,1 GB. Dazu kommen die Daten in
`data/` (Datenbank, Zertifikate, Logs): frisch installiert höchstens rund
100 MB, mit Logs und Statistik wird es mehr. Vor einem Update liegt das neue
Abbild kurz neben dem alten.

### Weg 1: Nur mit Docker Compose

Ohne Skript, mit genau einer Datei. Diese Anleitung passt auf jedes Linux mit
Docker.

**1. Docker installieren**, falls es fehlt. Die Anleitung für Ihre Distribution
steht unter [docs.docker.com/engine/install](https://docs.docker.com/engine/install/).
Auf Debian und Ubuntu geht es auch mit dem offiziellen Skript von Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

**2. Einen Ordner für Strix anlegen** und hineinwechseln:

```bash
mkdir -p /opt/strix && cd /opt/strix
```

**3. Die Datei `docker-compose.yml` holen:**

```bash
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/strix/main/docker-compose.yml
```

<details>
<summary><b>Ohne Download:</b> die Datei zum Einfügen</summary>

Legen Sie mit `nano docker-compose.yml` eine Datei an und fügen Sie das ein.
Die Kommentare der vollständigen Fassung stehen in
[`docker-compose.yml`](docker-compose.yml).

```yaml
name: strix

services:
  strix:
    image: ${STRIX_IMAGE:-ghcr.io/tjorvenhu/strix:latest}
    container_name: strix
    restart: unless-stopped
    network_mode: host
    environment:
      PORT: ${STRIX_PORT:-7080}
      HOSTNAME: ${STRIX_BIND:-0.0.0.0}
      TZ: ${TZ:-Europe/Berlin}
      STRIX_ACME_SERVER: ${STRIX_ACME_SERVER:-letsencrypt}
    depends_on:
      postgres:
        condition: service_healthy
    volumes:
      - ${STRIX_STORAGE:-./data}/strix:/data
      - ${STRIX_STORAGE:-./data}/haproxy:/etc/haproxy
      - ${STRIX_STORAGE:-./data}/run/haproxy:/run/haproxy
      - ${STRIX_STORAGE:-./data}/log:/var/log/haproxy
      - ${STRIX_STORAGE:-./data}/acme:/root/.acme.sh
      - ${STRIX_STORAGE:-./data}/run/postgres:/var/run/postgresql
      - /var/run/docker.sock:/var/run/docker.sock

  postgres:
    image: postgres:17-alpine
    container_name: strix-postgres
    restart: unless-stopped
    network_mode: none
    command: >-
      postgres -c listen_addresses='' -c shared_buffers=32MB -c max_connections=20
      -c max_worker_processes=4 -c max_parallel_workers=0 -c autovacuum_max_workers=1 -c jit=off
    environment:
      POSTGRES_DB: strix
      POSTGRES_USER: strix
      POSTGRES_HOST_AUTH_METHOD: trust
    volumes:
      - ${STRIX_STORAGE:-./data}/postgres:/var/lib/postgresql/data
      - ${STRIX_STORAGE:-./data}/run/postgres:/var/run/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U strix -d strix"]
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 20s

  haproxy:
    image: ${HAPROXY_IMAGE:-haproxy:3.4.9}
    container_name: strix-haproxy
    restart: unless-stopped
    network_mode: host
    user: root
    command: ["haproxy", "-f", "/etc/haproxy/haproxy.cfg", "-S", "/run/haproxy/master.sock"]
    depends_on:
      strix:
        condition: service_healthy
    volumes:
      - ${STRIX_STORAGE:-./data}/haproxy:/etc/haproxy:ro
      - ${STRIX_STORAGE:-./data}/run/haproxy:/run/haproxy
    ulimits:
      nofile:
        soft: 65536
        hard: 65536
    logging:
      driver: json-file
      options:
        max-size: "50m"
        max-file: "3"
```

</details>

**4. Optional: Einstellungen in `.env`.** Ohne diese Datei gelten die
Vorgaben. Ein anderer Port der Oberfläche etwa:

```bash
echo "STRIX_PORT=9000" > .env
```

Alle Werte stehen unter [Einstellungen](#einstellungen).

**5. Starten:**

```bash
docker compose up -d
```

Beim ersten Start lädt Docker drei Abbilder und Strix richtet HAProxy ein. Das
dauert etwa eine Minute. Ob alles läuft:

```bash
docker compose ps
```

Alle drei Container sollten `running` zeigen, `strix` zusätzlich `healthy`.

**6. Im Browser öffnen:** `http://<IP-des-Servers>:7080`. Weiter geht es unter
[Erste Schritte](#erste-schritte).

> [!NOTE]
> Alle Daten liegen danach in `/opt/strix/data`: Konfiguration, Zertifikate und
> Datenbank. Wer diesen Ordner sichert, hat alles.

### Weg 2: Mit dem Installationsskript

Für einen frischen Debian- oder Ubuntu-Server. Das Skript installiert Docker,
wenn es fehlt, prüft die Ports 80 und 443, holt `docker-compose.yml` und
startet Strix. Als root:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh
```

Am Ende nennt es die Adresse der Oberfläche. Ein zweiter Lauf aktualisiert
Strix, ohne Daten oder Einstellungen anzufassen.

<details>
<summary><b>Optionen des Skripts</b></summary>

| Option | Variable | Vorgabe | Bedeutung |
|---|---|---|---|
| `--dir ORDNER` | `STRIX_DIR` | `/opt/strix` | Ordner der Installation |
| `--storage ORDNER` | `STRIX_STORAGE` | `<dir>/data` | Ordner der Daten, etwa auf einer eigenen Platte |
| `--port PORT` | `STRIX_PORT` | `7080` | Port der Oberfläche |
| `--image ABBILD` | `STRIX_IMAGE` | `ghcr.io/tjorvenhu/strix:latest` | Ein anderes Abbild von Strix |
| `--force` | `STRIX_FORCE=1` | | Auch starten, wenn Port 80 oder 443 belegt ist |
| `--yes` | `STRIX_YES=1` | | Nichts nachfragen, Vorgaben nehmen |
| `--uninstall` | | | Strix wieder entfernen, siehe [Entfernen](#entfernen) |

Beispiel mit Optionen:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh -s -- --dir /srv/strix --port 9000
```

Wo die Daten liegen, entscheidet die erste Installation. Ein späterer Lauf
ändert das nicht.

</details>

### Weg 3: Portainer, Dockge und andere Oberflächen

Strix ist ein gewöhnlicher Compose-Stack. Legen Sie in Ihrer Oberfläche einen
neuen Stack an und fügen Sie den Inhalt von
[`docker-compose.yml`](docker-compose.yml) ein.

> [!IMPORTANT]
> Setzen Sie dabei die Variable `STRIX_STORAGE` auf einen festen Pfad, etwa
> `/opt/strix/data`. Ohne sie legt die Oberfläche die Daten relativ zu ihrem
> eigenen Arbeitsordner ab, und dort sind sie schwer zu finden und zu sichern.

### Firmennetz: Firewall und Proxy

Lässt die Firewall ausgehend nur Freigegebenes durch, braucht der Server vor
allem HTTPS (TCP 443) zu diesen Hosts:

- **Abbilder:** `ghcr.io`, `pkg-containers.githubusercontent.com`,
  `registry-1.docker.io`, `auth.docker.io`, `production.cloudfront.docker.com`,
  `production.cloudflare.docker.com`
- **Zertifikate:** `acme-v02.api.letsencrypt.org`, bei DNS-01 dazu
  `cloudflare-dns.com` und die API des DNS-Anbieters (`api.cloudflare.com` oder
  `api.hetzner.cloud`). Mit einem eigenen Nameserver (RFC 2136) stattdessen
  Port 53 (TCP und UDP) dorthin, mit Infoblox Port 443 zur Appliance
- **Länder:** `download.db-ip.com`
- **Öffentliche Sperrlisten**, nur wenn Sie sie unter „Schutzregeln“ einschalten:
  `www.spamhaus.org`, `lists.blocklist.de`, `check.torproject.org`

Dazu DNS (53), NTP (123 UDP), wenn Mails eingerichtet sind, der
SMTP-Server (587 oder 465), und wenn das Protokoll weitergeleitet wird, der
Syslog-Server oder Endpunkt des SIEM. Geben Sie Hosts nach Namen frei, nicht nach
IP-Adressen: dahinter stehen CDNs mit wechselnden Adressen.

Mit einem Proxy braucht die Docker-Engine ihn für die Abbilder, der Container
`strix` braucht ihn für seine eigenen Abrufe. Strix beachtet `HTTPS_PROXY` nur
zusammen mit `NODE_USE_ENV_PROXY=1`. Die vollständige Liste
mit Zweck je Host und die Einrichtung des Proxys stehen in
[`docs/betrieb.md`](docs/betrieb.md#ausgehende-verbindungen-firmennetz-firewall-proxy).

## Erste Schritte

Nach dem Start öffnet `http://<IP-des-Servers>:7080` den Assistenten:

| Schritt | Was passiert |
|---|---|
| **1. Konto** | Sie legen das erste Konto an, mit dem Sie Strix verwalten |
| **2. Erreichbarkeit** | Aus dem Internet erreichbar oder nur im eigenen Netz? Davon hängt ab, wie Zertifikate entstehen |
| **3. DNS** (nur im eigenen Netz) | Cloudflare oder Hetzner mit einem API-Token, auf Wunsch ein eigener Nameserver (RFC 2136) oder Infoblox. Ohne solchen Anbieter wählen Sie einen eigenen ACME-Server oder laden Zertifikate hoch |
| **4. Adresse** | Die Domain für Strix selbst, etwa `strix.example.org`. Strix zeigt den nötigen DNS-Eintrag |
| **5. Einrichten** | Strix stellt das Zertifikat aus und ist danach per HTTPS erreichbar |

Alles Weitere hat seine Seite und Zeit: Mails unter „Benachrichtigungen“, DNS-Anbieter unter „DNS“, ein eigener ACME-Server unter „Zertifikate“.

Wenn Sie Strix danach zum ersten Mal unter seiner Adresse öffnen, bietet ein Fenster an, einen Passkey oder den zweiten Faktor einzurichten. Erst dort, weil Ihr Passwortmanager die Anmeldung dann für die richtige Adresse speichert.

Scheitert ein Schritt, bleibt das Konto bestehen. Sie können die Eingaben
ändern und es erneut versuchen, oder später weitermachen: die Übersicht erinnert
daran.

**Danach:** „Ziel anlegen“ fragt nach zwei Dingen: der Domain und dem Dienst
dahinter. Um Zertifikat und Konfiguration kümmert sich Strix.

> [!TIP]
> Zum Ausprobieren ohne das Kontingent von Let's Encrypt: `STRIX_ACME_SERVER=letsencrypt_test`
> in `.env` setzen. Die Zertifikate sind dann nicht gültig, aber jeder Ablauf
> lässt sich testen.

## Einstellungen

Alle Angaben in `.env` neben `docker-compose.yml` sind freiwillig. Eine Vorlage
mit Erklärungen steht in [`.env.example`](.env.example). Nach einer Änderung:
`docker compose up -d`.

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `STRIX_PORT` | `7080` | Port der Oberfläche |
| `STRIX_BIND` | `0.0.0.0` | Adresse, auf der die Oberfläche lauscht. Mit `127.0.0.1` ist sie nur noch über ihre Domain erreichbar |
| `STRIX_STORAGE` | `./data` | Ordner aller Daten auf dem Server |
| `TZ` | `Europe/Berlin` | Zeitzone für Anzeigen und geplante Updates |
| `STRIX_ACME_SERVER` | `letsencrypt` | Vorgabe der Zertifizierungsstelle: `letsencrypt`, `letsencrypt_test`, `zerossl` oder die Adresse eines ACME-Verzeichnisses. Ein eigener ACME-Server unter „Allgemein“ geht vor |
| `HAPROXY_IMAGE` | `haproxy:3.4.9` | Abbild von HAProxy. Ein Abbild aus einem anderen Repository tauscht Strix nie aus |
| `STRIX_IMAGE` | `ghcr.io/tjorvenhu/strix:latest` | Abbild von Strix |

Alles andere stellen Sie in der Oberfläche ein, unter „Einstellungen“ und
„Zugriff“.

## Schutzregeln

HAProxy kann unerwünschte Anfragen selbst abweisen, ohne weiteren Container. Die
Regeln stehen unter „Sicherheit, Schutzregeln“. **Alles ist aus, bis Sie es
einschalten.**

| Regel | Was sie tut |
|---|---|
| **Angriffsmuster** | Lehnt Anfragen mit 403 ab, die nach einem Einbruch aussehen: Pfade wie `/.env` und `/.git`, Ausbrüche aus dem Verzeichnis, bekannte Angriffe in den Parametern, Scanner, die sich selbst nennen. „Nur melden“ schreibt Treffer ins Log und lehnt nichts ab |
| **Sperren auf Zeit** | Sperrt eine Adresse nach mehreren Treffern für 10 Minuten, 1 Stunde oder 24 Stunden |
| **Auffälliges Verhalten** | Sperrt Adressen, die Passwörter raten (viele gescheiterte Anmeldungen) oder nach Lücken suchen (viele Seiten, die es nicht gibt) |
| **Öffentliche Sperrlisten** | Weist Adressen ab, die bei [Spamhaus DROP](https://www.spamhaus.org/blocklists/do-not-route-or-peer/), [blocklist.de](https://www.blocklist.de/) oder in der Liste der [Tor-Ausgänge](https://check.torproject.org/) stehen. Strix holt jede eingeschaltete Liste einmal am Tag |
| **Bot-Prüfung** | Neue Besucher lösen im Browser zuerst eine kleine Rechenaufgabe: für einzelne Ziele, bei Andrang oder für alle |

> [!WARNING]
> **Die Schutzregeln sind experimentell.** Sie können auch gewollte Besucher
> aussperren. Mehrere Menschen hinter einem Anschluss zählen zusammen. An der
> Bot-Prüfung scheitert alles ohne JavaScript, auch Apps, Schnittstellen und
> Suchmaschinen. Ausnahmen für einzelne Pfade tragen Sie auf derselben Seite ein.

**Alles auf einmal ausschalten:** der Schalter „Experimentelle Funktionen“ unter
„Allgemein“. Er nimmt die Schutzregeln aus HAProxy und hebt ihre Sperren auf. Die
Einstellungen bleiben für später gespeichert.

**Grenzen:** Geprüft werden Pfad, Parameter und User-Agent, nicht der Inhalt einer
Anfrage, etwa ein abgeschicktes Formular. Die Schutzregeln sind keine vollwertige
WAF. Einzelheiten stehen in [`docs/schutzregeln.md`](docs/schutzregeln.md).

## Mit Claude steuern (MCP)

Strix bringt einen MCP-Server mit. Damit lässt es sich aus Claude (Claude Code,
Claude Desktop, claude.ai) und anderen MCP-Clients steuern: Ziele,
TCP-Weiterleitungen und Gruppen lesen, anlegen, ändern und entfernen, dazu
Zertifikate, Systemstatus, Statistik und DNS-Zonen lesen.

1. In Strix unter **„API und MCP“** einen API-Key anlegen. Es sind dieselben Keys
   wie für die API.
2. Den Client verbinden, für Claude Code etwa:

   ```bash
   claude mcp add --scope user --transport http strix https://strix.example.org/api/mcp \
     --header "Authorization: Bearer strix_…"
   ```

Fertige Konfigurationen für weitere Clients stehen in Strix auf derselben Seite
zum Kopieren, Einzelheiten in [`docs/mcp.md`](docs/mcp.md).

> [!WARNING]
> Jedes Werkzeug läuft mit allen Rechten des Keys: es kann Ziele entfernen, Updates
> einspielen, HAProxy neu starten und Einstellungen ändern.
> Geben Sie einen Key nur an Clients, denen Sie das zutrauen.

> [!NOTE]
> Claude Desktop und claude.ai verbinden sich aus der Cloud von Anthropic. Strix
> muss dafür über HTTPS aus dem Internet erreichbar sein. Claude Code verbindet
> sich vom eigenen Rechner aus und reicht im eigenen Netz.

## Aufbau

Drei Container und ein Ordner für die Daten:

```mermaid
flowchart LR
    Besucher([Besucher]) -->|80, 443| HAProxy
    Admin([Sie im Browser]) -->|7080 oder über die eigene Domain| Strix

    subgraph Server["Ihr Server"]
        HAProxy["strix-haproxy<br/>offizielles HAProxy-Abbild"]
        Strix["strix<br/>Oberfläche, acme.sh"]
        Postgres[("strix-postgres<br/>ohne Netz")]
        Daten[("data/")]
    end

    Strix -->|Docker-Socket: prüfen, neu laden, Updates| HAProxy
    Strix -->|Unix-Socket| Postgres
    HAProxy --> Ziele([Ihre Dienste])
    Strix --- Daten
    HAProxy --- Daten
```

| Container | Aufgabe |
|---|---|
| `strix` | Die Oberfläche. Schreibt `haproxy.cfg`, holt Zertifikate mit acme.sh, sammelt die Statistik |
| `strix-haproxy` | Das offizielle HAProxy-Abbild. Nimmt den Verkehr auf Port 80 und 443 an |
| `strix-postgres` | Die Datenbank: Konten, Einstellungen, Historie. Ohne Netz, nur über einen Unix-Socket erreichbar |

<details>
<summary><b>Was im Ordner <code>data/</code> liegt</b></summary>

| Unterordner | Inhalt |
|---|---|
| `strix/` | Schlüssel und Geheimnisse von Strix. Der Schlüssel darin darf sich nie ändern |
| `haproxy/` | `haproxy.cfg`, Zertifikate, Fehlerseiten |
| `acme/` | acme.sh mit Konto und Erneuerungseinträgen |
| `postgres/` | Die Datenbank |
| `log/` | Das Log von HAProxy, Quelle der Statistik |
| `run/` | Sockets von HAProxy und Postgres |

</details>

## Betrieb

### Aktualisieren

In der Oberfläche unter **„Updates“**. Aktualisiert wird nur Strix selbst.
Jede Fassung von Strix bringt feste, vorher geprüfte Fassungen von HAProxy und
acme.sh mit und stellt nach dem Start beides darauf um. Neue Fassungen dieser
Bestandteile kommen also mit dem nächsten Update von Strix, nicht von selbst. Ein
neues HAProxy prüft vor dem Tausch die vorhandene Konfiguration. Startet es
nicht, läuft das alte weiter.

**Selbsttätig:** Einmal am Tag zu einer festen Uhrzeit spielt Strix ein neues
Abbild von sich ein, wenn es eines gibt (Vorgabe: an). Die Oberfläche ist dabei
etwa eine Minute nicht erreichbar, HAProxy wenige Sekunden.

Wer HAProxy in einem eigenen Abbild betreibt (`HAPROXY_IMAGE` in der `.env`),
dessen Container tauscht Strix nicht. Eine von Hand eingespielte neuere Fassung
bleibt ebenfalls stehen.

Von Hand:

```bash
cd /opt/strix
docker compose pull && docker compose up -d
```

**Installationen aus der Zeit vor der Umbenennung** laufen nach einem Update des
Abbilds mit ihrer alten Compose-Datei weiter. Das aktuelle Installationsskript
stellt Container, Ordner (neu `/opt/strix`) und `.env` um. Ein selbst gewählter
Ordner bleibt. Während des Umstellens sind Ihre Ziele kurz nicht erreichbar.

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh
```

Metriken und API-Felder heißen schon nach dem Update des Abbilds neu, Metriken
beginnen mit `strix_`. Dashboards, Alarme und Skripte mit den alten Namen müssen
Sie anpassen. Die neuen Namen stehen in [`docs/strix-api.md`](docs/strix-api.md).

Wer CrowdSec benutzt hat, bekommt es beim ersten Start aus `haproxy.cfg` genommen, seine Daten bleiben in `data/crowdsec` liegen, bis man sie löscht.
Die beiden Container dazu entfernt das Installationsskript.

### Sichern

Unter **„Sicherung“** einen Ordner auf dem Server einstellen. Strix sichert dann
täglich oder auf Knopfdruck: Datenbank, Schlüssel, HAProxy mit Zertifikaten und
acme.sh.

**Verschlüsseln:** Auf derselben Seite unter „Verschlüsselung“ einen
Sicherungsschlüssel eintragen. Ab dann verschlüsselt Strix jedes Archiv mit gpg
(AES-256), die Datei heißt `….tar.gz.gpg`. Das empfiehlt sich immer, wenn der
Ordner auf einem Netzlaufwerk oder einem anderen Server liegt.

> [!WARNING]
> Das Archiv enthält private Schlüssel. Ohne Sicherungsschlüssel ist es nicht
> verschlüsselt: legen Sie es dann nur an einen Ort, auf den außer Ihnen
> niemand zugreift. Mit Sicherungsschlüssel gilt: ohne ihn lässt sich eine
> Sicherung nicht zurückspielen. Er steht in keinem Archiv, bewahren Sie ihn
> getrennt vom Server auf.

### Zurückspielen

**Über die Oberfläche:** Unter „Sicherung“, Karte „Sicherung zurückspielen“.
Ein Archiv auswählen oder hochladen, etwa beim Umzug auf einen neuen Server.
Ein verschlüsseltes Archiv entschlüsselt Strix mit dem gespeicherten
Sicherungsschlüssel und fragt nach ihm, wenn keiner gespeichert ist oder er
nicht passt. Strix sichert vorher den aktuellen Stand und stellt ihn wieder her,
wenn ein Schritt scheitert.

<details>
<summary><b>Von Hand</b>, wenn Strix nicht läuft</summary>

Auf einem Server mit Docker, in einem Ordner mit `docker-compose.yml`, in dem
Strix noch nicht läuft. Hier `/opt/strix`, die Sicherung liegt in
`/srv/strix-backup`:

```bash
cd /opt/strix

# 1. Archiv auspacken
mkdir /tmp/strix-restore
tar -xzf /srv/strix-backup/strix-backup-JJJJMMTT-HHMMSS.tar.gz -C /tmp/strix-restore

#    Ein verschlüsseltes Archiv (….tar.gz.gpg) stattdessen erst entschlüsseln:
#    read -rsp 'Sicherungsschlüssel: ' KEY && echo
#    printf '%s\n' "$KEY" | gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
#      -o /tmp/strix-backup.tar.gz -d /srv/strix-backup/strix-backup-JJJJMMTT-HHMMSS.tar.gz.gpg
#    unset KEY
#    tar -xzf /tmp/strix-backup.tar.gz -C /tmp/strix-restore && rm /tmp/strix-backup.tar.gz

# 2. Nur die Datenbank starten und einspielen
docker compose up -d --wait postgres
docker exec -i strix-postgres psql -U strix -d strix -q -v ON_ERROR_STOP=1 < /tmp/strix-restore/database.sql

# 3. Schlüssel, HAProxy und acme.sh in den Datenordner legen
mkdir -p data/strix data/haproxy data/acme
cp -a /tmp/strix-restore/data/. data/strix/
cp -a /tmp/strix-restore/haproxy/. data/haproxy/
cp -a /tmp/strix-restore/.acme.sh/. data/acme/
rm -rf /tmp/strix-restore

# 4. Starten
docker compose up -d
```

Danach sind Konten, Einstellungen, Ziele und Zertifikate wieder da.

</details>

### Umziehen

Den Datenordner an einen anderen Ort legen:

```bash
cd /opt/strix
docker compose down
mv data /srv/strix-data
echo "STRIX_STORAGE=/srv/strix-data" >> .env
docker compose up -d
```

Auf einen anderen Server geht es am einfachsten über eine Sicherung: dort Strix
installieren und das Archiv unter „Sicherung“ hochladen.

### Hochverfügbarkeit

Zwei Server mit je einer vollständigen Installation. Einer ist der
Hauptknoten, dort wird geändert. Der andere ist Folgeknoten: er bekommt nach
jeder Änderung `haproxy.cfg`, Zertifikate, Fehlerseiten und den Stand von
acme.sh und liefert damit aus, wenn der Hauptknoten ausfällt. Dazu kommen
Konten, Einstellungen, DNS-Zonen und API-Keys.

Zuerst auf beiden Servern unter „Allgemein“ den Enterprise-Modus einschalten,
dann erscheint „Abgleich“ in der Leiste.

1. Auf dem zweiten Server unter „Abgleich“ die Rolle „Folgeknoten“ wählen und
   einen Kopplungsschlüssel erzeugen.
2. Auf dem ersten Server unter „Abgleich“ die Rolle „Hauptknoten“ wählen und
   den Folgeknoten mit seiner Adresse (`http://<IP>:7080`) und dem Schlüssel
   eintragen.

Die Übertragung ist mit dem Kopplungsschlüssel verschlüsselt, auch ohne HTTPS.
Auf dem Folgeknoten lässt sich nichts davon ändern. Der erste Abgleich ersetzt
auch seine Konten: danach meldet man sich dort mit einem Konto des
Hauptknotens an.

> [!IMPORTANT]
> Strix gleicht ab, es schaltet nicht um. Welcher Server die gemeinsame Adresse
> hält, regelt keepalived oder ein Load Balancer davor. Statistik, Logs,
> Protokoll, Sicherung und Updates bleiben je Server, ebenso die Sperren auf Zeit
> aus den Schutzregeln.
> Einrichtung, ein Beispiel für keepalived und alle Grenzen:
> [`docs/hochverfuegbarkeit.md`](docs/hochverfuegbarkeit.md).

### Passwort vergessen

Sind die Adresse von Strix und ein SMTP-Konto eingerichtet, schickt die
Anmeldeseite einen Link per Mail. Ist die Authenticator-App verloren, ersetzt
bei der Anmeldung einer der Wiederherstellungscodes den Code aus der App
(„Wiederherstellungscode verwenden“). Danach unter „Konto“ neue Codes erzeugen
oder den zweiten Faktor neu einrichten. Sind auch die Codes weg, oder gibt es
keine Mail, auf dem Server:

```bash
docker exec -it strix strix-admin reset-password admin@example.org
```

Das setzt ein neues Passwort, schaltet den zweiten Faktor des Kontos ab (seine
Wiederherstellungscodes verfallen damit) und entfernt seine Passkeys. Alle Konten zeigt `docker exec -it strix strix-admin users`.

### Entfernen

**Mit dem Skript:** zeigt vorher, was es entfernt, und fragt nach. Mit
`--keep-data` bleiben die Daten liegen.

```bash
sh /opt/strix/install.sh --uninstall
```

**Nur mit Compose:**

```bash
cd /opt/strix
docker compose down
cd / && rm -rf /opt/strix   # löscht auch alle Daten und Zertifikate
docker image prune -a      # optional: nicht mehr benutzte Abbilder entfernen
```

Docker selbst und andere Container bleiben in beiden Fällen unberührt.

## Sicherheit

Was Sie wissen sollten, bevor Strix produktiv läuft:

1. **Port 7080 schließen.** Solange die Oberfläche keine eigene Domain hat,
   spricht sie unverschlüsselt auf Port 7080. Öffnen Sie ihn in der Firewall nur
   für Ihre eigene Adresse. Sobald Strix über seine Domain erreichbar ist:

   ```bash
   echo "STRIX_BIND=127.0.0.1" >> .env && docker compose up -d
   ```

   Danach ist Port 7080 von außen nicht mehr erreichbar.
2. **Der Docker-Socket ist eingebunden.** Darüber prüft Strix die Konfiguration,
   liest Logs und spielt Updates ein. Wer sich an Strix anmelden kann, hat damit
   Zugriff auf den Server. Vergeben Sie Konten entsprechend und schalten Sie den
   zweiten Faktor ein.
3. **Der Datenordner enthält private Schlüssel.** Das Installationsskript legt
   ihn so an, dass nur root ihn lesen kann. Bei Weg 1 und 3 erledigt das ein
   Befehl nach dem ersten Start:

   ```bash
   chmod 700 /opt/strix/data
   ```
4. **Strix öffnet keine Firewall.** Eine TCP-Weiterleitung ist von außen erst
   erreichbar, wenn die Firewall des Servers und die Ihres Anbieters den Port
   durchlassen.

Eine Sicherheitslücke gefunden? Bitte nicht als öffentliches Issue melden,
sondern wie in [`SECURITY.md`](SECURITY.md) beschrieben.

## Fehlerbehebung

<details>
<summary><b>Port 80 oder 443 ist belegt</b></summary>

Ein anderer Webserver lauscht schon. Wer es ist:

```bash
ss -tlnp | grep -E ':(80|443)\s'
```

Häufig ist es ein vorinstalliertes Apache oder nginx. Beenden und abschalten,
etwa mit `systemctl disable --now apache2`. Danach `docker compose up -d`.

</details>

<details>
<summary><b>Die Oberfläche öffnet sich nicht</b></summary>

1. Laufen die Container? `docker compose ps`
2. Was sagt Strix? `docker compose logs --tail 100 strix`
3. Lässt die Firewall Port 7080 durch? Bei vielen Anbietern gibt es zusätzlich
   eine Firewall in deren Konsole.
4. Haben Sie `STRIX_BIND=127.0.0.1` gesetzt und die Domain geht nicht mehr?
   Dann die Zeile aus `.env` entfernen und `docker compose up -d`. Die
   Oberfläche ist danach wieder auf Port 7080 erreichbar.

</details>

<details>
<summary><b>Ein Zertifikat lässt sich nicht ausstellen</b></summary>

- **Zeigt die Domain auf diesen Server?** Der Dialog eines Ziels zeigt, worauf
  sie auflöst. Ein neuer DNS-Eintrag braucht manchmal einige Minuten.
- **Ist Port 80 aus dem Internet erreichbar?** Let's Encrypt prüft darüber.
  Steht der Server nur im eigenen Netz, gibt es drei Wege: einen DNS-Anbieter
  mit API (Cloudflare, Hetzner, ein eigener Nameserver über RFC 2136,
  Infoblox), einen eigenen ACME-Server im Netz oder hochgeladene Zertifikate. Das alles steht
  unter „Zertifikate“: hochgeladen wird im ersten Reiter, DNS-Anbieter,
  ACME-Server und Herkunft stehen unter „Ausstellung“. Ein eigener ACME-Server
  und eigene Nameserver erscheinen im Enterprise-Modus („Allgemein“).
- **Zu viele Versuche?** Let's Encrypt begrenzt fehlgeschlagene Anträge. Zum
  Testen `STRIX_ACME_SERVER=letsencrypt_test` verwenden.
- Die Schritte jedes Vorgangs mit der genauen Meldung stehen unter „Logs“.

</details>

<details>
<summary><b>Läuft Strix unter Docker Desktop auf Mac oder Windows?</b></summary>

Nein. Strix und HAProxy brauchen das Netz des Hosts (`network_mode: host`), und
das gibt es nur unter Linux. Für die Entwicklung gibt es einen eigenen Stack,
der auch unter Docker Desktop läuft, siehe [`CONTRIBUTING.md`](CONTRIBUTING.md).

</details>

<details>
<summary><b>Ich habe schon eine <code>haproxy.cfg</code></b></summary>

Unter „Ziele“, „Konfiguration importieren“ lesen Sie sie ein. Eine Vorschau
zeigt, was übernommen wird. Was sich nicht genau abbilden lässt, steht mit Zeile
und Grund daneben.

</details>

## Dokumentation

Die ausführliche Dokumentation steht in [`docs/`](docs). Sie erklärt zu fast
jeder Entscheidung, warum sie so getroffen wurde.

| Dokument | Inhalt |
|---|---|
| [`docs/betrieb.md`](docs/betrieb.md) | Container, Volumes, Updates, Datenbank, Ersteinrichtung, Sicherung, ausgehende Verbindungen und Proxy |
| [`docs/reverse-proxy.md`](docs/reverse-proxy.md) | Ziele, Gruppen, Zertifikate, Wildcards, Sperren, Fehlerseiten, Statistik, Import |
| [`docs/reverse-proxy-api.md`](docs/reverse-proxy-api.md) | Die API für Skripte und andere Dienste |
| [`docs/mcp.md`](docs/mcp.md) | Der MCP-Server für Claude und andere Clients |
| [`docs/dns.md`](docs/dns.md) | DNS bei Cloudflare, Hetzner, einem eigenen Nameserver (RFC 2136) und Infoblox |
| [`docs/schutzregeln.md`](docs/schutzregeln.md) | Schutzregeln: Angriffsmuster, Sperren auf Zeit, Bot-Prüfung, Grenzen |
| [`docs/protokoll.md`](docs/protokoll.md) | Protokoll: Lesen, Export, Weiterleitung an ein SIEM (Syslog, HTTP), Aufbewahrung |
| [`docs/hochverfuegbarkeit.md`](docs/hochverfuegbarkeit.md) | Hochverfügbarkeit: Hauptknoten und Folgeknoten, Abgleich, gemeinsame Adresse, Grenzen |
| [`docs/i18n.md`](docs/i18n.md) | Übersetzungen der Oberfläche |

## Mitmachen

Fehler und Wünsche gerne als [Issue](https://github.com/tjorvenhu/strix/issues).
Wie man Strix lokal entwickelt, testet und das Abbild baut, steht in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## Lizenz

Copyright (C) 2026 Tjorven Hüther

Strix ist freie Software unter der [GNU Affero General Public License,
Version 3](LICENSE) (AGPL-3.0). Jeder darf Strix benutzen, ändern und
weitergeben. Wer eine geänderte Fassung weitergibt oder anderen über ein Netz
zur Benutzung anbietet, muss ihnen den Quelltext dieser Fassung unter derselben
Lizenz zugänglich machen. Eine Gewährleistung gibt es nicht.

<details>
<summary><b>Lizenzen Dritter</b></summary>

- Die mitgelieferte Länder-Tabelle stammt von [DB-IP](https://db-ip.com)
  („IP to Country Lite“, CC BY 4.0). Neue Stände holt Strix selbst von dort.
- Die Flaggen stammen aus [`flag-icons`](https://github.com/lipis/flag-icons) (MIT).
- Die Zeichen von Hetzner und Cloudflare stammen aus
  [Simple Icons](https://simpleicons.org) (CC0). Die Marken gehören ihren
  Inhabern. Strix steht mit keinem der beiden in Verbindung.
- Infoblox und BIND sind Marken ihrer Inhaber. Strix spricht ihre
  Schnittstellen an und steht mit keinem der beiden in Verbindung.
- HAProxy ist eine Marke ihres Inhabers. Das Zeichen steht in der Oberfläche nur,
  um das Programm zu kennzeichnen. Strix steht mit dem Inhaber nicht in Verbindung.

</details>
