/**
 * Anfragen an den ACME-Server. Über `node:https` und nicht `fetch`: ein eigener Server im
 * Netz hat oft ein Zertifikat einer eigenen Stelle, und welchen Stellen eine Anfrage traut,
 * lässt sich bei `fetch` nicht je Anfrage sagen. Vertraut wird den Stellen von Node, denen
 * des Containers und den hinterlegten (`TRUST_DIR`). Ein Proxy aus der Umgebung gilt.
 */

import fs from 'node:fs';
import path from 'node:path';
import { Agent, request } from 'node:https';
import { getCACertificates } from 'node:tls';
import { TRUST_DIR } from '../haproxy/dns-credentials';

export interface AcmeResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
}

export type AcmeTransport = (url: string, init: { method: 'GET' | 'HEAD' | 'POST'; body?: string }) => Promise<AcmeResponse>;

const TIMEOUT_MS = 30_000;
const MAX_BODY = 1024 * 1024;

function trusted(): string[] {
  const own: string[] = [];
  try {
    for (const name of fs.readdirSync(TRUST_DIR)) {
      if (name.endsWith('.pem')) own.push(fs.readFileSync(path.join(/*turbopackIgnore: true*/ TRUST_DIR, name), 'utf8'));
    }
  } catch {
    // Der Ordner entsteht erst mit der ersten eigenen Stelle.
  }
  return [...getCACertificates('default'), ...getCACertificates('system'), ...own];
}

// `HTTPS_PROXY` und `NO_PROXY` gelten auch hier: in manchen Firmennetzen führt kein anderer Weg hinaus.
const agent = new Agent({ proxyEnv: process.env });

export const httpsTransport: AcmeTransport = (url, { method, body }) =>
  new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        agent,
        ca: trusted(),
        timeout: TIMEOUT_MS,
        headers: {
          'User-Agent': 'Strix',
          ...(body === undefined ? {} : { 'Content-Type': 'application/jose+json', 'Content-Length': Buffer.byteLength(body) }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY) req.destroy(new Error('Die Antwort des ACME-Servers ist zu groß.'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          const headers: AcmeResponse['headers'] = {};
          for (const [name, value] of Object.entries(res.headers)) headers[name] = Array.isArray(value) ? value[0] : value;
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error('Der ACME-Server antwortet nicht.')));
    req.on('error', reject);
    req.end(body);
  });
