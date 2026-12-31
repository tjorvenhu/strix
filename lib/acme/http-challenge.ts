/**
 * HTTP-01: HAProxy leitet `/.well-known/acme-challenge/` an diesen Port weiter
 * (`backend acme_challenge` in `base-config.ts`), und hier steht die Antwort, solange eine
 * Prüfung läuft. Danach ist der Port wieder zu.
 *
 * Vorher wartet Strix, bis die Nameserver die Domain kennen: den Eintrag hat es oft selbst eben erst
 * angelegt, und die Zertifizierungsstelle sucht zuerst danach. Kennen sie ihn nicht, entscheidet trotzdem
 * sie: im eigenen Netz kann eine Domain anders aussehen als draußen.
 */

import { createServer, type Server } from 'node:http';
import { Resolver } from 'node:dns/promises';
import { nameserverAddresses } from '../dns/nameservers';
import type { Proof, Solver } from './client';
import { seenOnAll, sleep } from './nameserver-wait';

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

/** So lange darf ein Eintrag brauchen. Bei den meisten Anbietern sind es Sekunden. */
const VISIBLE_MS = 90_000;
/** Die Zertifizierungsstelle fragt von mehreren Orten aus, und nicht überall steht er gleichzeitig. */
const SETTLE_MS = 10_000;

async function knows(resolver: Resolver, domain: string): Promise<boolean> {
  const asked = await Promise.allSettled([resolver.resolve4(domain), resolver.resolve6(domain), resolver.resolveCname(domain)]);
  if (asked.some((answer) => answer.status === 'fulfilled' && answer.value.length > 0)) return true;
  const failed = asked.find((answer) => answer.status === 'rejected');
  if (failed) throw failed.reason;
  return false;
}

/** Ob einer der Einträge erst während des Wartens erschien. */
async function awaitNames(domains: readonly string[], log: (line: string) => void): Promise<boolean> {
  const fresh = await Promise.all(
    domains.map(async (domain) => {
      const servers = await nameserverAddresses(new Resolver({ timeout: 2_000, tries: 1 }), domain).catch(() => []);
      if (servers.length === 0) return false;
      const { state, waited } = await seenOnAll(servers, (resolver) => knows(resolver, domain), VISIBLE_MS);
      if (state === 'late') log(`${domain}: Die Nameserver kennen die Domain nach ${VISIBLE_MS / 1000} Sekunden noch nicht`);
      return state === 'all' && waited;
    })
  );
  if (!fresh.includes(true)) return false;
  log('Der DNS-Eintrag ist auf allen Nameservern zu sehen');
  await sleep(SETTLE_MS);
  return true;
}

export interface HttpSolver extends Solver {
  /** Ein DNS-Eintrag war eben erst da. Dann lohnt ein zweiter Versuch. */
  fresh: () => boolean;
}

export function httpSolver(log: (line: string) => void = () => undefined, port = CHALLENGE_PORT): HttpSolver {
  let opened = false;
  let fresh = false;
  return {
    fresh: () => fresh,
    type: 'http-01',
    async present(proofs: readonly Proof[]) {
      fresh = (await awaitNames(proofs.map((proof) => proof.domain), log)) || fresh;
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
