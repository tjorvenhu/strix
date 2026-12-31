import { beforeEach, describe, expect, it } from 'vitest';
import { packFields } from '@/lib/dns/access';
import { ionos } from '@/lib/dns/ionos';
import { behavesLikeAProvider, calls, fakeFetch } from './fake-fetch';

/** IONOS gegen einen Nachbau nach der veröffentlichten Beschreibung der API. Gegen ein echtes Konto lief es nie. */

const TOKEN = packFields({ IONOS_PREFIX: 'prefix', IONOS_SECRET: 'geheim' });
const ZONE = { id: 'zone-1', name: 'example.org' };

let records: Record<string, unknown>[] = [];
let counter = 0;

fakeFetch(({ method, url, headers, json }) => {
  if (headers.get('x-api-key') !== 'prefix.geheim') {
    return { status: 401, body: [{ code: 'UNAUTHORIZED', message: 'The customer is not authorized to do this operation.' }] };
  }
  const path = url.pathname.replace('/dns/v1/zones', '');
  if (path === '') {
    return {
      body: [
        { id: 'zone-1', name: 'example.org', type: 'NATIVE' },
        { id: 'zone-2', name: 'app.example.org', type: 'SLAVE' },
      ],
    };
  }
  if (method === 'POST') {
    // IONOS setzt Anführungszeichen um einen TXT-Wert und gibt ihn so zurück.
    const created = (json as Record<string, unknown>[]).map((entry) => ({
      ...entry,
      id: `r${(counter += 1)}`,
      content: entry.type === 'TXT' ? `"${String(entry.content)}"` : entry.content,
    }));
    records.push(...created);
    return { status: 201, body: created };
  }
  const id = /\/records\/(.+)$/.exec(path)?.[1];
  if (id) {
    const found = records.find((record) => record.id === id);
    if (!found) return { status: 404, body: [{ code: 'RECORD_NOT_FOUND', message: 'Record does not exist.' }] };
    if (method === 'DELETE') records = records.filter((record) => record !== found);
    else Object.assign(found, json);
    return { body: found };
  }
  const name = url.searchParams.get('recordName');
  return { body: { ...ZONE, records: records.filter((record) => !name || record.name === name) } };
});

beforeEach(() => {
  records = [];
});

describe('IONOS', () => {
  behavesLikeAProvider(ionos, TOKEN, ZONE);

  it('übergeht Sekundärzonen und abgeschaltete Einträge', async () => {
    records.push({ id: 'alt', name: 'www.example.org', type: 'A', content: '192.0.2.9', ttl: 60, disabled: true });
    expect((await ionos.listZones(TOKEN)).map((zone) => zone.name)).toEqual(['example.org']);
    expect(await ionos.listRecords(TOKEN, ZONE, ['www.example.org'])).toEqual([]);
  });

  it('nennt bei falschem Schlüssel den Anbieter und nie den Schlüssel', async () => {
    const error = await ionos.listZones(packFields({ IONOS_PREFIX: 'prefix', IONOS_SECRET: 'falsch' })).catch((err: Error) => err);
    expect((error as Error).message).toContain('IONOS hat die Zugangsdaten abgelehnt');
    expect((error as Error).message).not.toContain('falsch');
    expect(calls.every((call) => !call.url.href.includes('falsch'))).toBe(true);
    await expect(ionos.listZones(packFields({ IONOS_PREFIX: 'prefix' }))).rejects.toThrow('unvollständig');
  });
});
