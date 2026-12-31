/** Anfragen an den ACME-Server. Wem sie trauen, steht in `lib/outbound.ts`. */

import { TRUST_DIR } from '../haproxy/dns-credentials';
import { outbound, type OutboundResponse } from '../outbound';

export type AcmeResponse = OutboundResponse;

export type AcmeTransport = (url: string, init: { method: 'GET' | 'HEAD' | 'POST'; body?: string }) => Promise<AcmeResponse>;

const TIMEOUT_MS = 30_000;

export const httpsTransport: AcmeTransport = (url, { method, body }) =>
  outbound(url, {
    method,
    body,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/jose+json' },
    trust: [TRUST_DIR],
    timeoutMs: TIMEOUT_MS,
  });
