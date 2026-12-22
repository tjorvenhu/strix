<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/tyto-logo-white.svg">
  <img src="public/tyto-logo.svg" alt="Tyto" width="240">
</picture>

### HAProxy with a web interface. One server, one command, done.

Create domains, certificates and redirects in your browser.<br>
Tyto sets up HAProxy, Let's Encrypt and the base configuration by itself, CrowdSec as a WAF on request.

[![Build](https://github.com/tjorvenhu/tyto/actions/workflows/image.yml/badge.svg?branch=main)](https://github.com/tjorvenhu/tyto/actions/workflows/image.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Image](https://img.shields.io/badge/ghcr.io-tjorvenhu%2Ftyto-2a7d5f?logo=docker&logoColor=white)](https://github.com/tjorvenhu/tyto/pkgs/container/tyto)
![Platforms](https://img.shields.io/badge/platform-linux%2Famd64%20%7C%20linux%2Farm64-555)
![HAProxy](https://img.shields.io/badge/HAProxy-LTS-1f6feb)

[Deutsch](README.md) · **English**

</div>

---

<p align="center">
  <img src="docs/images/uebersicht.jpg" alt="The Tyto overview with live traffic, certificates and inventory" width="49%">
  <img src="docs/images/schutzregeln.jpg" alt="Protection rules: attack patterns, bans and bot check (German interface)" width="49%">
</p>
<p align="center">
  <img src="docs/images/ziele.jpg" alt="All targets in one list (German interface)" width="49%">
  <img src="docs/images/fehlerseiten.jpg" alt="Error pages in Tyto with preview" width="49%">
</p>

## Contents

- [What is Tyto?](#what-is-tyto)
- [Features](#features)
- [Quick start](#quick-start)
- [Installation](#installation)
  - [Requirements](#requirements)
  - [Memory and disk space](#memory-and-disk-space)
  - [Option 1: Docker Compose only](#option-1-docker-compose-only)
  - [Option 2: Install script](#option-2-install-script)
  - [Option 3: Portainer, Dockge and other UIs](#option-3-portainer-dockge-and-other-uis)
  - [Corporate networks: firewall and proxy](#corporate-networks-firewall-and-proxy)
- [First steps](#first-steps)
- [Configuration](#configuration)
- [CrowdSec (WAF)](#crowdsec-waf)
- [Control with Claude (MCP)](#control-with-claude-mcp)
- [Architecture](#architecture)
- [Operations](#operations)
- [Security](#security)
- [Troubleshooting](#troubleshooting)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## What is Tyto?

> This project used to be called Tyto. The image, containers, folders and environment
> variables are still named `tyto`, so existing installations keep working.

Tyto is a web interface for [HAProxy](https://www.haproxy.org). It runs as a
small Docker stack on the server that should be your reverse proxy. In the
browser you decide which domain points where. Tyto writes the configuration,
has HAProxy check it, reloads and fetches the certificates.

- **No configuration knowledge required.** A wizard guides you through the
  setup. At the end, Tyto itself is reachable over HTTPS.
- **`haproxy.cfg` stays the source of truth.** Tyto reads the file on every
  request and only writes between its own markers. Anything you add by hand
  next to them stays untouched.
- **Safe changes.** HAProxy checks every change before it takes effect. If
  HAProxy rejects it, the previous configuration stays active.

> [!NOTE]
> The web interface is available in German and English. You can switch the
> language on the login page and per account.

## Features

<table>
<tr>
<td width="50%" valign="top">

**Reverse proxy**
- Domains to a target on your network, with certificate
- Load balancing across several targets, with weights and sticky sessions
- HTTP redirects (301, 302)
- TCP forwarding for any port, for example databases
- Path rules: one path of the same domain to another port
- Groups, for example "Websites" and "Internal"
- Import an existing `haproxy.cfg` with a preview

</td>
<td width="50%" valign="top">

**Certificates and DNS**
- Let's Encrypt via acme.sh, renewed automatically
- Wildcard certificates via DNS-01
- Connect zones at Cloudflare and Hetzner
- Your own name server over RFC 2136 (BIND with a TSIG key)
- Infoblox through the WAPI (not yet tried against a real appliance)
- Create the DNS record for a target in the same step
- See in the dialog where a domain currently points
- Servers on a private network only: every certificate via DNS-01
- Your own ACME server, for example step-ca on your network
- Upload certificates if Tyto should not request any
- Add your own certificate authorities: targets with a certificate from an internal CA are verified instead of connected unverified
- Your own DNS server: Tyto tells you the records instead of creating them

</td>
</tr>
<tr>
<td valign="top">

**Protection and appearance**
- Block attack patterns, ban repeated hits: in HAProxy itself, without another container
- Bot check in the browser, for selected targets, during surges or for everyone, without a third party
- WAF with CrowdSec (experimental, on request): for all targets or single ones, attacks are rejected with 403
- Ban and allow addresses, events per target, OWASP rules if you want them
- Block addresses, countries and too many requests (access protection)
- Allow domains only for specific IP addresses
- Password prompt in front of a domain, served by HAProxy itself
- Error pages: standard, custom design, or your own HTML file
- Accounts with password, second factor and passkeys

</td>
<td valign="top">

**Operations**
- Overview in sections you can reorder, collapse and hide
- Statistics: requests, status codes, response times, countries, plus CrowdSec
- History of every operation with its steps
- The HAProxy and CrowdSec logs in your browser, with search and filters
- Versions of `haproxy.cfg`: the last 50 states, compare with today, restore
- Audit log: who changed what and when, with filters and export (CSV, JSON Lines)
- Audit log forwarding to a SIEM: syslog (UDP, TCP, TLS) and HTTP, for example Splunk HEC
- Tyto updates on click or automatically, with tested versions of HAProxy, acme.sh and CrowdSec
- Daily backups, optionally encrypted, and restore from the web interface
- High availability: a second server takes over configuration and certificates
- Email alerts on outages, expiring certificates and errors
- The same alerts to Slack, Mattermost, Discord, Microsoft Teams, Telegram or a signed webhook
- API with tokens for scripts and other services
- External monitoring: health endpoint with a verdict per check, metrics for Prometheus
- MCP server: control Tyto from Claude and other AI clients
- Web interface in German and English
- Your own logo, name and accent color to present Tyto as your own tool

</td>
</tr>
</table>

## Quick start

On a Linux server with Docker, as root:

```bash
mkdir -p /opt/tyto && cd /opt/tyto
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/tyto/main/docker-compose.yml
docker compose up -d
```

Then open `http://<server-ip>:7080` in your browser. The wizard takes care of
the rest.

> [!TIP]
> No Docker yet? Use the [install script](#option-2-install-script). It
> installs Docker as well.

## Installation

### Requirements

| What | Why |
|---|---|
| A **Linux** server, `amd64` or `arm64` | Tyto and HAProxy use the host network. That only works on Linux, not with Docker Desktop on Mac or Windows |
| **Docker** with the **Compose plugin** (Compose v2) | `docker compose version` shows whether it is installed. 2.20 or newer is recommended |
| Ports **80** and **443** free | HAProxy listens there. For HTTP/3, also 443 over UDP |
| Port **7080** reachable | For the setup. You can close it afterwards, see [Security](#security) |
| For Let's Encrypt certificates: port 80 reachable from the internet | Let's Encrypt validates every domain over port 80. On a private network, certificates use DNS-01 instead |
| Outbound HTTPS (TCP 443) | For images, certificates, updates and the CrowdSec rules. The exact hosts: [Corporate networks](#corporate-networks-firewall-and-proxy) |
| **1 GB** of memory without CrowdSec, **2 GB** with | The stack itself needs about 250 MB without and about 390 MB with CrowdSec, see [Memory and disk space](#memory-and-disk-space) |

### Memory and disk space

Measured with `docker stats` on an idle test installation (amd64, November
2026). The figures are guidance, not a promise: they depend on the number of
connections and on traffic.

| Container | Memory | Without CrowdSec | With CrowdSec |
|---|---|:---:|:---:|
| Tyto (web interface, scheduler) | about 120 MB | yes | yes |
| HAProxy | about 95 MB | yes | yes |
| Postgres | about 35 MB | yes | yes |
| CrowdSec (detection, WAF) | 100 to 130 MB | | yes |
| CrowdSec bouncer | about 10 MB | | yes |
| **Total** | | **about 250 MB** | **about 390 MB** |

- **Without CrowdSec** (the default): about 250 MB. A
  server with 1 GB is enough, operating system and Docker included.
- **With CrowdSec** (`--crowdsec` at install time): about 390 MB, roughly 140 MB more. A server
  with 2 GB is the comfortable size. Both containers run and hold their memory
  even while CrowdSec checks no target yet. Switched off in the web interface
  ("Switch off CrowdSec") they are stopped and use nothing.
- **What raises the need:** many concurrent connections (HAProxy), heavy
  traffic and the community blocklist (CrowdSec), the OWASP rules in "Report
  only" or "Block hits" mode. During an update or a backup a helper container
  runs briefly.
- **Measure it yourself:** `docker stats --no-stream` shows the usage of every
  container.

On disk the images take about 1.1 GB without and about 1.7 GB with CrowdSec.
On top comes the data in `data/` (database, certificates, logs, CrowdSec
rules): about 100 MB freshly installed, growing with logs and statistics.
Before an update the new image briefly sits next to the old one.

### Option 1: Docker Compose only

No script, exactly one file. These steps work on any Linux with Docker.

**1. Install Docker** if it is missing. The guide for your distribution is at
[docs.docker.com/engine/install](https://docs.docker.com/engine/install/).
On Debian and Ubuntu, Docker's official script works too:

```bash
curl -fsSL https://get.docker.com | sh
```

**2. Create a folder for Tyto** and change into it:

```bash
mkdir -p /opt/tyto && cd /opt/tyto
```

**3. Download `docker-compose.yml`:**

```bash
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/tyto/main/docker-compose.yml
```

<details>
<summary><b>Without downloading:</b> the file to paste</summary>

Create the file with `nano docker-compose.yml` and paste this. The full
version with comments is [`docker-compose.yml`](docker-compose.yml).

```yaml
name: tyto

services:
  tyto:
    image: ${TYTO_IMAGE:-ghcr.io/tjorvenhu/tyto:latest}
    container_name: tyto
    restart: unless-stopped
    network_mode: host
    environment:
      PORT: ${TYTO_PORT:-7080}
      HOSTNAME: ${TYTO_BIND:-0.0.0.0}
      TZ: ${TZ:-Europe/Berlin}
      TYTO_ACME_SERVER: ${TYTO_ACME_SERVER:-letsencrypt}
      TYTO_COMPOSE_PROFILES: ${COMPOSE_PROFILES:-}
      TYTO_SPOA_PORT: ${TYTO_SPOA_PORT:-7423}
    depends_on:
      postgres:
        condition: service_healthy
    volumes:
      - ${TYTO_STORAGE:-./data}/tyto:/data
      - ${TYTO_STORAGE:-./data}/haproxy:/etc/haproxy
      - ${TYTO_STORAGE:-./data}/run/haproxy:/run/haproxy
      - ${TYTO_STORAGE:-./data}/log:/var/log/haproxy
      - ${TYTO_STORAGE:-./data}/acme:/root/.acme.sh
      - ${TYTO_STORAGE:-./data}/crowdsec:/crowdsec
      - ${TYTO_STORAGE:-./data}/run/postgres:/var/run/postgresql
      - /var/run/docker.sock:/var/run/docker.sock

  postgres:
    image: postgres:17-alpine
    container_name: tyto-postgres
    restart: unless-stopped
    network_mode: none
    command: >-
      postgres -c listen_addresses='' -c shared_buffers=32MB -c max_connections=20
      -c max_worker_processes=4 -c max_parallel_workers=0 -c autovacuum_max_workers=1 -c jit=off
    environment:
      POSTGRES_DB: tyto
      POSTGRES_USER: tyto
      POSTGRES_HOST_AUTH_METHOD: trust
    volumes:
      - ${TYTO_STORAGE:-./data}/postgres:/var/lib/postgresql/data
      - ${TYTO_STORAGE:-./data}/run/postgres:/var/run/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U tyto -d tyto"]
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 20s

  haproxy:
    image: ${HAPROXY_IMAGE:-haproxy:3.4.9}
    container_name: tyto-haproxy
    restart: unless-stopped
    network_mode: host
    user: root
    command: ["haproxy", "-f", "/etc/haproxy/haproxy.cfg", "-S", "/run/haproxy/master.sock"]
    depends_on:
      tyto:
        condition: service_healthy
    volumes:
      - ${TYTO_STORAGE:-./data}/haproxy:/etc/haproxy:ro
      - ${TYTO_STORAGE:-./data}/run/haproxy:/run/haproxy
    ulimits:
      nofile:
        soft: 65536
        hard: 65536
    logging:
      driver: json-file
      options:
        max-size: "50m"
        max-file: "3"

  crowdsec:
    image: ${CROWDSEC_IMAGE:-crowdsecurity/crowdsec:v1.8.3}
    container_name: tyto-crowdsec
    restart: unless-stopped
    profiles: [crowdsec]
    environment:
      TZ: ${TZ:-Europe/Berlin}
      COLLECTIONS: crowdsecurity/haproxy crowdsecurity/appsec-virtual-patching crowdsecurity/appsec-generic-rules
    depends_on:
      tyto:
        condition: service_healthy
    volumes:
      - ${TYTO_STORAGE:-./data}/crowdsec/config:/etc/crowdsec
      - ${TYTO_STORAGE:-./data}/crowdsec/data:/var/lib/crowdsec/data
      - ${TYTO_STORAGE:-./data}/crowdsec/secrets:/run/secrets:ro
      - ${TYTO_STORAGE:-./data}/log:/var/log/haproxy:ro
    logging:
      driver: json-file
      options:
        max-size: "20m"
        max-file: "3"

  crowdsec-bouncer:
    image: ${CROWDSEC_BOUNCER_IMAGE:-crowdsecurity/spoa-bouncer:v0.3.1}
    container_name: tyto-crowdsec-bouncer
    restart: unless-stopped
    profiles: [crowdsec]
    depends_on:
      - crowdsec
    ports:
      - "127.0.0.1:${TYTO_SPOA_PORT:-7423}:7423"
    volumes:
      - ${TYTO_STORAGE:-./data}/crowdsec/bouncer:/etc/crowdsec/bouncers:ro
    logging:
      driver: json-file
      options:
        max-size: "20m"
        max-file: "3"
```

</details>

**4. Optional: settings in `.env`.** Without this file, the defaults apply.
For example, a different port for the web interface:

```bash
echo "TYTO_PORT=9000" > .env
```

All values are listed under [Configuration](#configuration).

**5. Start:**

```bash
docker compose up -d
```

On the first start, Docker pulls three images and Tyto sets up HAProxy. This
takes about a minute. To check that everything runs:

```bash
docker compose ps
```

All containers should show `running`, and `tyto` also `healthy`. That is three
containers, five with CrowdSec.

**6. Open it in your browser:** `http://<server-ip>:7080`. Continue with
[First steps](#first-steps).

> [!NOTE]
> All data then lives in `/opt/tyto/data`: configuration, certificates and
> database. Back up this folder and you have everything.

### Option 2: Install script

For a fresh Debian or Ubuntu server. The script installs Docker if it is
missing, checks ports 80 and 443, downloads `docker-compose.yml` and starts
Tyto. As root:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/tyto/main/install.sh | sh
```

At the end it prints the address of the web interface. Running it again
updates Tyto without touching data or settings.

<details>
<summary><b>Script options</b></summary>

| Option | Variable | Default | Meaning |
|---|---|---|---|
| `--dir DIR` | `TYTO_DIR` | `/opt/tyto` | Installation folder |
| `--storage DIR` | `TYTO_STORAGE` | `<dir>/data` | Data folder, for example on a separate disk |
| `--port PORT` | `TYTO_PORT` | `7080` | Port of the web interface |
| `--image IMAGE` | `TYTO_IMAGE` | `ghcr.io/tjorvenhu/tyto:latest` | A different Tyto image |
| `--force` | `TYTO_FORCE=1` | | Start even if port 80 or 443 is in use |
| `--yes` | `TYTO_YES=1` | | Do not ask, use the defaults |
| `--crowdsec` | `TYTO_CROWDSEC=1` | | Also install CrowdSec (experimental), see [CrowdSec (WAF)](#crowdsec-waf) |
| `--no-crowdsec` | `TYTO_CROWDSEC=0` | | Remove CrowdSec from the stack again |
| `--uninstall` | | | Remove Tyto again, see [Uninstall](#uninstall) |

Example with options:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/tyto/main/install.sh | sh -s -- --dir /srv/tyto --port 9000
```

The first installation decides where the data lives. Running the script again
does not change that.

</details>

### Option 3: Portainer, Dockge and other UIs

Tyto is a regular Compose stack. Create a new stack in your UI and paste the
contents of [`docker-compose.yml`](docker-compose.yml).

> [!IMPORTANT]
> Set the variable `TYTO_STORAGE` to a fixed path, for example
> `/opt/tyto/data`. Without it, the UI stores the data relative to its own
> working folder, where it is hard to find and to back up.

### Corporate networks: firewall and proxy

If the firewall only lets approved outbound traffic through, the server mainly
needs HTTPS (TCP 443) to these hosts:

- **Images:** `ghcr.io`, `pkg-containers.githubusercontent.com`,
  `registry-1.docker.io`, `auth.docker.io`, `production.cloudfront.docker.com`,
  `production.cloudflare.docker.com`
- **Certificates:** `acme-v02.api.letsencrypt.org`, with DNS-01 also
  `cloudflare-dns.com` and the API of the DNS provider (`api.cloudflare.com` or
  `api.hetzner.cloud`). With your own name server (RFC 2136) port 53 (TCP and
  UDP) to it instead, with Infoblox port 443 to the appliance
- **Countries:** `download.db-ip.com`
- **CrowdSec:** `cdn-hub.crowdsec.net`, `hub-data.crowdsec.net`, and for the
  community blocklist `api.crowdsec.net` and `blocklists.api.crowdsec.net`

Plus DNS (53), NTP (123 UDP), if mail is set up, the SMTP server (587 or
465), and if the audit log is forwarded, the syslog server or endpoint of the
SIEM. Allow hosts by name, not by IP address: they sit behind CDNs with
changing addresses.

Behind a proxy, the Docker engine needs it for the images, and the `tyto` and
`crowdsec` containers need it for their own requests. Tyto only honors
`HTTPS_PROXY` together with `NODE_USE_ENV_PROXY=1`. The full list with the
purpose of each host and the proxy setup is in
[`docs/betrieb.md`](docs/betrieb.md#ausgehende-verbindungen-firmennetz-firewall-proxy)
(German).

## First steps

After the start, `http://<server-ip>:7080` opens the wizard. It has seven steps:

| Step | What happens |
|---|---|
| **1. Account** | You create the first account to manage Tyto |
| **2. Reachability** | Reachable from the internet or only on your private network? This decides how certificates are issued |
| **3. DNS** | Cloudflare or Hetzner with an API token, your own name server with a TSIG key (RFC 2136) or Infoblox: then Tyto creates DNS records itself. Or **your own DNS server**: Tyto tells you every record to set yourself |
| **4. Certificates** | **Let's Encrypt** (default), **your own ACME server** with a directory URL, for example step-ca on your network, or **upload**: Tyto requests nothing, you upload certificate and key |
| **5. Email** | The SMTP account Tyto sends email through: for passkeys, "Forgot password" and notifications. Can be skipped and set up later under "Notifications" |
| **6. Web interface address** | The domain for Tyto itself, for example `tyto.example.org`. Tyto shows the required DNS record and creates it at the provider if one is connected |
| **7. Set up** | Tyto issues the certificate and adds itself as a target. Afterwards the web interface is reachable over HTTPS |

When you then open Tyto at its own address for the first time, a dialog offers to set up a passkey or a second factor. Only there, because your password manager then saves the sign-in for the right address.

If a step fails, the account stays. You can change your input and try again,
or continue later: the overview reminds you.

**Afterwards:** add more domains under "Targets". Every target belongs to a
group. If you skipped the wizard, create a group there first.

> [!TIP]
> To try things out without using your Let's Encrypt rate limits, set
> `TYTO_ACME_SERVER=letsencrypt_test` in `.env`. The certificates are not
> trusted then, but every step can be tested.

## Configuration

All settings in `.env` next to `docker-compose.yml` are optional. A template
with explanations is in [`.env.example`](.env.example) (comments in German).
After a change: `docker compose up -d`.

| Variable | Default | Meaning |
|---|---|---|
| `TYTO_PORT` | `7080` | Port of the web interface |
| `TYTO_BIND` | `0.0.0.0` | Address the web interface listens on. With `127.0.0.1` it is only reachable through its domain |
| `TYTO_STORAGE` | `./data` | Folder for all data on the server |
| `TZ` | `Europe/Berlin` | Time zone for display and scheduled updates |
| `TYTO_ACME_SERVER` | `letsencrypt` | Default certificate authority: `letsencrypt`, `letsencrypt_test`, `zerossl` or the URL of an ACME directory. An ACME server set under "General" takes precedence |
| `HAPROXY_IMAGE` | `haproxy:3.4.9` | HAProxy image. Tyto never replaces an image from another repository |
| `TYTO_IMAGE` | `ghcr.io/tjorvenhu/tyto:latest` | Tyto image |
| `COMPOSE_PROFILES` | empty | `crowdsec`: CrowdSec is part of the stack. Without it, Compose neither pulls its images nor creates containers. See [CrowdSec (WAF)](#crowdsec-waf) |
| `TYTO_SPOA_PORT` | `7423` | Port on which HAProxy reaches the CrowdSec bouncer. Only on `127.0.0.1` |

Everything else is configured in the web interface, under "Settings" and
"Access".

## CrowdSec (WAF)

<img src="public/brands/crowdsec.png" alt="" width="16" height="16"> Tyto can bring [CrowdSec](https://www.crowdsec.net) along. It checks requests
before HAProxy passes them to a target and rejects attacks with 403: known
vulnerabilities, suspicious paths such as `/.env`, and optionally the OWASP
rules. From the HAProxy log it detects addresses that probe your sites and
blocks them.

> [!WARNING]
> **CrowdSec is experimental in Tyto.** It can ban real users by mistake, for
> example when an application makes many requests in a short time. It is
> therefore not part of the base installation and only installed on request.

**Install it along:**

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/tyto/main/install.sh | sh -s -- --crowdsec
```

On an existing installation: `sh /opt/tyto/install.sh --crowdsec`. The script
writes `COMPOSE_PROFILES=crowdsec` to `.env` and starts the two containers
along. With options 1 and 3: `COMPOSE_PROFILES=crowdsec` in `.env` or in the
variables of the stack, then `docker compose up -d`.

**Even then CrowdSec checks nothing at first.** Requests only go to it once you
switch it on in the web interface: under "Reverse proxy, CrowdSec" for all
targets, or with the "CrowdSec (WAF)" switch in the dialog of a target.

The web interface shows blocks, events per target and statistics. You can block
or allow addresses by hand and add rule sets, for example for WordPress.

**Requirements:**

| What | Why |
|---|---|
| The images `crowdsecurity/crowdsec` and `crowdsecurity/spoa-bouncer` | Docker pulls them on the first start |
| Outbound HTTPS to the CrowdSec hub | The rules come from `cdn-hub.crowdsec.net` and `hub-data.crowdsec.net`, see [Corporate networks](#corporate-networks-firewall-and-proxy) |
| Port `127.0.0.1:7423` free | HAProxy reaches the bouncer there. A different port: `TYTO_SPOA_PORT` |
| Roughly 100 MB of additional memory | Measured at idle: CrowdSec about 75 MB, the bouncer about 10 MB. More with the OWASP rules |
| HAProxy 2.4 or newer | The bundled image meets this |

> [!NOTE]
> By default, CrowdSec reports the addresses it blocks to the CrowdSec Central
> API (`api.crowdsec.net`) and receives the community blocklist in return. That
> is how CrowdSec itself behaves. How to turn it off is described in
> [`docs/crowdsec.md`](docs/crowdsec.md) (German).

### Existing installations with CrowdSec

Until CrowdSec became experimental, it was part of the stack by default. Such
an installation switches it off after the update:

- **Update through the web interface** (Updates page): Tyto removes CrowdSec
  from all targets once and stops both containers, like "Switch off CrowdSec".
  The audit log shows "CrowdSec: aus". To keep it, switch it on again under
  "General". It then stays on.
- **Update with `install.sh`:** the script removes both containers, and Tyto
  then takes CrowdSec out of `haproxy.cfg` by itself. To keep it:
  `sh /opt/tyto/install.sh --crowdsec`.

In both cases, bans, allowlist and rules stay in `data/crowdsec/` and apply
again as soon as CrowdSec runs.

**Switch it off in the web interface:** "Switch off CrowdSec" at the top of
the CrowdSec page removes it from every target, stops both containers and hides
CrowdSec everywhere. Bans, allowlist and rules stay stored. Switch it on again
under "General".

**Remove it entirely later:** switch it off in the web interface, then
`sh /opt/tyto/install.sh --no-crowdsec`. This takes `crowdsec` out of
`COMPOSE_PROFILES` in `.env` and removes both containers. To add it back:
`sh install.sh --crowdsec`.
Details on architecture, limits and troubleshooting are in
[`docs/crowdsec.md`](docs/crowdsec.md) (German).

## Control with Claude (MCP)

Tyto ships an MCP server. You can control it from Claude (Claude Code, Claude
Desktop, claude.ai) and other MCP clients: list, create, change and remove
targets, TCP forwards and groups, and read certificates, system status,
statistics and DNS zones.

1. In Tyto, create an API key under **"API & MCP"**. These are the same keys as
   for the API.
2. Connect your client, for Claude Code for example:

   ```bash
   claude mcp add --scope user --transport http tyto https://tyto.example.org/api/mcp \
     --header "Authorization: Bearer tyto_…"
   ```

Ready-made configurations for other clients are on the same page in Tyto, ready
to copy. Details in [`docs/mcp.md`](docs/mcp.md) (German).

> [!WARNING]
> Every tool runs with all permissions of the key and can delete targets. Only
> give a key to clients you trust with that.

> [!NOTE]
> Claude Desktop and claude.ai connect from Anthropic's cloud, so Tyto must be
> reachable over HTTPS from the internet. Claude Code connects from your own
> machine and works on a private network too.

## Architecture

Three containers, two more for CrowdSec on request, and one folder for the data:

```mermaid
flowchart LR
    Visitors([Visitors]) -->|80, 443| HAProxy
    Admin([You in the browser]) -->|7080 or via its own domain| Tyto

    subgraph Server["Your server"]
        HAProxy["tyto-haproxy<br/>official HAProxy image"]
        Tyto["tyto<br/>web interface, acme.sh"]
        Postgres[("tyto-postgres<br/>no network")]
        Bouncer["tyto-crowdsec-bouncer"]
        CrowdSec["tyto-crowdsec<br/>WAF, blocks"]
        Data[("data/")]
    end

    Tyto -->|Docker socket: check, reload, updates| HAProxy
    Tyto -->|Unix socket| Postgres
    HAProxy -->|127.0.0.1:7423, per request| Bouncer
    Bouncer --> CrowdSec
    Tyto -->|Docker socket: cscli| CrowdSec
    HAProxy --> Targets([Your services])
    Tyto --- Data
    HAProxy --- Data
```

| Container | Role |
|---|---|
| `tyto` | The web interface. Writes `haproxy.cfg`, fetches certificates with acme.sh, collects statistics |
| `tyto-haproxy` | The official HAProxy image. Accepts traffic on ports 80 and 443 |
| `tyto-postgres` | The database: accounts, settings, history. No network, reachable only through a Unix socket |
| `tyto-crowdsec` | CrowdSec (experimental, on request): WAF, reads the HAProxy log, keeps blocks and allowlist |
| `tyto-crowdsec-bouncer` | Takes the questions from HAProxy and passes them to CrowdSec. Not reachable from outside |

<details>
<summary><b>What is inside <code>data/</code></b></summary>

| Subfolder | Contents |
|---|---|
| `tyto/` | Keys and secrets of Tyto. The key in there must never change |
| `haproxy/` | `haproxy.cfg`, certificates, error pages |
| `acme/` | acme.sh with account and renewal entries |
| `postgres/` | The database |
| `log/` | The HAProxy log, source of the statistics |
| `run/` | Sockets of HAProxy and Postgres |
| `crowdsec/` | Configuration, rules and database of CrowdSec, the bouncer settings |

</details>

## Operations

### Updating

In the web interface under **"Updates"**. Only Tyto itself is updated. Every
Tyto release ships fixed, tested versions of HAProxy, CrowdSec, the bouncer and
acme.sh and brings the containers to them after starting. New versions of these
components therefore arrive with the next Tyto update, not on their own. A new
HAProxy checks the existing configuration before the switch. If it does not
start, the old one keeps running.

**Automatically:** once a day at a fixed time, Tyto installs a new image of
itself if there is one (default: on). The interface is unreachable for about a
minute, HAProxy for a few seconds.

If you run HAProxy or CrowdSec from your own image (`HAPROXY_IMAGE`,
`CROWDSEC_IMAGE`, `CROWDSEC_BOUNCER_IMAGE` in `.env`), Tyto does not replace
those containers. A newer version installed by hand stays as well.

**An older installation does not get new containers** (such as CrowdSec)
through the Updates page: it only swaps images of existing containers. Run the
install script again instead, for CrowdSec with `--crowdsec`, see [CrowdSec (WAF)](#crowdsec-waf).

Manually:

```bash
cd /opt/tyto
docker compose pull && docker compose up -d
```

### Backups

Under **"Backup"**, set a folder on the server. Tyto then backs up daily or on
demand: database, keys, HAProxy with certificates, and acme.sh.

**Encryption:** on the same page, under "Encryption", enter a backup
passphrase. From then on Tyto encrypts every archive with gpg (AES-256), and
the file is named `….tar.gz.gpg`. This is recommended whenever the folder is on
a network share or another server.

> [!WARNING]
> The archive contains private keys. Without a backup passphrase it is not
> encrypted: store it only where nobody but you has access. With a backup
> passphrase: a backup cannot be restored without it. It is not part of any
> archive, so keep it separate from the server.

### Restoring

**From the web interface:** under "Backup", card "Restore backup". Pick an
archive or upload one, for example when moving to a new server. Tyto decrypts
an encrypted archive with the stored backup passphrase and asks for it if none
is stored or it does not match. Tyto backs up the current state first and
restores it if a step fails.

<details>
<summary><b>Manually</b>, when Tyto is not running</summary>

On a server with Docker, in a folder with `docker-compose.yml` where Tyto is
not running yet. Here `/opt/tyto`, with the backup in `/srv/tyto-backup`:

```bash
cd /opt/tyto

# 1. Unpack the archive
mkdir /tmp/tyto-restore
tar -xzf /srv/tyto-backup/tyto-backup-YYYYMMDD-HHMMSS.tar.gz -C /tmp/tyto-restore

#    For an encrypted archive (….tar.gz.gpg), decrypt it first instead:
#    read -rsp 'Backup passphrase: ' KEY && echo
#    printf '%s\n' "$KEY" | gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
#      -o /tmp/tyto-backup.tar.gz -d /srv/tyto-backup/tyto-backup-YYYYMMDD-HHMMSS.tar.gz.gpg
#    unset KEY
#    tar -xzf /tmp/tyto-backup.tar.gz -C /tmp/tyto-restore && rm /tmp/tyto-backup.tar.gz

# 2. Start only the database and import it
docker compose up -d --wait postgres
docker exec -i tyto-postgres psql -U tyto -d tyto -q -v ON_ERROR_STOP=1 < /tmp/tyto-restore/database.sql

# 3. Put keys, HAProxy and acme.sh into the data folder
mkdir -p data/tyto data/haproxy data/acme
cp -a /tmp/tyto-restore/data/. data/tyto/
cp -a /tmp/tyto-restore/haproxy/. data/haproxy/
cp -a /tmp/tyto-restore/.acme.sh/. data/acme/
rm -rf /tmp/tyto-restore

# 4. Start
docker compose up -d
```

Accounts, settings, targets and certificates are back afterwards.

</details>

### Moving the data

To put the data folder somewhere else:

```bash
cd /opt/tyto
docker compose down
mv data /srv/tyto-data
echo "TYTO_STORAGE=/srv/tyto-data" >> .env
docker compose up -d
```

Moving to another server is easiest with a backup: install Tyto there and
upload the archive under "Backup".

### High availability

Two servers, each with a complete installation. One is the primary node, where
changes are made. The other is a replica: after every change it receives
`haproxy.cfg`, certificates, error pages and the acme.sh state, and serves
traffic with them when the primary node fails.

First switch on enterprise mode under "General" on both servers, then "Sync"
appears in the sidebar.

1. On the second server, choose the role "Replica" under "Sync" and create a
   pairing key.
2. On the first server, choose the role "Primary node" under "Sync" and add
   the replica with its address (`http://<IP>:7080`) and the key.

The transfer is encrypted with the pairing key, even without HTTPS. Targets
and certificates cannot be changed on the replica.

> [!IMPORTANT]
> Tyto syncs, it does not fail over. Which server holds the shared address is
> decided by keepalived or a load balancer in front. The database (accounts,
> settings, statistics) and the CrowdSec bans stay per server. Setup, a
> keepalived example and all limits:
> [`docs/hochverfuegbarkeit.md`](docs/hochverfuegbarkeit.md) (German).

### Forgotten password

If the Tyto address and an SMTP account are set up, the login page sends a link
by email. Otherwise, and also if the second factor is lost, run on the server:

```bash
docker exec -it tyto tyto-admin reset-password admin@example.org
```

This sets a new password, turns off the account's second factor and removes its
passkeys. `docker exec -it tyto tyto-admin users` lists all accounts.

### Uninstall

**With the script:** it shows what it removes and asks first. With
`--keep-data` the data stays.

```bash
sh /opt/tyto/install.sh --uninstall
```

**With Compose only:**

```bash
cd /opt/tyto
docker compose down
cd / && rm -rf /opt/tyto   # also deletes all data and certificates
docker image prune -a      # optional: remove images that are no longer used
```

Docker itself and other containers stay untouched in both cases.

## Security

What you should know before running Tyto in production:

1. **Close port 7080.** As long as the web interface has no domain of its own,
   it speaks unencrypted HTTP on port 7080. Open it in your firewall only for
   your own address. Once Tyto is reachable through its domain:

   ```bash
   echo "TYTO_BIND=127.0.0.1" >> .env && docker compose up -d
   ```

   Port 7080 is then no longer reachable from outside.
2. **The Docker socket is mounted.** Tyto uses it to check the configuration,
   read logs and install updates. Anyone who can log in to Tyto therefore has
   access to the server. Hand out accounts accordingly and enable the second
   factor.
3. **The data folder contains private keys.** The install script makes it
   readable for root only. For options 1 and 3, one command after the first
   start does the same:

   ```bash
   chmod 700 /opt/tyto/data
   ```
4. **Tyto does not open firewalls.** A TCP forward is only reachable from
   outside once the server's firewall and your provider's firewall allow the
   port.

Found a security issue? Please do not open a public issue, follow
[`SECURITY.md`](SECURITY.md) instead.

## Troubleshooting

<details>
<summary><b>Port 80 or 443 is already in use</b></summary>

Another web server is listening. To find out which one:

```bash
ss -tlnp | grep -E ':(80|443)\s'
```

Often it is a preinstalled Apache or nginx. Stop and disable it, for example
with `systemctl disable --now apache2`. Then `docker compose up -d`.

</details>

<details>
<summary><b>The web interface does not open</b></summary>

1. Are the containers running? `docker compose ps`
2. What does Tyto say? `docker compose logs --tail 100 tyto`
3. Does the firewall allow port 7080? Many providers have an additional
   firewall in their console.
4. Did you set `TYTO_BIND=127.0.0.1` and the domain no longer works? Remove the
   line from `.env` and run `docker compose up -d`. The web interface is then
   reachable on port 7080 again.

</details>

<details>
<summary><b>A certificate cannot be issued</b></summary>

- **Does the domain point to this server?** The target dialog shows what it
  resolves to. A new DNS record can take a few minutes.
- **Is port 80 reachable from the internet?** Let's Encrypt validates through
  it. If the server is only on your private network, there are three ways: a DNS
  provider with an API (Cloudflare, Hetzner, your own name server over RFC 2136,
  Infoblox), your own ACME server on the network, or uploaded certificates. All of it is
  under "Certificates": uploads in the first tab, DNS provider, ACME server and
  source under "Issuance". Your own ACME server and name servers appear in
  enterprise mode ("General").
- **Too many attempts?** Let's Encrypt limits failed requests. Use
  `TYTO_ACME_SERVER=letsencrypt_test` for testing.
- The steps of every operation, with the exact message, are under "Logs".

</details>

<details>
<summary><b>Does Tyto run on Docker Desktop for Mac or Windows?</b></summary>

No. Tyto and HAProxy need the host network (`network_mode: host`), which only
exists on Linux. For development there is a separate stack that also runs on
Docker Desktop, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

</details>

<details>
<summary><b>I already have a <code>haproxy.cfg</code></b></summary>

Read it in under "Targets", "Import configuration". A preview shows what will
be taken over. Anything that cannot be mapped exactly is listed with its line
and the reason.

</details>

## Documentation

The detailed documentation is in [`docs/`](docs) and written in German. It
explains for almost every decision why it was made.

| Document | Contents |
|---|---|
| [`docs/betrieb.md`](docs/betrieb.md) | Containers, volumes, updates, database, initial setup, backups, outbound connections and proxy |
| [`docs/reverse-proxy.md`](docs/reverse-proxy.md) | Targets, groups, certificates, wildcards, access rules, error pages, statistics, import |
| [`docs/reverse-proxy-api.md`](docs/reverse-proxy-api.md) | The API for scripts and other services |
| [`docs/mcp.md`](docs/mcp.md) | The MCP server for Claude and other clients |
| [`docs/dns.md`](docs/dns.md) | DNS at Cloudflare, Hetzner, your own name server (RFC 2136) and Infoblox |
| [`docs/crowdsec.md`](docs/crowdsec.md) | CrowdSec: architecture, rules, allowlist, limits, troubleshooting |
| [`docs/protokoll.md`](docs/protokoll.md) | Audit log: reading, export, forwarding to a SIEM (syslog, HTTP), retention |
| [`docs/hochverfuegbarkeit.md`](docs/hochverfuegbarkeit.md) | High availability: primary node and replicas, sync, shared address, limits |
| [`docs/i18n.md`](docs/i18n.md) | Translations of the web interface |

## Contributing

Bug reports and ideas are welcome as an [issue](https://github.com/tjorvenhu/tyto/issues).
How to develop Tyto locally, run the tests and build the image is described in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

Copyright (C) 2026 Tjorven Hüther

Tyto is free software under the [GNU Affero General Public License,
version 3](LICENSE) (AGPL-3.0). Anyone may use, modify and share Tyto. If you
distribute a modified version or offer it to others over a network, you must
make the source code of that version available to them under the same license.
There is no warranty.

<details>
<summary><b>Third-party licenses</b></summary>

- The bundled country table comes from [DB-IP](https://db-ip.com)
  ("IP to Country Lite", CC BY 4.0). Tyto fetches new versions from there.
- The flags come from [`flag-icons`](https://github.com/lipis/flag-icons) (MIT).
- The Hetzner and Cloudflare logos come from
  [Simple Icons](https://simpleicons.org) (CC0). The trademarks belong to their
  owners. Tyto is not affiliated with either of them.
- Infoblox and BIND are trademarks of their owners. Tyto talks to their
  interfaces and is not affiliated with either of them.
- HAProxy and CrowdSec are trademarks of their owners. Their logos appear in the
  web interface and here only to identify the respective program. Tyto is not
  affiliated with either of them.

</details>
