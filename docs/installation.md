# Installation und Betrieb

**Deutsch** · [English](installation.en.md) · [Zurück zur Übersicht](../README.md)

Wer nur schnell starten will: [Schnellstart](../README.md#schnellstart), drei
Befehle. Hier steht alles Weitere.

- [Voraussetzungen](#voraussetzungen)
- [Arbeitsspeicher und Speicherplatz](#arbeitsspeicher-und-speicherplatz)
- [Weg 1: Nur mit Docker Compose](#weg-1-nur-mit-docker-compose)
- [Weg 2: Mit dem Installationsskript](#weg-2-mit-dem-installationsskript)
- [Weg 3: Portainer, Dockge und andere Oberflächen](#weg-3-portainer-dockge-und-andere-oberflächen)
- [Firmennetz: Firewall und Proxy](#firmennetz-firewall-und-proxy)
- [Erste Schritte](#erste-schritte)
- [Einstellungen](#einstellungen)
- [Betrieb](#betrieb): [Aktualisieren](#aktualisieren), [Sichern](#sichern), [Zurückspielen](#zurückspielen), [Umziehen](#umziehen), [Umzug von einem HAProxy auf dem Host](#umzug-von-einem-haproxy-auf-dem-host), [Hochverfügbarkeit](#hochverfügbarkeit), [Passwort vergessen](#passwort-vergessen), [Entfernen](#entfernen)
- [Fehlerbehebung](#fehlerbehebung)

## Voraussetzungen

| Was | Warum |
|---|---|
| Ein **Linux**-Server, `amd64` oder `arm64` | Strix und HAProxy laufen im Netz des Hosts. Das geht nur unter Linux, nicht mit Docker Desktop auf Mac oder Windows |
| **Docker** mit dem **Compose-Plugin** (Compose v2) | `docker compose version` zeigt, ob es da ist. 2.20 oder neuer ist empfohlen |
| Ports **80** und **443** frei | Dort lauscht HAProxy. Für HTTP/3 zusätzlich 443 über UDP. Läuft dort schon ein HAProxy, das Strix ablösen soll: [Umzug](#umzug-von-einem-haproxy-auf-dem-host) |
| Port **7080** erreichbar | Für die Einrichtung. Danach lässt er sich schließen, siehe [Sicherheit](../README.md#sicherheit) |
| Für Zertifikate von Let's Encrypt: Port 80 aus dem Internet erreichbar | Let's Encrypt prüft jede Domain über Port 80. Steht der Server nur im eigenen Netz, geht es über DNS-01 |
| Ausgehend HTTPS (TCP 443) | Für Abbilder, Zertifikate, Updates und, wenn eingeschaltet, die öffentlichen Sperrlisten. Welche Hosts genau: [Firmennetz](#firmennetz-firewall-und-proxy) |
| **1 GB** Arbeitsspeicher | Der Stack selbst braucht rund 250 MB, siehe [Arbeitsspeicher und Speicherplatz](#arbeitsspeicher-und-speicherplatz) |

## Arbeitsspeicher und Speicherplatz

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

## Weg 1: Nur mit Docker Compose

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
[`docker-compose.yml`](../docker-compose.yml).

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
    image: ${HAPROXY_IMAGE:-haproxy:3.4.11}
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

## Weg 2: Mit dem Installationsskript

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
| `--force` | `STRIX_FORCE=1` | | Auch starten, wenn Port 80 oder 443 belegt ist. HAProxy beginnt dann auf 8080 und 8443 |
| `--yes` | `STRIX_YES=1` | | Nichts nachfragen, Vorgaben nehmen |
| `--uninstall` | | | Strix wieder entfernen, siehe [Entfernen](#entfernen) |

Beispiel mit Optionen:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh -s -- --dir /srv/strix --port 9000
```

Wo die Daten liegen, entscheidet die erste Installation. Ein späterer Lauf
ändert das nicht.

</details>

## Weg 3: Portainer, Dockge und andere Oberflächen

Strix ist ein gewöhnlicher Compose-Stack. Legen Sie in Ihrer Oberfläche einen
neuen Stack an und fügen Sie den Inhalt von
[`docker-compose.yml`](../docker-compose.yml) ein.

> [!IMPORTANT]
> Setzen Sie dabei die Variable `STRIX_STORAGE` auf einen festen Pfad, etwa
> `/opt/strix/data`. Ohne sie legt die Oberfläche die Daten relativ zu ihrem
> eigenen Arbeitsordner ab, und dort sind sie schwer zu finden und zu sichern.

## Firmennetz: Firewall und Proxy

Lässt die Firewall ausgehend nur Freigegebenes durch, braucht der Server vor
allem HTTPS (TCP 443) zu diesen Hosts:

- **Abbilder:** `ghcr.io`, `pkg-containers.githubusercontent.com`,
  `registry-1.docker.io`, `auth.docker.io`, `production.cloudfront.docker.com`,
  `production.cloudflare.docker.com`
- **Zertifikate:** `acme-v02.api.letsencrypt.org`, bei DNS-01 dazu
  die API des DNS-Anbieters (etwa `api.cloudflare.com` oder
  `api.hetzner.cloud`, alle in [`betrieb.md`](betrieb.md), „Zertifikate und DNS“). Mit einem eigenen Nameserver (RFC 2136) stattdessen
  Port 53 (TCP und UDP) dorthin, mit Infoblox Port 443 zur Appliance
- **Herkunft von Adressen:** `download.db-ip.com` (Länder, Netzbetreiber), `raw.githubusercontent.com` (VPN, Rechenzentren), `check.torproject.org` (Tor)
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
[`betrieb.md`](betrieb.md#ausgehende-verbindungen-firmennetz-firewall-proxy).

## Erste Schritte

Nach dem Start öffnet `http://<IP-des-Servers>:7080` den Assistenten:

| Schritt | Was passiert |
|---|---|
| **1. Konto** | Sie legen das erste Konto an, mit dem Sie Strix verwalten |
| **2. Erreichbarkeit** | Aus dem Internet erreichbar oder nur im eigenen Netz? Davon hängt ab, wie Zertifikate entstehen |
| **3. DNS** (nur im eigenen Netz) | Ihr DNS-Anbieter mit seinem Zugang: Hetzner, Cloudflare, IONOS, netcup, INWX, deSEC, OVHcloud, Route 53, Azure DNS, DigitalOcean, ein eigener Nameserver (RFC 2136) oder Infoblox. Bei jedem anderen legen Sie einmal einen CNAME-Eintrag an, oder Sie wählen einen eigenen ACME-Server oder laden Zertifikate hoch |
| **4. Adresse** | Die Domain für Strix selbst, etwa `strix.example.org`. Strix zeigt den nötigen DNS-Eintrag |
| **5. Einrichten** | Strix stellt das Zertifikat aus und ist danach per HTTPS erreichbar |

Alles Weitere hat seine Seite und Zeit: Mails unter „Benachrichtigungen“, DNS-Anbieter unter „DNS“, ein eigener ACME-Server unter „Zertifikate“.

Wenn Sie Strix danach zum ersten Mal unter seiner Adresse öffnen, bietet ein Fenster an, einen Passkey oder den zweiten Faktor einzurichten. Erst dort, weil Ihr Passwortmanager die Anmeldung dann für die richtige Adresse speichert.

Scheitert ein Schritt, bleibt das Konto bestehen. Sie können die Eingaben
ändern und es erneut versuchen, oder später weitermachen: die Übersicht erinnert
daran.

**Danach:** „Ziel anlegen“, „Reverse-Proxy“, und dann zwei Dinge: die Domain und der Dienst
dahinter. Um Zertifikat und Konfiguration kümmert sich Strix.

> [!TIP]
> Zum Ausprobieren ohne das Kontingent von Let's Encrypt: `STRIX_ACME_SERVER=letsencrypt_test`
> in `.env` setzen. Die Zertifikate sind dann nicht gültig, aber jeder Ablauf
> lässt sich testen.

## Wenn Sie mehr brauchen

**Ein DNS-Anbieter, den Strix nicht kennt.** Unter „Zertifikate“, „Ausstellung“ richten Sie einen CNAME-Eintrag für Zertifikate
ein. Strix zeigt, was Sie einmal bei Ihrem Anbieter eintragen. Der Eintrag zeigt in eine Domain,
die Strix verwaltet, oder zu einem acme-dns-Server. Danach erneuern sich die Zertifikate von selbst.

<img src="images/de/cname.webp" alt="Zertifikate über einen CNAME-Eintrag: Name und Ziel zum Kopieren, Strix bestätigt, dass der Eintrag stimmt" width="100%">

**Anmeldung mit dem Firmenkonto (OIDC).** Schalten Sie unter „Allgemein“ die Enterprise-Funktion „Anmeldung über OIDC“ ein. Dann
gibt es unter „Benutzer“ den Reiter „Anbieter“:

1. Beim Anbieter eine Anwendung mit der Rückkehradresse anlegen, die Strix dort anzeigt. Eine reicht für alle Websites.
2. In Strix Adresse, Client-ID und Client-Secret eintragen und die Probe-Anmeldung starten (Kolben in der Zeile). Strix zeigt, was der Anbieter schickt, und ändert noch nichts.
3. Einschalten. Wer sich zum ersten Mal anmeldet, darf nichts, bis eine Benutzergruppe ihm etwas freigibt.

Der Anbieter muss die E-Mail-Adresse als bestätigt melden, sonst entstehen keine neuen Konten. Mindestens ein
Konto mit Passwort bleibt immer bestehen, falls der Anbieter ausfällt.

**SSH oder ein anderer Port erst nach der Anmeldung.** Unter „Captive Portal“ einschalten und die Domain
der Anmeldeseite eintragen, dann beim Ziel unter „Zugriff“ auswählen, wer darüber hineindarf. Näheres:
[`captive-portal.md`](captive-portal.md).

**Ein Load Balancer davor.** Spricht er das PROXY-Protokoll, tragen Sie seine Adressen unter „HAProxy“,
„Globale Einstellungen“ ein. Sonst sieht Strix bei jedem Besucher nur die Adresse des Load Balancers.

## Einstellungen

Alle Angaben in `.env` neben `docker-compose.yml` sind freiwillig. Eine Vorlage
mit Erklärungen steht in [`.env.example`](../.env.example). Nach einer Änderung:
`docker compose up -d`.

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `STRIX_PORT` | `7080` | Port der Oberfläche |
| `STRIX_BIND` | `0.0.0.0` | Adresse, auf der die Oberfläche lauscht. Mit `127.0.0.1` ist sie nur noch über ihre Domain erreichbar. Mit einer anderen Adresse des Servers ist sie nur dort erreichbar und nicht mehr über ihre Domain: das Ziel der Oberfläche zeigt auf `127.0.0.1` |
| `STRIX_STORAGE` | `./data` | Ordner aller Daten auf dem Server |
| `TZ` | `Europe/Berlin` | Zeitzone für Anzeigen und geplante Updates |
| `STRIX_ACME_SERVER` | `letsencrypt` | Vorgabe der Zertifizierungsstelle: `letsencrypt`, `letsencrypt_test`, `zerossl` oder die Adresse eines ACME-Verzeichnisses. Ein eigener ACME-Server unter „Allgemein“ geht vor |
| `HAPROXY_IMAGE` | `haproxy:3.4.11` | Abbild von HAProxy. Ein Abbild aus einem anderen Repository tauscht Strix nie aus |
| `STRIX_IMAGE` | `ghcr.io/tjorvenhu/strix:latest` | Abbild von Strix |

Alles andere stellen Sie in der Oberfläche ein, unter „Einstellungen“ und
„Zugriff“.

## Betrieb

### Aktualisieren

In der Oberfläche unter **„Updates“**. Aktualisiert wird nur Strix selbst.
Jede Fassung von Strix bringt eine feste, vorher geprüfte Fassung von HAProxy mit
und stellt nach dem Start darauf um. Ein neues HAProxy kommt also mit dem nächsten
Update von Strix, nicht von selbst. Es prüft vor dem Tausch die vorhandene Konfiguration. Startet es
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
Sie anpassen. Die neuen Namen stehen in [`strix-api.md`](strix-api.md).

Wer CrowdSec benutzt hat, bekommt es beim ersten Start aus `haproxy.cfg` genommen, seine Daten bleiben in `data/crowdsec` liegen, bis man sie löscht.
Die beiden Container dazu entfernt das Installationsskript.

### Sichern

Unter **„Sicherung“** einen Ordner auf dem Server einstellen. Strix sichert dann
täglich oder auf Knopfdruck: Datenbank, Schlüssel, HAProxy, Zertifikate und die
Konten bei der Zertifizierungsstelle.

**HAProxy ohne Strix:** Auf derselben Seite lässt sich ein Archiv laden, mit dem
HAProxy allein startet: Konfiguration, Zertifikate, Fehlerseiten, eine
`docker-compose.yml` und eine Anleitung. Ohne Strix erneuert dann niemand die
Zertifikate. Das Archiv enthält private Schlüssel.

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

# 3. Schlüssel, HAProxy und Zertifikate in den Datenordner legen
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

### Umzug von einem HAProxy auf dem Host

Auf dem Server läuft schon ein HAProxy, etwa als Dienst unter systemd mit
Zertifikaten von acme.sh. Strix übernimmt es als Ganzes: Konfiguration,
Zertifikate, Fehlerseiten und die Erneuerung. Es wird kein Zertifikat neu
beantragt. Beide laufen zunächst nebeneinander, erst am Ende übergibt das alte.

**1. Strix daneben installieren.** Das Skript hält an, wenn Port 80 oder 443 belegt
ist, deshalb mit `--force`:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh -s -- --force
```

HAProxy von Strix beginnt dann von selbst auf anderen Ports, 8080 statt 80 und 8443
statt 443, und nimmt dem alten keine Verbindung weg. Mit Docker Compose allein ist
es genauso. Im Assistenten legen Sie nur das Konto an und wählen dann „Später“.

**2. Das Archiv auf dem alten Server erzeugen.** Der Befehl liest nur:

```bash
sudo tar -czhf haproxy-takeover.tar.gz -C / etc/haproxy root/.acme.sh
```

Liegen Zertifikate oder andere Dateien woanders, hängen Sie den Pfad ohne ersten
Schrägstrich an, etwa `etc/ssl/haproxy`. Die Vorschau sagt, was fehlt. Das Archiv
enthält private Schlüssel: löschen Sie es danach.

**3. Hochladen und ansehen.** Unter „Ziele“, Menü „…“, „HAProxy vom Host übernehmen“.
Die Vorschau zeigt jeden Eintrag, was Strix anpasst, was nur lesbar bleibt, welche
Zertifikate Strix erneuern kann und ob HAProxy die Datei annimmt. „Zuerst zur Probe
auf anderen Ports“ ist vorgeschlagen, solange das alte HAProxy läuft.

**4. Prüfen.** Jedes Ziel lässt sich über den Probeport aufrufen, ohne DNS zu ändern:

```bash
curl --connect-to ::127.0.0.1:8443 https://app.example.org/
```

Im Browser geht es mit einem Chromium, das jede Verbindung umlenkt:

```bash
chromium --user-data-dir=/tmp/probe --host-resolver-rules="MAP *:443 <IP-des-Servers>:8443"
```

`--resolve` oder ein Eintrag in `/etc/hosts` mit dem Port in der Adresse reichen nicht: der
Browser schickt den Port dann im Namen mit, und HAProxy erkennt die Domain nicht.

**5. Übergeben.** Unter „Ziele“ auf „Auf die eigentlichen Ports umstellen“. Ab jetzt
nehmen beide neue Verbindungen an und antworten gleich. Danach das alte weich
beenden. `systemctl stop` allein bricht laufende Verbindungen ab, deshalb zuerst das
Signal umstellen:

```bash
sudo mkdir -p /run/systemd/system/haproxy.service.d
printf '[Service]\nKillSignal=SIGUSR1\nTimeoutStopSec=10min\n' | sudo tee /run/systemd/system/haproxy.service.d/soft.conf
sudo systemctl daemon-reload
sudo systemctl disable --now haproxy
```

Der Befehl kehrt zurück, wenn die letzte offene Verbindung zu ist, spätestens nach
zehn Minuten. Schalten Sie zuletzt den Zeitplan von acme.sh ab
(`sudo /root/.acme.sh/acme.sh --uninstall-cronjob`): er erneuerte weiter und könnte
das alte HAProxy wieder starten. Ab jetzt erneuert Strix.

**Zurück auf das alte.** Solange es installiert ist, geht der Weg genauso rückwärts:

```bash
sudo systemctl enable --now haproxy
docker compose -f /opt/strix/docker-compose.yml stop strix
docker compose -f /opt/strix/docker-compose.yml stop -t 600 haproxy
```

Das Abbild von HAProxy beendet sich bei `stop` von selbst weich. Strix vorher
anzuhalten verhindert, dass es HAProxy wieder startet.

**Wie groß ist die Lücke?** Gemessen im Dezember 2026 mit Debian 13, HAProxy 3.0 unter
systemd und HAProxy 3.4 von Strix im selben Netz, bei rund 4.000 Anfragen in der Sekunde
über HTTP und HTTPS, mit neuen und mit stehenden Verbindungen:

| Schritt | Anfragen | Fehler |
|---|---|---|
| Umstellen von den Probeports, beide laufen | 115.115 | 0 |
| Altes weich beenden, drei Durchgänge | 230.676 | 0 |
| Altes mit `systemctl stop` ohne die Umstellung des Signals | 78.488 | 32 abgebrochen |
| Rückweg: altes starten, HAProxy von Strix anhalten | 83.363 | 2 abgebrochen |

Die zwei Abbrüche auf dem Rückweg trafen stehende Verbindungen, die HAProxy beim
Beenden schloss, während die nächste Anfrage kam. Das kann auch auf dem Hinweg
vorkommen, Browser wiederholen solche Anfragen meist von selbst. Nicht gemessen ist HTTP/3: eine
bestehende Verbindung darüber kann beim Übergang abreißen, der Browser baut sie neu auf.
Voraussetzung ist, dass beide HAProxy als root starten. Mit Docker im rootless-Modus oder
mit `userns-remap` teilen sie sich die Ports nicht, dann muss das alte zuerst weg.

**Über einen zweiten Server** geht es ohne Probeports: dort ist 80 und 443 frei. Strix
installieren, Archiv hochladen, übernehmen, mit `curl --connect-to ::<neue IP>:443 …`
prüfen, dann die DNS-Einträge oder die IP-Adresse umziehen. Achten Sie auf drei Dinge:
Ziele auf `127.0.0.1` liegen weiter auf dem alten Server, eine feste Adresse in einer
`bind`-Zeile muss es auf dem neuen geben, und Zertifikate mit Prüfung über Port 80
lassen sich erst erneuern, wenn die Domains auf den neuen Server zeigen. Wie lange beide
Server antworten müssen, bestimmt die TTL Ihrer DNS-Einträge.

### Hochverfügbarkeit

Zwei Server mit je einer vollständigen Installation. Einer ist der
Hauptknoten, dort wird geändert. Der andere ist Folgeknoten: er bekommt nach
jeder Änderung die Konfiguration, Zertifikate, Fehlerseiten und die Konten bei der
Zertifizierungsstelle und liefert damit aus, wenn der Hauptknoten ausfällt. Dazu kommen
Konten, Einstellungen, DNS-Zonen, CNAME-Wege und API-Keys.

Beide Server brauchen dieselbe Fassung von Strix. Zuerst auf beiden unter „Allgemein“ die Enterprise-Funktion „Abgleich“ einschalten,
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
> [`hochverfuegbarkeit.md`](hochverfuegbarkeit.md).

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
Wiederherstellungscodes verfallen damit) und entfernt seine Passkeys. Alle Konten zeigt `docker exec -it strix strix-admin users`. Kommen Sie über einen Anbieter (OIDC) nicht mehr herein, schaltet `docker exec -it strix strix-admin disable-oidc` ihn aus.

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
  Steht der Server nur im eigenen Netz, gibt es vier Wege: einen DNS-Anbieter
  mit API, einen CNAME-Eintrag, den Sie bei einem beliebigen Anbieter einmal anlegen,
  einen eigenen ACME-Server im Netz oder hochgeladene Zertifikate. Das alles steht
  unter „Zertifikate“: hochgeladen wird im ersten Reiter, DNS-Anbieter, CNAME-Eintrag,
  ACME-Server und Herkunft stehen unter „Ausstellung“. Ein eigener ACME-Server
  und eigene Nameserver sind Enterprise-Funktionen und erscheinen, wenn Sie sie unter „Allgemein“ einschalten.
- **Zu viele Versuche?** Let's Encrypt begrenzt fehlgeschlagene Anträge. Zum
  Testen `STRIX_ACME_SERVER=letsencrypt_test` verwenden.
- Die Schritte jedes Vorgangs mit der genauen Meldung stehen unter „Logs“.

</details>

<details>
<summary><b>Läuft Strix unter Docker Desktop auf Mac oder Windows?</b></summary>

Nein. Strix und HAProxy brauchen das Netz des Hosts (`network_mode: host`), und
das gibt es nur unter Linux. Für die Entwicklung gibt es einen eigenen Stack,
der auch unter Docker Desktop läuft, siehe [`CONTRIBUTING.md`](../CONTRIBUTING.md).

</details>

<details>
<summary><b>Ich habe schon eine <code>haproxy.cfg</code></b></summary>

Unter „Ziele“, „Konfiguration importieren“ lesen Sie sie ein. Eine Vorschau
zeigt, was übernommen wird. Was sich nicht genau abbilden lässt, steht mit Zeile
und Grund daneben.

</details>
