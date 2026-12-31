# syntax=docker/dockerfile:1

# Strix: die Oberfläche und das Kommando, mit dem der Container sein HAProxy erreicht. HAProxy
# selbst läuft im offiziellen Abbild daneben, siehe docker-compose.yml.

ARG NODE_IMAGE=node:24-bookworm-slim

# ── Bauen ────────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS builder
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

RUN npm install -g pnpm@11.17.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

# ── Laufen ───────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runner

# Was die Kommandos aus lib/haproxy/ auf der Maschine erwarten: bash, socat
# (Stats-Socket), ss (belegte Ports), openssl (Platzhalter-Zertifikat) und curl, dazu die üblichen Textwerkzeuge. gpg verschlüsselt die Sicherung (lib/backup/):
# nur das Paket `gpg`, ohne gpg-agent und dirmngr, die `gnupg` mitbrächte.
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates coreutils curl gawk grep iproute2 openssl procps sed socat tzdata \
      gpg \
    && rm -rf /var/lib/apt/lists/*

ARG STRIX_VERSION=dev
LABEL org.opencontainers.image.title="Strix" \
      org.opencontainers.image.description="Weboberfläche für HAProxy mit automatischen Zertifikaten" \
      org.opencontainers.image.source="https://github.com/tjorvenhu/strix" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${STRIX_VERSION}"

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=7080 \
    HOSTNAME=0.0.0.0 \
    STRIX_VERSION=${STRIX_VERSION} \
    STRIX_DATA_DIR=/data

WORKDIR /app

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# Zur Laufzeit gelesen und nicht importiert: die Länder-Tabelle, und die
# Docker-Anbindung, die auch bin/strix-ctl.mjs benutzt.
COPY --from=builder /app/lib/geoip/data ./lib/geoip/data
COPY --from=builder /app/lib/docker/engine.mjs /app/lib/docker/replace.mjs ./lib/docker/
COPY --from=builder /app/bin ./bin
# bin/strix-admin.mjs spricht ohne den Server mit Postgres und braucht dafür den
# Treiber unter einem Pfad, den Node von /app/bin aus findet. Im Standalone-Baum
# liegt er nur dort, wohin der Build ihn für den Server gelegt hat.
COPY --from=builder /app/node_modules/postgres ./bin/node_modules/postgres
COPY docker/haproxy docker/strix-reload docker/strix-admin /usr/local/bin/
RUN chmod +x /usr/local/bin/haproxy /usr/local/bin/strix-reload /usr/local/bin/strix-admin
# Die früheren Namen der Kommandos. Der Updater einer älteren Fassung ruft im neuen Abbild
# `bin/tyto-ctl.mjs` auf.
RUN for old in tyto hapm; do \
      ln -s strix-ctl.mjs "/app/bin/$old-ctl.mjs" \
      && ln -s strix-reload "/usr/local/bin/$old-reload" \
      && ln -s strix-admin "/usr/local/bin/$old-admin" || exit 1; \
    done

VOLUME ["/data", "/etc/haproxy", "/run/haproxy", "/var/log/haproxy", "/root/.acme.sh"]
EXPOSE 7080

# Gefragt wird dort, wo die Oberfläche lauscht (STRIX_BIND): mit einer festen Adresse des
# Servers antwortet 127.0.0.1 nicht, Strix gälte als krank, und HAProxy startete nie.
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD case "$HOSTNAME" in ""|0.0.0.0|::) host=127.0.0.1 ;; *:*) host="[$HOSTNAME]" ;; *) host="$HOSTNAME" ;; esac; \
    curl -fsS --noproxy '*' "http://$host:${PORT}/api/health" >/dev/null || exit 1

# Der Vorlader trägt die echte Gegenstelle in jede Anfrage ein, siehe bin/remote-addr.mjs.
CMD ["node", "--import", "/app/bin/remote-addr.mjs", "server.js"]
