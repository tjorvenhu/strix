/**
 * Anfragen an fremde Server, denen auch eine eigene Zertifizierungsstelle reicht: ACME-Server und
 * Anmeldeanbieter. Über `node:https` und nicht `fetch`: ein Server im eigenen Netz hat oft ein
 * Zertifikat einer eigenen Stelle, und welchen Stellen eine Anfrage traut, lässt sich bei `fetch`
 * nicht je Anfrage sagen. Vertraut wird den Stellen von Node, denen des Containers und den
 * hinterlegten Dateien (`*.pem`) in `trust`. Ein Proxy aus der Umgebung gilt.
 *
 * `http://` geht nur, wo der Aufrufer es zulässt: ein acme-dns-Server im eigenen Netz hat oft kein
 * Zertifikat.
 *
 * Node folgt keiner Weiterleitung von selbst, und das bleibt so.
 */

import fs from 'node:fs';
import path from 'node:path';
import { Agent as PlainAgent, request as plainRequest } from 'node:http';
import { Agent, request } from 'node:https';
import { getCACertificates } from 'node:tls';

export interface OutboundResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface OutboundInit {
  method: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Ordner mit eigenen Zertifizierungsstellen. */
  trust: readonly string[];
  timeoutMs: number;
}

const MAX_BODY = 1024 * 1024;

function trusted(dirs: readonly string[]): string[] {
  const own = dirs.flatMap((dir) => {
    try {
      return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith('.pem'))
        .map((name) => fs.readFileSync(path.join(/*turbopackIgnore: true*/ dir, name), 'utf8'));
    } catch {
      // Der Ordner entsteht erst mit der ersten eigenen Stelle.
      return [];
    }
  });
  return [...getCACertificates('default'), ...getCACertificates('system'), ...own];
}

// `HTTPS_PROXY` und `NO_PROXY` gelten auch hier: in manchen Firmennetzen führt kein anderer Weg hinaus.
const agent = new Agent({ proxyEnv: process.env });
const plainAgent = new PlainAgent({ proxyEnv: process.env });

export function outbound(url: string, { method, headers, body, trust, timeoutMs }: OutboundInit): Promise<OutboundResponse> {
  return new Promise((resolve, reject) => {
    const { host, protocol } = new URL(url);
    const plain = protocol === 'http:';
    const req = (plain ? plainRequest : request)(
      url,
      {
        method,
        ...(plain ? { agent: plainAgent } : { agent, ca: trusted(trust) }),
        headers: { 'User-Agent': 'Strix', ...headers, ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY) req.destroy(new Error(`Die Antwort von ${host} ist zu groß.`));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          const answered: OutboundResponse['headers'] = {};
          for (const [name, value] of Object.entries(res.headers)) answered[name] = Array.isArray(value) ? value[0] : value;
          resolve({ status: res.statusCode ?? 0, headers: answered, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      }
    );
    // Für die ganze Anfrage, nicht je Paket: ein Server, der tropfenweise antwortet, hielte sonst ewig auf.
    const timer = setTimeout(() => req.destroy(new Error(`${host} antwortet nicht.`)), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(body);
  });
}
