<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/strix-logo-white.svg">
  <img src="public/strix-logo.svg" alt="Strix" width="260">
</picture>

### The reverse proxy with a web interface. HAProxy, without a line of configuration.

Enter a domain, enter a target, done. Strix takes care of certificate, configuration and reload.

[![Build](https://github.com/tjorvenhu/strix/actions/workflows/image.yml/badge.svg?branch=main)](https://github.com/tjorvenhu/strix/actions/workflows/image.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Image](https://img.shields.io/badge/ghcr.io-tjorvenhu%2Fstrix-2a7d5f?logo=docker&logoColor=white)](https://github.com/tjorvenhu/strix/pkgs/container/strix)
![Platforms](https://img.shields.io/badge/linux-amd64%20%7C%20arm64-555)
[![Built with Anthropic Claude](https://img.shields.io/badge/Built_with-Anthropic_Claude-D97757?logo=claude&logoColor=white)](#built-with-anthropic-claude)

[Deutsch](README.md) · **English**

[Quick start](#quick-start) · [Features](#features) · [Installation](docs/installation.en.md) · [Documentation](#documentation) · [Contributing](#contributing)

</div>

<p align="center">
  <img src="docs/images/en/ziel.webp" alt="Video: entering a domain and its target in Strix. Strix fetches the certificate and puts the target live." width="100%">
</p>
<p align="center"><sub>A new target in real time: enter domain and service, Strix fetches the certificate and goes live. All recordings show sample data.</sub></p>

## Built with Anthropic Claude

**Strix was created with the help of [Claude](https://claude.com/claude-code), the AI model by Anthropic:** code, tests, interface and documentation. A human decides what gets built and what gets released. How this works and how the code is checked is described under [How Strix is made](#how-strix-is-made).

## What is Strix?

Strix is a web interface for [HAProxy](https://www.haproxy.org). It runs as a small Docker stack on the server that is meant to be your reverse proxy. In the browser you decide which domain points where.

- **No prior knowledge needed.** A wizard guides you through the setup. A new target takes two fields.
- **Nothing breaks.** HAProxy checks every change before it applies. If it rejects one, the previous configuration keeps running.
- **Everything in one place.** Certificates, sign-in in front of websites, protection rules, statistics and backups are built in. No extra container, no third-party service.
- **You stay independent.** Strix writes a regular `haproxy.cfg`. If you like, download a package that starts HAProxy entirely without Strix.

## Quick start

On a Linux server with Docker, as root:

```bash
mkdir -p /opt/strix && cd /opt/strix
curl -fsSLO https://raw.githubusercontent.com/tjorvenhu/strix/main/docker-compose.yml
docker compose up -d
```

Then open `http://<server-ip>:7080`. The wizard guides you through the rest.

<details>
<summary><b>No Docker yet?</b> The install script brings it along</summary>

For a fresh Debian or Ubuntu server, as root:

```bash
curl -fsSL https://raw.githubusercontent.com/tjorvenhu/strix/main/install.sh | sh
```

</details>

| You need | |
|---|---|
| **Server** | Linux, `amd64` or `arm64`, 1 GB of memory or more |
| **Software** | Docker with the Compose plugin |
| **Ports** | 80 and 443 free, 7080 for the setup |

Portainer and Dockge, corporate networks with a proxy, all settings, moving and troubleshooting: [Installation and operations](docs/installation.en.md).

## Features

### Everything at a glance

<p align="center">
  <img src="docs/images/en/uebersicht.webp" alt="The Strix overview: live traffic, requests of the last hour and certificates with their remaining validity" width="100%">
</p>

Live traffic by the second, health of your targets, validity of your certificates. Light and dark, in English and German, on your phone too.

### Websites for selected people only

<p align="center">
  <img src="docs/images/en/sperren.webp" alt="Video: restricting a website to two users. One of them then signs in and sees the page." width="100%">
</p>

Choose which people or groups may open a website. Visitors sign in before they see the page, with their Strix account or with your company account. This also works for services without a sign-in of their own. If a service accepts sign-in by header, Strix tells it who is there. For simple cases, a shared password or a list of allowed IP addresses is enough.

### SSH and other ports only after signing in

<p align="center">
  <img src="docs/images/en/portal.webp" alt="Captive portal: three people let through with address and remaining time, next to the settings of the portal page" width="100%">
</p>

With the captive portal a port stays closed until someone signs in on a web page. Their own connection is then let through for an hour, for SSH, remote desktop or an app that cannot handle a sign-in in front of it. After that it closes by itself.

### See who visits, and act right away

<p align="center">
  <img src="docs/images/en/statistik.webp" alt="Video: clicking a country in the statistics, looking at the requested paths and blocking the country." width="100%">
</p>

Click a country, address, path or status code and look deeper and deeper. Block an address or a whole country straight from the statistics.

### Reject attacks, with a reason

<p align="center">
  <img src="docs/images/en/abgewiesen.webp" alt="The list of rejected requests: address, reason, requested page and the button to add an exception" width="100%">
</p>

HAProxy recognizes typical attacks, addresses on public blocklists and attempts to guess passwords. A bot check without any third-party service comes on top. Every rejection shows its reason. If it hit the wrong visitor, add an exception right next to it.

> [!WARNING]
> The protection rules are **experimental** and off until you switch them on. They can also lock out wanted visitors and do not replace a full web application firewall. What they recognize and what they do not: [`docs/schutzregeln.md`](docs/schutzregeln.md) (German).

### And more

<table>
<tr>
<td width="50%"><img src="docs/images/en/ziele.webp" alt="All targets with health, lock and traffic of the last 24 hours"></td>
<td width="50%"><img src="docs/images/en/fehlerseiten.webp" alt="Choosing error pages, with preview"></td>
</tr>
<tr>
<td align="center"><sub>Targets with health and lock</sub></td>
<td align="center"><sub>Error pages: ready-made, your own design or your own file</sub></td>
</tr>
<tr>
<td><img src="docs/images/en/oidc.webp" alt="Sign-in page in front of a website: email and password, with the button “Sign in with Company” below"></td>
<td><img src="docs/images/en/rollen.webp" alt="User list with the four roles Everything, Reverse proxy, Read only and Websites only"></td>
</tr>
<tr>
<td align="center"><sub>Sign-in with the company account through OIDC (enterprise feature)</sub></td>
<td align="center"><sub>Four roles, from "Everything" to "Websites only"</sub></td>
</tr>
<tr>
<td><img src="docs/images/en/dns.webp" alt="Connecting a domain: choosing the DNS provider with search, including Hetzner, Cloudflare, IONOS and netcup"></td>
<td><img src="docs/images/en/erweitert.webp" alt="Editing a target, “Advanced” tab: rewriting the path and requiring client certificates"></td>
</tr>
<tr>
<td align="center"><sub>DNS at twelve providers</sub></td>
<td align="center"><sub>Rarely used options live under "Advanced"</sub></td>
</tr>
<tr>
<td><img src="docs/images/en/sicherung.webp" alt="Downloading a backup, storing one daily or taking HAProxy without Strix"></td>
<td><img src="docs/images/en/schutzregeln.webp" alt="Setting up protection rules: attack patterns, bans and suspicious behavior"></td>
</tr>
<tr>
<td align="center"><sub>Backup, also as HAProxy without Strix</sub></td>
<td align="center"><sub>Protection rules in a few switches</sub></td>
</tr>
</table>

| Area | What Strix can do |
|---|---|
| **Routing** | Domains to services on your network, load balancing with a standby, HTTP redirects, TCP ports, single paths to another service, path rewriting, compressed responses, TLS passthrough to the target, PROXY protocol. Plus import of an existing `haproxy.cfg` with preview, takeover of a running HAProxy including its certificates ([moving](docs/installation.en.md#moving-from-an-haproxy-on-the-host)) |
| **Certificates** | Let's Encrypt, ZeroSSL or your own ACME server, renewed automatically, wildcards included. Strix speaks ACME itself, without an extra program. You can also upload your own certificates. Client certificates (mTLS) per target, with a revocation list |
| **DNS** | Read and create records at Hetzner, Cloudflare, IONOS, netcup, INWX, deSEC, OVHcloud, Route 53, Azure DNS and DigitalOcean, on your own name server (RFC 2136) or in Infoblox. With any other provider, a CNAME record created once is enough for certificates |
| **Access** | Users, user groups, password or allowed addresses per website, exceptions for single paths, countries for all targets or per target, a captive portal for ports, a limit for too many requests |
| **Accounts** | Four roles, user groups, second factor, passkeys |
| **Monitoring** | Statistics, searchable log, alerts by email, Slack, Teams, Discord, Telegram, Mattermost or webhook, metrics for Prometheus |
| **Operations** | Updates on click or automatically, daily and encrypted backups, the last 50 versions of the configuration to go back to |
| **Larger environments** | Sign-in through OIDC, tested with Keycloak, a second server as standby, forwarding of the audit log to a SIEM, your own logo and color |
| **For experts** | Your own HAProxy lines per target. HAProxy checks them first, and Strix shows what changes |
| **Automation** | API with tokens and an [MCP server](docs/mcp.md) to control Strix from Claude and other AI clients |

Strix shows what is listed under "Larger environments" once you switch it on under "General", each feature on its own. It costs nothing.

IONOS, netcup, INWX, deSEC, OVHcloud, Route 53, Azure DNS, DigitalOcean and Infoblox have not been tried with a real account yet. They are tested against rebuilt interfaces. The same goes for sign-in with Entra ID, Google and Authentik, which follows their documentation. Feedback is welcome.

<details>
<summary><b>Control Strix from Claude</b></summary>

Create an API key in Strix under "API & MCP", then for example in Claude Code:

```bash
claude mcp add --scope user --transport http strix https://strix.example.org/api/mcp \
  --header "Authorization: Bearer strix_…"
```

A key has one of three permissions: read only, reverse proxy, or everything. With "everything" it can do what Strix can, including removing targets and installing updates. Only give that to clients you trust with it. More clients and all tools: [`docs/mcp.md`](docs/mcp.md) (German).

</details>

## How it works

Three containers and one folder for the data:

```mermaid
flowchart LR
    Visitors([Visitors]) -->|80, 443| HAProxy
    Admin([You in the browser]) -->|its own domain or port 7080| Strix

    subgraph Server["Your server"]
        HAProxy["<b>strix-haproxy</b><br/>official HAProxy image"]
        Strix["<b>strix</b><br/>interface and certificates"]
        Postgres[("<b>strix-postgres</b><br/>no network")]
    end

    Strix -->|check, reload| HAProxy
    Strix -->|Unix socket| Postgres
    HAProxy --> Targets([Your services])
```

If Strix stops, HAProxy keeps running and your websites stay reachable. Only new sign-ins in front of websites for selected users then wait for Strix. Anyone already signed in still gets through.

| Folder in `data/` | Contents |
|---|---|
| `haproxy/` | Configuration, certificates, error pages, blocklists |
| `strix/` | Keys and secrets of Strix |
| `acme/` | Accounts at the certificate authorities, renewal state |
| `postgres/` | Accounts, settings, history |
| `log/` | HAProxy log, source of the statistics |

**Built on:** Next.js, TypeScript, PostgreSQL, HAProxy 3.4.

## How Strix is made

Strix is developed with **[Claude Code](https://claude.com/claude-code)** by Anthropic. Contributions by Claude carry the note `Co-Authored-By: Claude` in the Git history.

What is made with AI has to pass the same checks as any other code. Before every release, these run automatically:

- more than 4800 tests, plus type checking and a linter
- checks against real HAProxy in several versions: configuration, sign-in, captive portal, client certificates, protection rules, error pages
- issuing certificates against a test server for ACME (Pebble) and a real name server (BIND)

The guidelines Claude follows here are public in [`CLAUDE.md`](CLAUDE.md) (German). Strix is an independent project and not a product of Anthropic.

## Security

Three things before you go into production:

1. **Close port 7080** once Strix runs on its own domain. Until then, the interface is unencrypted there.

   ```bash
   echo "STRIX_BIND=127.0.0.1" >> .env && docker compose up -d
   ```

2. **Hand out admin accounts sparingly and turn on the second factor.** Strix has access to the Docker socket. Anyone who manages Strix therefore has access to the server. Accounts for websites only cannot open the interface.
3. **Protect the data folder.** It contains private keys. The install script takes care of it, otherwise: `chmod 700 /opt/strix/data`.

Strix does not open firewalls. Found a vulnerability? Please do not open a public issue, follow [`SECURITY.md`](SECURITY.md) instead.

## Documentation

Apart from the installation guide, the documentation is written in German.

| Document | Contents |
|---|---|
| [Installation and operations](docs/installation.en.md) | All ways to install, settings, updates, backups, moving, troubleshooting |
| [Protection rules](docs/schutzregeln.md) | What is recognized, bans, bot check, limits |
| [High availability](docs/hochverfuegbarkeit.md) | A second server as standby |
| [Captive portal](docs/captive-portal.md) | Open ports and websites only after signing in |
| [DNS](docs/dns.md) | All providers, your own name server, certificates through a CNAME record |
| [API](docs/reverse-proxy-api.md) and [MCP](docs/mcp.md) | Control Strix from scripts and AI clients |
| [Audit log](docs/protokoll.md) | Reading, export, forwarding to a SIEM |
| [Reverse proxy](docs/reverse-proxy.md) and [Operations](docs/betrieb.md) | How Strix works inside and why |

## Contributing

Bug reports and ideas are welcome as an [issue](https://github.com/tjorvenhu/strix/issues), changes as a pull request. How to run, test and build Strix locally is described in [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

Copyright (C) 2026 Tjorven Hüther. Strix is free software under the [GNU Affero General Public License, version 3](LICENSE). You may use, modify and share Strix. If you distribute a modified version or offer it to others over a network, you must make its source code available under the same license. There is no warranty.

<details>
<summary><b>Third-party licenses and trademarks</b></summary>

- The bundled country table comes from [DB-IP](https://db-ip.com) ("IP to Country Lite", CC BY 4.0). Strix fetches new versions and the table of network operators ("IP to ASN Lite") from there.
- Networks of VPN providers and data centers come from [X4BNet](https://github.com/X4BNet/lists_vpn) (MIT), Tor exits from the [Tor Project](https://check.torproject.org/), the addresses of search engines and iCloud Private Relay from their operators.
- The flags come from [`flag-icons`](https://github.com/lipis/flag-icons) (MIT).
- The Hetzner and Cloudflare logos come from [Simple Icons](https://simpleicons.org) (CC0).
- HAProxy, Claude, Anthropic and the DNS and sign-in providers named here are trademarks of their owners. Strix is not affiliated with any of them.

</details>
