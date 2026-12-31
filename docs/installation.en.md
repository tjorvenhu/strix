# Installation and operations

[Deutsch](installation.md) · **English** · [Back to the overview](../README.en.md)

If you only want to get going: [Quick start](../README.en.md#quick-start), three
commands. Everything else is here.

- [Requirements](#requirements)
- [Memory and disk space](#memory-and-disk-space)
- [Option 1: Docker Compose only](#option-1-docker-compose-only)
- [Option 2: Install script](#option-2-install-script)
- [Option 3: Portainer, Dockge and other UIs](#option-3-portainer-dockge-and-other-uis)
- [Corporate networks: firewall and proxy](#corporate-networks-firewall-and-proxy)
- [First steps](#first-steps)
- [Configuration](#configuration)
- [Operations](#operations): [Updating](#updating), [Backups](#backups), [Restoring](#restoring), [Moving the data](#moving-the-data), [Moving from an HAProxy on the host](#moving-from-an-haproxy-on-the-host), [High availability](#high-availability), [Forgotten password](#forgotten-password), [Uninstall](#uninstall)
- [Troubleshooting](#troubleshooting)

## Requirements

| What | Why |
|---|---|
| A **Linux** server, `amd64` or `arm64` | Strix and HAProxy use the host network. That only works on Linux, not with Docker Desktop on Mac or Windows |
| **Docker** with the **Compose plugin** (Compose v2) | `docker compose version` shows whether it is installed. 2.20 or newer is recommended |
| Ports **80** and **443** free | HAProxy listens there. For HTTP/3, also 443 over UDP. If an HAProxy that Strix should replace is running there: [Moving](#moving-from-an-haproxy-on-the-host) |
| Port **7080** reachable | For the setup. You can close it afterwards, see [Security](../README.en.md#security) |
| For Let's Encrypt certificates: port 80 reachable from the internet | Let's Encrypt validates every domain over port 80. On a private network, certificates use DNS-01 instead |
| Outbound HTTPS (TCP 443) | For images, certificates, updates and, if switched on, the public blocklists. The exact hosts: [Corporate networks](#corporate-networks-firewall-and-proxy) |
| **1 GB** of memory | The stack itself needs about 250 MB, see [Memory and disk space](#memory-and-disk-space) |

## Memory and disk space

Measured with `docker stats` on an idle test installation (amd64, November
2026). The figures are guidance, not a promise: they depend on the number of
connections and on traffic.

| Container | Memory |
|---|---|
| Strix (web interface, scheduler) | about 120 MB |
| HAProxy | about 95 MB |
| Postgres | about 35 MB |
| **Total** | **about 250 MB** |

- **A server with 1 GB is enough**, operating system and Docker included.
- **What raises the need:** many concurrent connections (HAProxy). During an
  update or a backup a helper container runs briefly.
- **Measure it yourself:** `docker stats --no-stream` shows the usage of every
  container.

On disk the images take about 1.1 GB. On top comes the data in `data/`
(database, certificates, logs): at most about 100 MB freshly installed, growing
with logs and statistics. Before an update the new image briefly sits next to
the old one.

## Option 1: Docker Compose only

No script, exactly one file. These steps work on any Linux with Docker.

**1. Install Docker** if it is missing. The guide for your distribution is at
[docs.docker.com/engine/install](https://docs.docker.com/engine/install/).
On Debian and Ubuntu, Docker's official script works too:

```bash
curl -fsSL https://get.docker.com | sh
```

**2. Create a folder for Strix** and change into it:

```bash
mkdir -p /opt/strix && cd /opt/strix
```

**3. Download `docker-compose.yml`:**

```bash
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/strix/main/docker-compose.yml
```

<details>
<summary><b>Without downloading:</b> the file to paste</summary>

Create the file with `nano docker-compose.yml` and paste this. The full
version with comments is [`docker-compose.yml`](../docker-compose.yml).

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

**4. Optional: settings in `.env`.** Without this file, the defaults apply.
For example, a different port for the web interface:

```bash
echo "STRIX_PORT=9000" > .env
```

All values are listed under [Configuration](#configuration).

**5. Start:**

```bash
docker compose up -d
```

On the first start, Docker pulls three images and Strix sets up HAProxy. This
takes about a minute. To check that everything runs:

```bash
docker compose ps
```

All three containers should show `running`, and `strix` also `healthy`.

**6. Open it in your browser:** `http://<server-ip>:7080`. Continue with
[First steps](#first-steps).

> [!NOTE]
> All data then lives in `/opt/strix/data`: configuration, certificates and
> database. Back up this folder and you have everything.

## Option 2: Install script

For a fresh Debian or Ubuntu server. The script installs Docker if it is
missing, checks ports 80 and 443, downloads `docker-compose.yml` and starts
Strix. As root:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh
```

At the end it prints the address of the web interface. Running it again
updates Strix without touching data or settings.

<details>
<summary><b>Script options</b></summary>

| Option | Variable | Default | Meaning |
|---|---|---|---|
| `--dir DIR` | `STRIX_DIR` | `/opt/strix` | Installation folder |
| `--storage DIR` | `STRIX_STORAGE` | `<dir>/data` | Data folder, for example on a separate disk |
| `--port PORT` | `STRIX_PORT` | `7080` | Port of the web interface |
| `--image IMAGE` | `STRIX_IMAGE` | `ghcr.io/tjorvenhu/strix:latest` | A different Strix image |
| `--force` | `STRIX_FORCE=1` | | Start even if port 80 or 443 is in use. HAProxy then starts on 8080 and 8443 |
| `--yes` | `STRIX_YES=1` | | Do not ask, use the defaults |
| `--uninstall` | | | Remove Strix again, see [Uninstall](#uninstall) |

Example with options:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh -s -- --dir /srv/strix --port 9000
```

The first installation decides where the data lives. Running the script again
does not change that.

</details>

## Option 3: Portainer, Dockge and other UIs

Strix is a regular Compose stack. Create a new stack in your UI and paste the
contents of [`docker-compose.yml`](../docker-compose.yml).

> [!IMPORTANT]
> Set the variable `STRIX_STORAGE` to a fixed path, for example
> `/opt/strix/data`. Without it, the UI stores the data relative to its own
> working folder, where it is hard to find and to back up.

## Corporate networks: firewall and proxy

If the firewall only lets approved outbound traffic through, the server mainly
needs HTTPS (TCP 443) to these hosts:

- **Images:** `ghcr.io`, `pkg-containers.githubusercontent.com`,
  `registry-1.docker.io`, `auth.docker.io`, `production.cloudfront.docker.com`,
  `production.cloudflare.docker.com`
- **Certificates:** `acme-v02.api.letsencrypt.org`, with DNS-01 also
  the API of the DNS provider (such as `api.cloudflare.com` or
  `api.hetzner.cloud`, all of them in [`betrieb.md`](betrieb.md), German). With your own name server (RFC 2136) port 53 (TCP and
  UDP) to it instead, with Infoblox port 443 to the appliance
- **Origin of addresses:** `download.db-ip.com` (countries, network operators), `raw.githubusercontent.com` (VPN, data centers), `check.torproject.org` (Tor)
- **Public blocklists**, only if you switch them on under "Protection rules":
  `www.spamhaus.org`, `lists.blocklist.de`, `check.torproject.org`

Plus DNS (53), NTP (123 UDP), if mail is set up, the SMTP server (587 or
465), and if the audit log is forwarded, the syslog server or endpoint of the
SIEM. Allow hosts by name, not by IP address: they sit behind CDNs with
changing addresses.

Behind a proxy, the Docker engine needs it for the images, and the `strix`
container needs it for its own requests. Strix only honors `HTTPS_PROXY`
together with `NODE_USE_ENV_PROXY=1`. The full list with the
purpose of each host and the proxy setup is in
[`betrieb.md`](betrieb.md#ausgehende-verbindungen-firmennetz-firewall-proxy)
(German).

## First steps

After the start, `http://<server-ip>:7080` opens the wizard:

| Step | What happens |
|---|---|
| **1. Account** | You create the first account to manage Strix |
| **2. Reachability** | Reachable from the internet or only on your private network? This decides how certificates are issued |
| **3. DNS** (private network only) | Your DNS provider with its access: Hetzner, Cloudflare, IONOS, netcup, INWX, deSEC, OVHcloud, Route 53, Azure DNS, DigitalOcean, your own name server (RFC 2136), or Infoblox. With any other provider you create a CNAME record once, or you choose your own ACME server or upload certificates |
| **4. Address** | The domain for Strix itself, for example `strix.example.org`. Strix shows the required DNS record |
| **5. Set up** | Strix issues the certificate and is reachable over HTTPS afterwards |

Everything else has its own page: email under "Notifications", DNS providers under "DNS", your own ACME server under "Certificates".

When you then open Strix at its own address for the first time, a dialog offers to set up a passkey or a second factor. Only there, because your password manager then saves the sign-in for the right address.

If a step fails, the account stays. You can change your input and try again,
or continue later: the overview reminds you.

**Afterwards:** "Create target", "Reverse proxy", and then two things: the domain and the service
behind it. Strix takes care of certificate and configuration.

> [!TIP]
> To try things out without using your Let's Encrypt rate limits, set
> `STRIX_ACME_SERVER=letsencrypt_test` in `.env`. The certificates are not
> trusted then, but every step can be tested.

## When you need more

**A DNS provider Strix does not know.** Under "Certificates", "Issuance" you set up a CNAME record for certificates. Strix shows
what to enter once at your provider. The record points into a domain Strix manages, or to an acme-dns
server. After that the certificates renew by themselves.

<img src="images/en/cname.webp" alt="Certificates through a CNAME record: name and target to copy, Strix confirms that the record is correct" width="100%">

**Sign-in with the company account (OIDC).** Switch on the enterprise feature "Sign-in with OIDC" under "General". "Users" then has the
tab "Provider":

1. At the provider, create an application with the return address shown by Strix. One is enough for all websites.
2. In Strix, enter the address, client ID and client secret and start the trial sign-in (the flask in the row). Strix shows what the provider sends and changes nothing yet.
3. Switch it on. Someone who signs in for the first time may do nothing until a user group allows something.

The provider has to report the email address as confirmed, otherwise no new accounts are created. At least one
account with a password always remains, in case the provider is down.

**SSH or another port only after signing in.** Switch on "Captive portal" and enter the domain of the sign-in
page, then choose at the target, under "Access", who may get in that way. More:
[`captive-portal.md`](captive-portal.md) (German).

**A load balancer in front.** If it speaks the PROXY protocol, enter its addresses under "HAProxy",
"Global settings". Otherwise Strix only sees the address of the load balancer for every visitor.

## Configuration

All settings in `.env` next to `docker-compose.yml` are optional. A template
with explanations is in [`.env.example`](../.env.example) (comments in German).
After a change: `docker compose up -d`.

| Variable | Default | Meaning |
|---|---|---|
| `STRIX_PORT` | `7080` | Port of the web interface |
| `STRIX_BIND` | `0.0.0.0` | Address the web interface listens on. With `127.0.0.1` it is only reachable through its domain. With another address of the server it is only reachable there and no longer through its domain, because the target of the web interface points to `127.0.0.1` |
| `STRIX_STORAGE` | `./data` | Folder for all data on the server |
| `TZ` | `Europe/Berlin` | Time zone for display and scheduled updates |
| `STRIX_ACME_SERVER` | `letsencrypt` | Default certificate authority: `letsencrypt`, `letsencrypt_test`, `zerossl` or the URL of an ACME directory. An ACME server set under "General" takes precedence |
| `HAPROXY_IMAGE` | `haproxy:3.4.11` | HAProxy image. Strix never replaces an image from another repository |
| `STRIX_IMAGE` | `ghcr.io/tjorvenhu/strix:latest` | Strix image |

Everything else is configured in the web interface, under "Settings" and
"Access".

## Operations

### Updating

In the web interface under **"Updates"**. Only Strix itself is updated. Every
Strix release ships a fixed, tested version of HAProxy and switches to it after
starting. A new HAProxy therefore arrives with the next Strix update, not on its
own. It checks the existing
configuration before the switch. If it does not start, the old one keeps
running.

**Automatically:** once a day at a fixed time, Strix installs a new image of
itself if there is one (default: on). The interface is unreachable for about a
minute, HAProxy for a few seconds.

If you run HAProxy from your own image (`HAPROXY_IMAGE` in `.env`), Strix does
not replace that container. A newer version installed by hand stays as well.

Manually:

```bash
cd /opt/strix
docker compose pull && docker compose up -d
```

**Installations from before the project was renamed** keep running with their old
Compose file after an image update. The current install script switches
containers, folder (now `/opt/strix`) and `.env` over. A folder you chose yourself
stays. Your targets are briefly unreachable during the switch.

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh
```

Metrics and API fields already have new names after the image update, metrics
start with `strix_`. You have to adjust dashboards, alerts and scripts that use
the old names. The new names are in [`strix-api.md`](strix-api.md)
(German).

If you used CrowdSec, it is taken out of `haproxy.cfg` on the first start, and its data stays in `data/crowdsec` until you delete it.
The install script removes its two containers.

### Backups

Under **"Backup"**, set a folder on the server. Strix then backs up daily or on
demand: database, keys, HAProxy, certificates and the accounts at the certificate
authority.

**HAProxy without Strix:** the same page offers an archive that starts HAProxy on
its own: configuration, certificates, error pages, a `docker-compose.yml` and
instructions. Without Strix, nobody renews the certificates. The archive contains
private keys.

**Encryption:** on the same page, under "Encryption", enter a backup
passphrase. From then on Strix encrypts every archive with gpg (AES-256), and
the file is named `….tar.gz.gpg`. This is recommended whenever the folder is on
a network share or another server.

> [!WARNING]
> The archive contains private keys. Without a backup passphrase it is not
> encrypted: store it only where nobody but you has access. With a backup
> passphrase: a backup cannot be restored without it. It is not part of any
> archive, so keep it separate from the server.

### Restoring

**From the web interface:** under "Backup", card "Restore backup". Pick an
archive or upload one, for example when moving to a new server. Strix decrypts
an encrypted archive with the stored backup passphrase and asks for it if none
is stored or it does not match. Strix backs up the current state first and
restores it if a step fails.

<details>
<summary><b>Manually</b>, when Strix is not running</summary>

On a server with Docker, in a folder with `docker-compose.yml` where Strix is
not running yet. Here `/opt/strix`, with the backup in `/srv/strix-backup`:

```bash
cd /opt/strix

# 1. Unpack the archive
mkdir /tmp/strix-restore
tar -xzf /srv/strix-backup/strix-backup-YYYYMMDD-HHMMSS.tar.gz -C /tmp/strix-restore

#    For an encrypted archive (….tar.gz.gpg), decrypt it first instead:
#    read -rsp 'Backup passphrase: ' KEY && echo
#    printf '%s\n' "$KEY" | gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
#      -o /tmp/strix-backup.tar.gz -d /srv/strix-backup/strix-backup-YYYYMMDD-HHMMSS.tar.gz.gpg
#    unset KEY
#    tar -xzf /tmp/strix-backup.tar.gz -C /tmp/strix-restore && rm /tmp/strix-backup.tar.gz

# 2. Start only the database and import it
docker compose up -d --wait postgres
docker exec -i strix-postgres psql -U strix -d strix -q -v ON_ERROR_STOP=1 < /tmp/strix-restore/database.sql

# 3. Put keys, HAProxy and certificates into the data folder
mkdir -p data/strix data/haproxy data/acme
cp -a /tmp/strix-restore/data/. data/strix/
cp -a /tmp/strix-restore/haproxy/. data/haproxy/
cp -a /tmp/strix-restore/.acme.sh/. data/acme/
rm -rf /tmp/strix-restore

# 4. Start
docker compose up -d
```

Accounts, settings, targets and certificates are back afterwards.

</details>

### Moving the data

To put the data folder somewhere else:

```bash
cd /opt/strix
docker compose down
mv data /srv/strix-data
echo "STRIX_STORAGE=/srv/strix-data" >> .env
docker compose up -d
```

Moving to another server is easiest with a backup: install Strix there and
upload the archive under "Backup".

### Moving from an HAProxy on the host

An HAProxy is already running on the server, for example as a systemd service with
certificates from acme.sh. Strix takes it over as a whole: configuration,
certificates, error pages and renewal. No certificate is requested again. Both run
side by side at first, and the old one hands over only at the end.

**1. Install Strix next to it.** The script stops when port 80 or 443 is in use, so
add `--force`:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh -s -- --force
```

The HAProxy of Strix then starts on other ports by itself, 8080 instead of 80 and 8443
instead of 443, and takes no connection away from the old one. The same happens with
plain Docker Compose. In the wizard, only create the account and then choose "Later".

**2. Create the archive on the old server.** The command only reads:

```bash
sudo tar -czhf haproxy-takeover.tar.gz -C / etc/haproxy root/.acme.sh
```

If certificates or other files are elsewhere, append the path without the leading
slash, for example `etc/ssl/haproxy`. The preview tells you what is missing. The
archive contains private keys: delete it afterwards.

**3. Upload and review.** Under "Targets", menu "…", "Take over HAProxy from the host".
The preview shows every entry, what Strix adapts, what stays read-only, which
certificates Strix can renew and whether HAProxy accepts the file. "First on other
ports for a trial" is suggested as long as the old HAProxy is running.

**4. Test.** Every target can be reached through the trial port without touching DNS:

```bash
curl --connect-to ::127.0.0.1:8443 https://app.example.org/
```

In a browser, use a Chromium that redirects every connection:

```bash
chromium --user-data-dir=/tmp/trial --host-resolver-rules="MAP *:443 <server-ip>:8443"
```

`--resolve` or an entry in `/etc/hosts` with the port in the address is not enough: the
browser then sends the port along with the name, and HAProxy does not recognize the domain.

**5. Hand over.** Under "Targets", choose "Switch to the real ports". From now on both
accept new connections and answer the same. Then stop the old one gracefully.
`systemctl stop` alone cuts open connections, so change the signal first:

```bash
sudo mkdir -p /run/systemd/system/haproxy.service.d
printf '[Service]\nKillSignal=SIGUSR1\nTimeoutStopSec=10min\n' | sudo tee /run/systemd/system/haproxy.service.d/soft.conf
sudo systemctl daemon-reload
sudo systemctl disable --now haproxy
```

The command returns when the last open connection is closed, after ten minutes at the
latest. Finally, switch off the schedule of acme.sh
(`sudo /root/.acme.sh/acme.sh --uninstall-cronjob`): it would keep renewing and could
start the old HAProxy again. From now on, Strix renews.

**Back to the old one.** As long as it is installed, the same works in reverse:

```bash
sudo systemctl enable --now haproxy
docker compose -f /opt/strix/docker-compose.yml stop strix
docker compose -f /opt/strix/docker-compose.yml stop -t 600 haproxy
```

The HAProxy image stops gracefully on `stop` by itself. Stopping Strix first keeps it
from starting HAProxy again.

**How big is the gap?** Measured in December 2026 with Debian 13, HAProxy 3.0 under
systemd and HAProxy 3.4 of Strix in the same network, at about 4,000 requests per second
over HTTP and HTTPS, with new and with kept-alive connections:

| Step | Requests | Errors |
|---|---|---|
| Switching from the trial ports, both running | 115,115 | 0 |
| Stopping the old one gracefully, three runs | 230,676 | 0 |
| Stopping the old one with `systemctl stop` without changing the signal | 78,488 | 32 reset |
| Way back: starting the old one, stopping the HAProxy of Strix | 83,363 | 2 reset |

The two resets on the way back hit kept-alive connections that HAProxy closed while
stopping, just as the next request arrived. This can also happen on the way there, and
browsers usually repeat such requests by themselves. HTTP/3 was not measured: an existing
connection may break during the handover, and the browser opens a new one. Both HAProxy
must be started as root. With Docker in rootless mode or with `userns-remap` they do not
share the ports, and the old one has to go first.

**Using a second server** works without trial ports, because 80 and 443 are free there.
Install Strix, upload the archive, take it over, test with
`curl --connect-to ::<new ip>:443 …`, then move the DNS records or the IP address. Mind
three things: targets on `127.0.0.1` are still on the old server, a fixed address in a
`bind` line must exist on the new one, and certificates validated over port 80 can be
renewed only once the domains point to the new server. How long both servers have to
answer depends on the TTL of your DNS records.

### High availability

Two servers, each with a complete installation. One is the primary node, where
changes are made. The other is a replica: after every change it receives
the configuration, certificates, error pages and the accounts at the certificate
authority, and serves traffic with them when the primary node fails. Accounts, settings, DNS zones and
API keys are transferred as well.

Both servers need the same Strix release. First switch on the enterprise feature "Sync" under
"General" on both, then "Sync"
appears in the sidebar.

1. On the second server, choose the role "Replica" under "Sync" and create a
   pairing key.
2. On the first server, choose the role "Primary node" under "Sync" and add
   the replica with its address (`http://<IP>:7080`) and the key.

The transfer is encrypted with the pairing key, even without HTTPS. None of this
can be changed on the replica. The first sync also replaces its accounts: from
then on you sign in there with an account of the primary node.

> [!IMPORTANT]
> Strix syncs, it does not fail over. Which server holds the shared address is
> decided by keepalived or a load balancer in front. Statistics, logs, audit log,
> backups and updates stay per server, and so do the temporary bans of the
> protection rules. Setup, a keepalived example and all limits:
> [`hochverfuegbarkeit.md`](hochverfuegbarkeit.md) (German).

### Forgotten password

If the Strix address and an SMTP account are set up, the login page sends a link
by email. If the authenticator app is lost, one of the recovery codes replaces
the code from the app when signing in ("Use a recovery code"). Afterwards, create
new codes under "Account" or set up the second factor again. If the codes are
gone too, or there is no email, run on the server:

```bash
docker exec -it strix strix-admin reset-password admin@example.org
```

This sets a new password, turns off the account's second factor (its recovery
codes become invalid) and removes its passkeys. `docker exec -it strix strix-admin users` lists all accounts. If you cannot get in through a provider (OIDC), `docker exec -it strix strix-admin disable-oidc` turns it off.

### Uninstall

**With the script:** it shows what it removes and asks first. With
`--keep-data` the data stays.

```bash
sh /opt/strix/install.sh --uninstall
```

**With Compose only:**

```bash
cd /opt/strix
docker compose down
cd / && rm -rf /opt/strix   # also deletes all data and certificates
docker image prune -a      # optional: remove images that are no longer used
```

Docker itself and other containers stay untouched in both cases.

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
2. What does Strix say? `docker compose logs --tail 100 strix`
3. Does the firewall allow port 7080? Many providers have an additional
   firewall in their console.
4. Did you set `STRIX_BIND=127.0.0.1` and the domain no longer works? Remove the
   line from `.env` and run `docker compose up -d`. The web interface is then
   reachable on port 7080 again.

</details>

<details>
<summary><b>A certificate cannot be issued</b></summary>

- **Does the domain point to this server?** The target dialog shows what it
  resolves to. A new DNS record can take a few minutes.
- **Is port 80 reachable from the internet?** Let's Encrypt validates through
  it. If the server is only on your private network, there are four ways: a DNS
  provider with an API, a CNAME record that you create once at any provider,
  your own ACME server on the network, or uploaded certificates. All of it is
  under "Certificates": uploads in the first tab, DNS provider, CNAME record, ACME server and
  source under "Issuance". Your own ACME server and name servers are
  enterprise features and appear once you switch them on under "General".
- **Too many attempts?** Let's Encrypt limits failed requests. Use
  `STRIX_ACME_SERVER=letsencrypt_test` for testing.
- The steps of every operation, with the exact message, are under "Logs".

</details>

<details>
<summary><b>Does Strix run on Docker Desktop for Mac or Windows?</b></summary>

No. Strix and HAProxy need the host network (`network_mode: host`), which only
exists on Linux. For development there is a separate stack that also runs on
Docker Desktop, see [`CONTRIBUTING.md`](../CONTRIBUTING.md).

</details>

<details>
<summary><b>I already have a <code>haproxy.cfg</code></b></summary>

Read it in under "Targets", "Import configuration". A preview shows what will
be taken over. Anything that cannot be mapped exactly is listed with its line
and the reason.

</details>
