/**
 * Die Unterschrift, die AWS unter jeder Anfrage verlangt (Signature Version 4), ohne ihr SDK. Rein:
 * `tests/dns/sigv4.test.ts` rechnet sie gegen das Beispiel von AWS nach.
 */

import { createHash, createHmac } from 'node:crypto';

export interface AwsKey {
  id: string;
  secret: string;
}

export interface AwsRequest {
  method: string;
  url: URL;
  body: string;
  region: string;
  service: string;
  at: Date;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const hmac = (key: string | Buffer, value: string) => createHmac('sha256', key).update(value).digest();

/** AWS lässt nur diese Zeichen unverändert, `encodeURIComponent` ein paar mehr. */
const encode = (value: string) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** Die Kopfzeilen, die zur Anfrage dazukommen. */
export function signAws(key: AwsKey, { method, url, body, region, service, at }: AwsRequest): Record<string, string> {
  const stamp = at.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${stamp.slice(0, 8)}/${region}/${service}/aws4_request`;
  const query = [...url.searchParams]
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .sort()
    .join('&');
  const signed = 'host;x-amz-date';
  const canonical = [method, url.pathname, query, `host:${url.host}`, `x-amz-date:${stamp}`, '', signed, sha256(body)].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n');
  const signingKey = scope.split('/').reduce<string | Buffer>((previous, part) => hmac(previous, part), `AWS4${key.secret}`);
  return {
    'X-Amz-Date': stamp,
    Authorization: `AWS4-HMAC-SHA256 Credential=${key.id}/${scope}, SignedHeaders=${signed}, Signature=${hmac(signingKey, toSign).toString('hex')}`,
  };
}
