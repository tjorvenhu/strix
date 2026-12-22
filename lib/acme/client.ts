/**
 * Das Protokoll, mit dem Let's Encrypt und andere Stellen Zertifikate ausstellen (RFC 8555).
 *
 * Der Ablauf: Konto anmelden, Auftrag für die Domains anlegen, zu jeder Domain beweisen, dass
 * sie uns gehört (HTTP-01 oder DNS-01), dann den Antrag schicken und das Zertifikat abholen.
 * Jede Anfrage ist mit dem Schlüssel des Kontos unterschrieben und trägt eine Einmalzahl.
 *
 * Kennt weder Dateien noch DNS noch HAProxy: wie bewiesen wird, bringt der Aufrufer mit
 * (`Solver`). Die Verbindung auch, damit `tests/acme/client.test.ts` einen Server nachstellt.
 */

import { createHash, createHmac, createPublicKey, sign, type KeyObject } from 'node:crypto';
import type { AcmeResponse, AcmeTransport } from './http';

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');

export class AcmeError extends Error {
  constructor(
    message: string,
    /** `urn:ietf:params:acme:error:…`, soweit der Server einen Grund nennt. */
    readonly type: string | null = null,
    readonly status: number | null = null
  ) {
    super(message);
    this.name = 'AcmeError';
  }
}

export interface Challenge {
  type: string;
  url: string;
  token: string;
  status: string;
  error?: Problem;
}

interface Problem {
  type?: string;
  detail?: string;
  subproblems?: { detail?: string; identifier?: { value?: string } }[];
}

interface Authorization {
  status: string;
  identifier: { value: string };
  wildcard?: boolean;
  challenges: Challenge[];
}

interface Order {
  status: string;
  authorizations: string[];
  finalize: string;
  certificate?: string;
  error?: Problem;
}

interface Directory {
  newNonce: string;
  newAccount: string;
  newOrder: string;
  meta?: { externalAccountRequired?: boolean };
}

/** Eine Aufgabe, wie sie zu beantworten ist. */
export interface Proof {
  /** Ohne `*.` davor: eine Wildcard wird am Namen darunter bewiesen. */
  domain: string;
  token: string;
  /** Was unter `/.well-known/acme-challenge/<token>` stehen muss. */
  keyAuthorization: string;
  /** Was als TXT unter `_acme-challenge.<domain>` stehen muss. */
  dnsValue: string;
}

export interface Solver {
  type: 'http-01' | 'dns-01';
  /** Alle Antworten bereitlegen. Kehrt zurück, wenn der Server sie sehen kann. */
  present(proofs: readonly Proof[]): Promise<void>;
  /** Wieder wegräumen, auch nach einem Fehler. */
  cleanup(proofs: readonly Proof[]): Promise<void>;
}

const NAMES: Record<string, { alg: string; hash: string }> = {
  'P-256': { alg: 'ES256', hash: 'sha256' },
  'P-384': { alg: 'ES384', hash: 'sha384' },
  RSA: { alg: 'RS256', hash: 'sha256' },
};

/** Der öffentliche Teil als JWK, mit genau den Feldern, die der Fingerabdruck zählt, in ihrer Reihenfolge. */
export function publicJwk(key: KeyObject): Record<string, string> {
  const jwk = createPublicKey(key).export({ format: 'jwk' }) as Record<string, string>;
  return jwk.kty === 'RSA' ? { e: jwk.e, kty: 'RSA', n: jwk.n } : { crv: jwk.crv, kty: 'EC', x: jwk.x, y: jwk.y };
}

export function thumbprint(key: KeyObject): string {
  return createHash('sha256').update(JSON.stringify(publicJwk(key))).digest('base64url');
}

