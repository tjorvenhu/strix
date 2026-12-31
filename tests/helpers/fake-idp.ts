import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import type { OutboundInit, OutboundResponse } from '@/lib/outbound';

/** Ein nachgestellter OpenID-Anbieter: beantwortet, was Strix ihn über `outbound` fragt. */
export class FakeIdp {
  readonly issuer: string;
  claims: Record<string, unknown> = {};
  userinfo: Record<string, unknown> = {};
  /** Überschreibt Teile des Tokens, für Fälschungen. */
  forge: Record<string, unknown> = {};
  signWith: KeyObject | null = null;
  algorithm = 'RS256';
  down = false;
  requests: string[] = [];
  private kid = 'k1';
  private keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private codes = new Map<string, URLSearchParams>();

  constructor(host: string, readonly clientId = 'strix', readonly secret = 'geheim & mehr') {
    this.issuer = `https://${host}`;
  }

  rotate(): void {
    this.keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.kid = `k${Number(this.kid.slice(1)) + 1}`;
  }

  /** Was der Browser beim Anbieter tut: anmelden und mit einem Code zurückkommen. */
  approve(location: string): string {
    const url = new URL(location);
    const code = randomBytes(8).toString('hex');
    this.codes.set(code, url.searchParams);
    const back = new URL(url.searchParams.get('redirect_uri')!);
    back.searchParams.set('code', code);
    back.searchParams.set('state', url.searchParams.get('state')!);
    back.searchParams.set('iss', this.issuer);
    return back.toString();
  }

  private token(request: URLSearchParams): string {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const body = `${part({ alg: this.algorithm, kid: this.kid })}.${part({
      iss: this.issuer, aud: this.clientId, iat: now, exp: now + 300, nonce: request.get('nonce'), ...this.claims, ...this.forge,
    })}`;
    if (this.algorithm === 'none') return `${body}.`;
    return `${body}.${createSign('RSA-SHA256').update(body).sign(this.signWith ?? this.keys.privateKey).toString('base64url')}`;
  }

  answer = async (url: string, init: OutboundInit): Promise<OutboundResponse> => {
    this.requests.push(`${init.method} ${new URL(url).pathname}`);
    if (this.down) throw Object.assign(new Error('connect'), { code: 'ECONNREFUSED' });
    const json = (data: object, status = 200): OutboundResponse => ({ status, headers: {}, body: JSON.stringify(data) });
    switch (new URL(url).pathname) {
      case '/.well-known/openid-configuration':
        return json({
          issuer: this.issuer, authorization_endpoint: `${this.issuer}/authorize`, token_endpoint: `${this.issuer}/token`,
          userinfo_endpoint: `${this.issuer}/userinfo`, jwks_uri: `${this.issuer}/jwks`, id_token_signing_alg_values_supported: ['RS256', 'HS256', 'none'],
        });
      case '/jwks':
        return json({ keys: [{ ...this.keys.publicKey.export({ format: 'jwk' }), kid: this.kid, use: 'sig' }] });
      case '/userinfo':
        return json(this.userinfo);
      case '/token': {
        const form = new URLSearchParams(init.body);
        const [id, secret] = Buffer.from((init.headers?.Authorization ?? '').replace('Basic ', ''), 'base64').toString().split(':')
          .map((half) => new URLSearchParams(`v=${half}`).get('v'));
        if (id !== this.clientId || secret !== this.secret) return json({ error: 'invalid_client' }, 401);
        const request = this.codes.get(form.get('code') ?? '');
        this.codes.delete(form.get('code') ?? '');
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!request || request.get('code_challenge') !== challenge || request.get('redirect_uri') !== form.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400);
        return json({ id_token: this.token(request), access_token: 'at', token_type: 'Bearer' });
      }
      default:
        return json({}, 404);
    }
  };
}
