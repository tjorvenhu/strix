import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV !== 'production';

// `base-uri`, `form-action` und `frame-ancestors` erben nichts von `default-src`.
const COMMON = "style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
// Der Dev-Server von Turbopack braucht 'unsafe-eval' für das Nachladen.
const CSP = isDev
  ? `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; connect-src 'self' ws:; ${COMMON}`
  : `default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self'; ${COMMON}`;

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  turbopack: {},
  // Der Treiber öffnet Sockets und bleibt außerhalb des Bündels. Next legt ihn
  // dafür in den Standalone-Baum, wo ihn der Server zur Laufzeit lädt.
  serverExternalPackages: ['postgres'],
  /**
   * Zwei Dinge, die zur Laufzeit gelesen und nicht importiert werden: die
   * mitgelieferte Länder-Tabelle (lib/geoip/store.ts) und die Docker-Anbindung,
   * die auch `bin/strix-ctl.mjs` benutzt.
   */
  outputFileTracingIncludes: {
    '/api/**': ['./lib/geoip/data/**', './lib/docker/*.mjs'],
  },
  // Seiten, die umgezogen sind: Lesezeichen und Links in schon verschickten Mails.
  redirects: async () => {
    const moved = (source: string, key: string, value: string, destination: string) => ({
      source,
      has: [{ type: 'query' as const, key, value }],
      destination,
      permanent: false,
    });
    return [
      moved('/reverse-proxy/einstellungen', 'bereich', 'zugriff', '/zugriff'),
      moved('/reverse-proxy/einstellungen', 'bereich', 'laender', '/besucher?bereich=listen'),
      moved('/zugriff', 'bereich', 'laender', '/besucher?bereich=listen'),
      moved('/reverse-proxy/einstellungen', 'bereich', 'dns', '/reverse-proxy/zertifikate?bereich=ausstellung'),
      moved('/system', 'bereich', 'zertifikate', '/reverse-proxy/zertifikate?bereich=ausstellung'),
      moved('/reverse-proxy/logs', 'ansicht', 'fassungen', '/reverse-proxy/einstellungen?bereich=fassungen'),
    ];
  },
  headers: async () => [
    {
      source: '/(.*)',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Content-Security-Policy', value: `${CSP}; form-action 'self'` },
      ],
    },
    {
      // Die Anmeldung vor einer Website: danach geht es auf die Website, und leitet die weiter
      // auf eine andere Domain, zählte das für den Browser noch zum Formular.
      // Die Seiten des Captive Portals tragen ihre Schrift in sich: unter ihrer Domain ist keine Datei erreichbar.
      source: '/api/access/:path*',
      headers: [{ key: 'Content-Security-Policy', value: CSP.replace("font-src 'self'", "font-src 'self' data:") }],
    },
    {
      // Nach der Anmeldung fragt sie unter ihren Namen für IPv4 und IPv6 nach.
      source: '/api/access/portal',
      headers: [{ key: 'Content-Security-Policy', value: CSP.replace("connect-src 'self'", "connect-src 'self' https:").replace("font-src 'self'", "font-src 'self' data:") }],
    },
    {
      // Hochgeladene Bilder der Darstellung, ohne Anmeldung erreichbar. Ein SVG, das
      // jemand direkt öffnet, ist sonst ein Dokument der Oberfläche: `sandbox` hält
      // darin alles an. Steht nach der Regel oben, damit dieser Wert gewinnt; was eine
      // Route selbst setzt, überschreibt Next mit diesen Regeln.
      source: '/api/branding/:path(logo/.*|favicon)',
      headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" }],
    },
  ],
};

export default nextConfig;
