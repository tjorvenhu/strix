/**
 * Der Weg einer Nachricht zu einem Kanal: ein POST mit JSON über Node, wie
 * beim HTTP-Endpunkt des Protokolls (`lib/audit-log/transport.ts`).
 *
 * Eigene Funktion und nicht `postJson` von dort, weil hier die Adresse ein
 * Geheimnis ist. Die Meldungen von Node nennen sie (`getaddrinfo ENOTFOUND
 * hooks.example.org`), und sie landeten sonst in der Datenbank, im Protokoll
 * und im Log. Hinaus geht deshalb nur der Status und ein Grund aus einer
 * eigenen Liste. Den Satz, mit dem der Dienst ablehnt („chat not found"), gibt
 * es dazu, solange nichts aus dem Zugang darin steht.
 *
 * Node folgt keiner Weiterleitung von selbst: 3xx ist ein Fehlschlag.
 */

import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { germanText, msg, type Message } from '../i18n/translate';
import { hostOf, inOwnNetwork } from './channel-access';
import { oneLine } from './channel-message';
import type { ChannelRequest } from './channel-format';

/** Für die ganze Anfrage, nicht je Paket: ein Server, der tropfenweise antwortet, hält sonst ewig auf. */
export const CHANNEL_TIMEOUT_MS = 10_000;
const MAX_ANSWER = 4096;
const MAX_REASON = 160;

/** Ein Fehlschlag mit einem Text, den Seite, Protokoll und Log zeigen dürfen. */
export class ChannelError extends Error {
  constructor(readonly detail: Message) {
    super(germanText(detail));
    this.name = 'ChannelError';
  }
}

const outsideRefused = () =>
  new ChannelError(msg('Mit http:// geht es nur an Adressen im eigenen Netz. Nach außen braucht es https://.'));

/**
 * Namensauflösung für http://: jede Adresse des Namens muss im eigenen Netz
 * liegen. Geprüft wird die, zu der verbunden wird, nicht eine vorher gefragte.
 */
const ownNetworkLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    if (addresses.length === 0 || addresses.some((entry) => !inOwnNetwork(entry.address))) {
      return callback(outsideRefused(), '', 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** Ein Fehler der Verbindung in Worten. Nie die Meldung von Node: sie nennt die Adresse. */
function connectionError(err: unknown): ChannelError {
  if (err instanceof ChannelError) return err;
  const raw = (err as NodeJS.ErrnoException | null)?.code;
  const code = typeof raw === 'string' && /^[A-Z0-9_]{2,60}$/.test(raw) ? raw : 'UNKNOWN';
  switch (code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return new ChannelError(msg('Der Name des Servers lässt sich nicht auflösen.'));
    case 'ECONNREFUSED':
      return new ChannelError(msg('Der Server nimmt keine Verbindung an.'));
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return new ChannelError(msg('Der Server ist nicht erreichbar.'));
    case 'ECONNRESET':
    case 'EPIPE':
      return new ChannelError(msg('Der Server hat die Verbindung abgebrochen.'));
  }
  if (/CERT|SELF_SIGNED|ISSUER|VERIFY|ALTNAME/.test(code)) {
    return new ChannelError(msg('Das Zertifikat des Servers ist nicht gültig ({code}).', { code }));
  }
  return new ChannelError(msg('Die Verbindung ist gescheitert ({code}).', { code }));
}

/** Alles aus der Anfrage, was in keiner Meldung stehen darf: Host, Teile des Pfads, Werte der Abfrage. */
function secretsOf(request: ChannelRequest): string[] {
  const url = new URL(request.url);
  const parts = [url.host, url.hostname, ...url.pathname.split(/[/:]/), ...url.searchParams.values(), ...Object.values(request.headers)];
  return [...new Set(parts.flatMap((part) => [part, safeDecode(part)]))].filter((part) => part.length >= 6).map((part) => part.toLowerCase());
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Der Grund, den der Dienst nennt, oder `null`, wenn er nichts Zeigbares sagt. */
export function reasonFrom(answer: string, secrets: readonly string[]): string | null {
  let text = answer.trim();
  if (text.startsWith('{')) {
    try {
      const body = JSON.parse(text) as Record<string, unknown>;
      const nested = body.error && typeof body.error === 'object' ? (body.error as Record<string, unknown>).message : body.error;
      // Telegram: description. Discord und Mattermost: message. Sonst: error.
      const found = [body.description, body.message, nested].find((entry) => typeof entry === 'string' && entry.trim() !== '');
      if (typeof found !== 'string') return null;
      text = found;
    } catch {
      return null;
    }
  }
  text = oneLine(text);
  if (text === '' || text.length > MAX_REASON || /[<>]|:\/\//.test(text)) return null;
  const lower = text.toLowerCase();
  return secrets.some((secret) => lower.includes(secret)) ? null : text;
}

function statusError(status: number, answer: string, request: ChannelRequest): ChannelError {
  if (status >= 300 && status < 400) {
    return new ChannelError(msg('Status {status}: Der Server leitet weiter, und Strix folgt keiner Weiterleitung.', { status }));
  }
  const reason = reasonFrom(answer, secretsOf(request)) ?? http.STATUS_CODES[status] ?? null;
  return new ChannelError(reason ? msg('Status {status}: {reason}', { status, reason }) : msg('Status {status}', { status }));
}

/**
 * Eine Anfrage abschicken. Zugestellt heißt: der Dienst antwortet mit 2xx.
 * Wirft `ChannelError` und nichts anderes.
 */
export function sendChannelRequest(request: ChannelRequest, timeoutMs = CHANNEL_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let outgoing: http.ClientRequest | null = null;
    const done = (err: ChannelError | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outgoing?.destroy();
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(
      () => done(new ChannelError(msg('Keine Antwort innerhalb von {seconds} Sekunden.', { seconds: Math.round(timeoutMs / 1000) }))),
      timeoutMs
    );

    try {
      const url = new URL(request.url);
      const secure = url.protocol === 'https:';
      // Bei einer IP-Adresse fragt Node nicht nach dem Namen, `lookup` liefe also nie.
      if (!secure && net.isIP(hostOf(url)) !== 0 && !inOwnNetwork(hostOf(url))) return done(outsideRefused());

      outgoing = (secure ? https : http).request(
        url,
        {
          method: 'POST',
          headers: {
            ...request.headers,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(request.body),
            'User-Agent': 'Strix',
          },
          agent: false,
          ...(secure ? {} : { lookup: ownNetworkLookup }),
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status >= 200 && status < 300) return done(null);
          let answer = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            answer += chunk;
            if (answer.length > MAX_ANSWER) done(statusError(status, '', request));
          });
          response.on('end', () => done(statusError(status, answer, request)));
          response.on('error', () => done(statusError(status, '', request)));
        }
      );
      outgoing.on('error', (err) => done(connectionError(err)));
      outgoing.end(request.body);
    } catch (err) {
      done(connectionError(err));
    }
  });
}