function problemText(problem: Problem | undefined): string {
  if (!problem) return '';
  const details = (problem.subproblems ?? []).map((sub) => [sub.identifier?.value, sub.detail].filter(Boolean).join(': '));
  return [problem.type, problem.detail, ...details].filter(Boolean).join(' ');
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface AccountOptions {
  email: string | null;
  eab?: { keyId: string; hmacKey: string } | null;
  /** Die Adresse des Kontos von einer früheren Anmeldung. */
  url?: string | null;
}

export class AcmeClient {
  private directory: Directory | null = null;
  private nonce: string | null = null;
  private account: string | null = null;

  constructor(
    private readonly directoryUrl: string,
    private readonly key: KeyObject,
    private readonly transport: AcmeTransport,
    private readonly log: (line: string) => void = () => undefined,
    /** Wie lange zwischen zwei Nachfragen gewartet wird, wenn der Server nichts sagt. */
    private readonly pollMs = 2_000
  ) {}

  private async endpoints(): Promise<Directory> {
    if (this.directory) return this.directory;
    const res = await this.transport(this.directoryUrl, { method: 'GET' });
    const directory = parse<Partial<Directory>>(res);
    if (res.status !== 200 || !directory?.newNonce || !directory.newAccount || !directory.newOrder) {
      throw new AcmeError(`Unter ${this.directoryUrl} antwortet kein ACME-Server (${res.status}).`, null, res.status);
    }
    return (this.directory = directory as Directory);
  }

  private async takeNonce(): Promise<string> {
    const kept = this.nonce;
    this.nonce = null;
    if (kept) return kept;
    const res = await this.transport((await this.endpoints()).newNonce, { method: 'HEAD' });
    const nonce = res.headers['replay-nonce'];
    if (!nonce) throw new AcmeError('Der ACME-Server gibt keine Einmalzahl heraus.');
    return nonce;
  }

  private signature(input: string): string {
    const jwk = publicJwk(this.key);
    const { hash } = NAMES[jwk.kty === 'RSA' ? 'RSA' : jwk.crv];
    return sign(hash, Buffer.from(input), { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  }

  /** Eine unterschriebene Anfrage. `payload: null` liest nur (POST-as-GET). */
  private async post(url: string, payload: object | null): Promise<AcmeResponse> {
    const jwk = publicJwk(this.key);
    const kind = NAMES[jwk.kty === 'RSA' ? 'RSA' : jwk.crv];
    if (!kind) throw new AcmeError('Der Schlüssel des Kontos hat eine unbekannte Art.');
    for (let attempt = 0; ; attempt++) {
      const head = { alg: kind.alg, nonce: await this.takeNonce(), url, ...(this.account ? { kid: this.account } : { jwk }) };
      const signed = `${b64(JSON.stringify(head))}.${payload === null ? '' : b64(JSON.stringify(payload))}`;
      const [protectedHead, body] = signed.split('.');
      const res = await this.transport(url, {
        method: 'POST',
        body: JSON.stringify({ protected: protectedHead, payload: body, signature: this.signature(signed) }),
      });
      this.nonce = res.headers['replay-nonce'] ?? null;
      if (res.status < 400) return res;
      const problem = parse<Problem>(res) ?? undefined;
      // Eine verbrauchte Einmalzahl ist kein Fehler: die Antwort bringt die nächste mit.
      if (problem?.type === 'urn:ietf:params:acme:error:badNonce' && attempt < 9) continue;
      throw new AcmeError(problemText(problem) || `Der ACME-Server antwortet mit ${res.status}.`, problem?.type ?? null, res.status);
    }
  }

  /** Das Konto anmelden, oder das vorhandene zu diesem Schlüssel nehmen. Zurück kommt seine Adresse. */
  async login({ email, eab, url }: AccountOptions): Promise<string> {
    if (url) return (this.account = url);
    const { newAccount, meta } = await this.endpoints();
    let binding: object | undefined;
    if (eab) {
      const head = b64(JSON.stringify({ alg: 'HS256', kid: eab.keyId, url: newAccount }));
      const payload = b64(JSON.stringify(publicJwk(this.key)));
      binding = {
        protected: head,
        payload,
        signature: createHmac('sha256', Buffer.from(eab.hmacKey, 'base64url')).update(`${head}.${payload}`).digest('base64url'),
      };
    } else if (meta?.externalAccountRequired) {
      this.log('Der ACME-Server verlangt External Account Binding.');
    }
    const res = await this.post(newAccount, {
      termsOfServiceAgreed: true,
      ...(email ? { contact: [`mailto:${email}`] } : {}),
      ...(binding ? { externalAccountBinding: binding } : {}),
    });
    const account = res.headers.location;
    if (!account) throw new AcmeError('Der ACME-Server nennt keine Adresse für das Konto.');
    return (this.account = account);
  }

  async updateContact(email: string): Promise<void> {
    if (this.account) await this.post(this.account, { contact: [`mailto:${email}`] });
  }

  /** Nachfragen, bis `done` etwas liefert. */
  private async poll<T>(url: string, limitMs: number, done: (value: T) => boolean, what: string): Promise<T> {
    const until = Date.now() + limitMs;
    for (;;) {
      const res = await this.post(url, null);
      const value = parse<T>(res);
      if (value && done(value)) return value;
      if (Date.now() > until) throw new AcmeError(`${what}: der ACME-Server ist nach ${Math.round(limitMs / 1000)} Sekunden noch nicht fertig.`);
      const after = Number(res.headers['retry-after']);
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : this.pollMs);
    }
  }

  private proof(domain: string, token: string): Proof {
    const keyAuthorization = `${token}.${thumbprint(this.key)}`;
    return { domain, token, keyAuthorization, dnsValue: createHash('sha256').update(keyAuthorization).digest('base64url') };
  }

  /** Ein Zertifikat ausstellen lassen. Zurück kommt die ganze Kette als PEM, das eigene zuerst. */
  async issue(domains: readonly string[], csr: Buffer, solver: Solver): Promise<string> {
    const { newOrder } = await this.endpoints();
    const created = await this.post(newOrder, { identifiers: domains.map((value) => ({ type: 'dns', value })) });
    const orderUrl = created.headers.location;
    const order = parse<Order>(created);
    if (!orderUrl || !order) throw new AcmeError('Der ACME-Server hat den Auftrag nicht angelegt.');

    const open: { url: string; challenge: Challenge; proof: Proof }[] = [];
    for (const url of order.authorizations) {
      const authorization = parse<Authorization>(await this.post(url, null));
      if (!authorization) throw new AcmeError('Der ACME-Server nennt die Prüfung einer Domain nicht.');
      // Vor Kurzem bewiesen: gilt noch.
      if (authorization.status === 'valid') continue;
      const { value } = authorization.identifier;
      const challenge = authorization.challenges.find((entry) => entry.type === solver.type);
      if (!challenge) {
        throw new AcmeError(`Für ${value} bietet der ACME-Server ${solver.type.toUpperCase()} nicht an.`);
      }
      open.push({ url, challenge, proof: this.proof(value, challenge.token) });
    }

    const proofs = open.map((entry) => entry.proof);
    if (proofs.length > 0) {
      try {
        await solver.present(proofs);
        for (const { url, challenge, proof } of open) {
          this.log(`${proof.domain}: Prüfung läuft`);
          await this.post(challenge.url, {});
          const result = await this.poll<Authorization>(url, 180_000, (value) => value.status !== 'pending' && value.status !== 'processing', proof.domain);
          if (result.status !== 'valid') {
            const failed = result.challenges.find((entry) => entry.error)?.error;
            throw new AcmeError(`${proof.domain}: ${problemText(failed) || 'Die Prüfung ist gescheitert.'}`, failed?.type ?? null);
          }
          this.log(`${proof.domain}: bestätigt`);
        }
      } finally {
        await solver.cleanup(proofs);
      }
    }

    this.log('Zertifikat wird angefordert');
    await this.poll<Order>(orderUrl, 60_000, (value) => value.status !== 'pending', 'Auftrag');
    await this.post(order.finalize, { csr: b64(csr) });
    const ready = await this.poll<Order>(orderUrl, 180_000, (value) => value.status === 'valid' || value.status === 'invalid', 'Ausstellung');
    if (ready.status !== 'valid' || !ready.certificate) {
      throw new AcmeError(problemText(ready.error) || 'Der ACME-Server hat den Antrag abgelehnt.', ready.error?.type ?? null);
    }
    const { body } = await this.post(ready.certificate, null);
    if (!body.includes('-----BEGIN CERTIFICATE-----')) throw new AcmeError('Der ACME-Server hat kein Zertifikat geliefert.');
    return body;
  }
}

function parse<T>(res: AcmeResponse): T | null {
  try {
    return JSON.parse(res.body) as T;
  } catch {
    return null;
  }
}
