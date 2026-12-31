import { afterEach, beforeEach, vi } from 'vitest';
import type { DnsProvider, ZoneRef } from '@/lib/dns/provider';
import type { DnsRecord } from '@/lib/dns/records';
import { expect, it } from 'vitest';

/** `fetch`, untergeschoben: ein nachgestellter Anbieter beantwortet jede Anfrage, und sie wird notiert. */

export interface Call {
  method: string;
  url: URL;
  headers: Headers;
  /** Der Rumpf, wie er hinausging. */
  text: string;
  /** Derselbe als JSON, `null`, wenn er keins ist. */
  json: unknown;
}

export interface Answer {
  status?: number;
  /** Ein Text geht so hinaus, alles andere als JSON. */
  body?: unknown;
  headers?: Record<string, string>;
}

export const calls: Call[] = [];

export function fakeFetch(answer: (call: Call) => Answer | undefined): void {
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
      const text = typeof init.body === 'string' ? init.body : '';
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        // XML oder ein Formular.
      }
      const call: Call = { method: init.method ?? 'GET', url: new URL(String(input)), headers: new Headers(init.headers), text, json };
      calls.push(call);
      const { status = 200, body, headers } = answer(call) ?? { status: 404, body: { message: 'not found' } };
      const empty = status === 204 || body === undefined;
      return new Response(empty ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
    });
  });
  afterEach(() => vi.unstubAllGlobals());
}

/** Was hinausging, ohne das Lesen. */
export const written = () => calls.filter((call) => call.method !== 'GET').map((call) => `${call.method} ${call.url.pathname}${call.url.search}`);

const challenge = (content: string) => ({ type: 'TXT', name: '_acme-challenge.example.org', content, ttl: null });

/**
 * Was jeder Anbieter können muss, gegen seinen Nachbau: die Zone finden, zwei TXT-Werte unter
 * einem Namen führen (Domain und Wildcard in einem Zertifikat), einen davon wieder wegnehmen,
 * und einen CNAME so zurückgeben, wie Strix ihn vergleicht.
 */
export function behavesLikeAProvider(provider: DnsProvider, token: string, zone: ZoneRef): void {
  const under = async (name: string): Promise<DnsRecord[]> =>
    (await provider.listRecords(token, zone, [name])).filter((record) => record.name === name);

  it('findet die Zone zu einer Domain', async () => {
    const zones = await provider.listZones(token, 'app.example.org');
    expect(zones.find((entry) => entry.name === 'example.org')?.id).toBe(zone.id);
  });

  it('führt zwei TXT-Werte unter einem Namen und nimmt nur den genannten weg', async () => {
    const first = await provider.createRecord(token, zone, challenge('wert-der-domain'));
    const second = await provider.createRecord(token, zone, challenge('wert-der-wildcard'));
    expect((await under('_acme-challenge.example.org')).map((record) => [record.type, record.content])).toEqual([
      ['TXT', 'wert-der-domain'],
      ['TXT', 'wert-der-wildcard'],
    ]);
    await provider.deleteRecord(token, zone, first);
    expect((await under('_acme-challenge.example.org')).map((record) => record.content)).toEqual(['wert-der-wildcard']);
    await provider.deleteRecord(token, zone, second);
    expect(await under('_acme-challenge.example.org')).toEqual([]);
  });

  it('gibt einen CNAME mit vollem Ziel ohne Punkt zurück', async () => {
    await provider.createRecord(token, zone, { type: 'CNAME', name: 'app.example.org', content: 'example.org', ttl: null });
    expect((await under('app.example.org')).map(({ type, content, proxied, locked }) => ({ type, content, proxied, locked }))).toEqual([
      { type: 'CNAME', content: 'example.org', proxied: false, locked: false },
    ]);
  });

  it('ändert eine Adresse, ohne einen zweiten Eintrag zu hinterlassen', async () => {
    await provider.createRecord(token, zone, { type: 'A', name: 'strix.example.org', content: '192.0.2.1', ttl: null });
    const [record] = await under('strix.example.org');
    await provider.updateRecord(token, zone, record, { type: 'A', name: 'strix.example.org', content: '192.0.2.2', ttl: record.ttl });
    expect((await under('strix.example.org')).map((entry) => entry.content)).toEqual(['192.0.2.2']);
  });
}
