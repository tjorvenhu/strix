/**
 * HTTP-01: HAProxy leitet `/.well-known/acme-challenge/` an diesen Port weiter
 * (`backend acme_challenge` in `base-config.ts`), und hier steht die Antwort, solange eine
 * Prüfung läuft. Danach ist der Port wieder zu.
 */

import { createServer, type Server } from 'node:http';
import type { Proof, Solver } from './client';

export const CHALLENGE_PORT = 8888;
const PREFIX = '/.well-known/acme-challenge/';

interface State {
  answers: Map<string, string>;
  server: Server | null;
  users: number;
}

// Next lädt ein Modul je Bündel: Routen und Scheduler teilen sich den einen Port.
const g = globalThis as typeof globalThis & { __strixAcmeChallenge?: State };
const state = (g.__strixAcmeChallenge ??= { answers: new Map(), server: null, users: 0 });

async function open(port: number): Promise<void> {
  state.users++;
  if (state.server) return;
  const server = createServer((req, res) => {
    const token = req.url?.startsWith(PREFIX) ? req.url.slice(PREFIX.length).split('?')[0] : '';
    const answer = state.answers.get(token);
    res.writeHead(answer ? 200 : 404, { 'Content-Type': 'text/plain' }).end(answer ?? '');
  });
  state.server = server;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  }).catch((err: unknown) => {
    state.server = null;
    state.users--;
    throw new Error(`Port ${port} für die Prüfung der Domains ist nicht frei: ${err instanceof Error ? err.message : err}`);
  });
}

function close(): void {
  state.users = Math.max(0, state.users - 1);
  if (state.users > 0 || !state.server) return;
  state.server.closeAllConnections();
  state.server.close();
  state.server = null;
}

export function httpSolver(port = CHALLENGE_PORT): Solver {
  let opened = false;
  return {
    type: 'http-01',
    async present(proofs: readonly Proof[]) {
      await open(port);
      opened = true;
      for (const { token, keyAuthorization } of proofs) state.answers.set(token, keyAuthorization);
    },
    async cleanup(proofs: readonly Proof[]) {
      for (const { token } of proofs) state.answers.delete(token);
      if (opened) close();
      opened = false;
    },
  };
}
