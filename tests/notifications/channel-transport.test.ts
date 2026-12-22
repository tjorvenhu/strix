import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { checkWebhookUrl, inOwnNetwork, mergeAccess, parseAccess } from '@/lib/notifications/channel-access';
import { ChannelError, reasonFrom, sendChannelRequest } from '@/lib/notifications/channel-transport';

/**
 * Der Versand gegen einen echten Server auf 127.0.0.1, und die Prüfung der
 * Zugänge. Nach außen geht nichts.
 */

const SECRET_PATH = '/hooks/geheimer-teil-der-adresse';

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const servers: http.Server[] = [];

async function endpoint(answer: (response: http.ServerResponse) => void): Promise<{ url: string; port: number; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      seen.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers, body });
      answer(response);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}${SECRET_PATH}`, port, seen };
}

const status = (code: number, body = '', headers: http.OutgoingHttpHeaders = {}) => (response: http.ServerResponse) => {
  response.writeHead(code, headers);
  response.end(body);
};

async function failure(run: Promise<void>): Promise<ChannelError> {
  const err = await run.then(
    () => null,
    (reason: unknown) => reason
  );
  expect(err).toBeInstanceOf(ChannelError);
  return err as ChannelError;
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe('sendChannelRequest', () => {
  it('schickt den Rumpf als JSON samt Kopfzeilen und nimmt jedes 2xx als zugestellt', async () => {
    for (const code of [200, 202, 204]) {
      const server = await endpoint(status(code));
      await sendChannelRequest({ url: server.url, headers: { 'X-Strix-Id': 'id-1' }, body: '{"title":"für später"}' });
      expect(server.seen).toHaveLength(1);
      expect(server.seen[0]).toMatchObject({ method: 'POST', url: SECRET_PATH, body: '{"title":"für später"}' });
      expect(server.seen[0].headers).toMatchObject({ 'content-type': 'application/json', 'x-strix-id': 'id-1', 'user-agent': 'Strix' });
    }
  });

  it('nennt bei einer Absage Status und Grund', async () => {
    const telegram = await endpoint(status(400, '{"ok":false,"description":"Bad Request: chat not found"}'));
    expect((await failure(sendChannelRequest({ url: telegram.url, headers: {}, body: '{}' }))).message).toBe('Status 400: Bad Request: chat not found');
    const silent = await endpoint(status(503));
    expect((await failure(sendChannelRequest({ url: silent.url, headers: {}, body: '{}' }))).message).toBe('Status 503: Service Unavailable');
  });

  it('nennt die Adresse auch dann nicht, wenn der Server sie zurückschickt', async () => {
    const server = await endpoint(status(404, `no hook at ${SECRET_PATH}`));
    const err = await failure(sendChannelRequest({ url: server.url, headers: {}, body: '{}' }));
    expect(err.message).toBe('Status 404: Not Found');
  });

  it('folgt keiner Weiterleitung', async () => {
    const elsewhere = await endpoint(status(200));
    const server = await endpoint(status(307, '', { Location: elsewhere.url }));
    const err = await failure(sendChannelRequest({ url: server.url, headers: {}, body: '{}' }));
    expect(err.message).toContain('Status 307');
    expect(err.message).not.toContain(String(elsewhere.port));
    expect(elsewhere.seen).toHaveLength(0);
  });

  it('gibt nach der Frist auf, auch wenn der Server tropfenweise antwortet', async () => {
    const mute = await endpoint(() => undefined);
    expect((await failure(sendChannelRequest({ url: mute.url, headers: {}, body: '{}' }, 200))).message).toContain('Keine Antwort innerhalb');

    let drip: ReturnType<typeof setInterval> | undefined;
    const slow = await endpoint((response) => {
      response.writeHead(500);
      drip = setInterval(() => response.write('.'), 40);
      response.on('close', () => clearInterval(drip));
    });
    const started = Date.now();
    await failure(sendChannelRequest({ url: slow.url, headers: {}, body: '{}' }, 250));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('sagt ohne Adresse, dass niemand antwortet oder der Name unbekannt ist', async () => {
    const server = await endpoint(status(200));
    await new Promise((resolve) => servers.splice(0)[0].close(resolve));
    const refused = await failure(sendChannelRequest({ url: server.url, headers: {}, body: '{}' }));
    expect(refused.message).toBe('Der Server nimmt keine Verbindung an.');
    const broken = await failure(sendChannelRequest({ url: 'keine-adresse-geheim', headers: {}, body: '{}' }));
    expect(broken.message).not.toContain('geheim');
  });

  it('schickt über http nur ins eigene Netz, auch über einen Namen', async () => {
    // 192.0.2.0/24 ist für Beispiele reserviert: die Absage kommt vor jeder Verbindung.
    const started = Date.now();
    expect((await failure(sendChannelRequest({ url: 'http://192.0.2.1/x', headers: {}, body: '{}' }))).message).toContain('nur an Adressen im eigenen Netz');
    expect(Date.now() - started).toBeLessThan(1000);
    const server = await endpoint(status(200));
    await sendChannelRequest({ url: `http://localhost:${server.port}/`, headers: {}, body: '{}' });
    expect(server.seen).toHaveLength(1);
  });
});

describe('reasonFrom', () => {
  it('nimmt nur einen kurzen Satz ohne Adresse und ohne HTML', () => {
    expect(reasonFrom('invalid_token', [])).toBe('invalid_token');
    expect(reasonFrom('{"message":"Unknown Webhook","code":10015}', [])).toBe('Unknown Webhook');
    expect(reasonFrom('{"error":{"message":"DirectApiAuthorizationRequired"}}', [])).toBe('DirectApiAuthorizationRequired');
    expect(reasonFrom('<html>nein</html>', [])).toBeNull();
    expect(reasonFrom('siehe https://example.org/x', [])).toBeNull();
    expect(reasonFrom('Token ABCDEF123 unbekannt', ['abcdef123'])).toBeNull();
    expect(reasonFrom('x'.repeat(400), [])).toBeNull();
    expect(reasonFrom('{"ok":false}', [])).toBeNull();
    expect(reasonFrom('{kaputt', [])).toBeNull();
  });
});

describe('Adressen', () => {
  it('kennt das eigene Netz', () => {
    for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '127.0.0.1', '100.100.1.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) {
      expect(inOwnNetwork(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '169.254.169.254', '2001:db8::1', '::ffff:8.8.8.8', 'example.org', '0.0.0.0']) {
      expect(inOwnNetwork(ip), ip).toBe(false);
    }
  });

  it('nimmt http nur beim allgemeinen Webhook an, und dort keine IP-Adresse von außen', () => {
    for (const kind of ['slack', 'mattermost', 'discord', 'teams'] as const) {
      expect(checkWebhookUrl(kind, 'http://10.0.0.5/x')).toHaveProperty('error');
      expect(checkWebhookUrl(kind, 'https://chat.example.org/x')).toEqual({ url: 'https://chat.example.org/x' });
    }
    expect(checkWebhookUrl('webhook', 'http://10.0.0.5:8080/x')).toEqual({ url: 'http://10.0.0.5:8080/x' });
    expect(checkWebhookUrl('webhook', 'http://[fd00::5]/x')).toEqual({ url: 'http://[fd00::5]/x' });
    expect(checkWebhookUrl('webhook', 'http://intern.example.org/x')).toHaveProperty('url');
    // Auch in einer anderen Schreibweise: 0x08080808 ist 8.8.8.8.
    for (const url of ['http://8.8.8.8/x', 'http://0x08080808/x', 'http://169.254.169.254/', 'ftp://10.0.0.5/x', 'file:///etc/passwd']) {
      expect(checkWebhookUrl('webhook', url), url).toHaveProperty('error');
    }
  });

  it('lehnt Zugangsdaten in der Adresse ab und nennt die Eingabe in keiner Meldung', () => {
    for (const url of ['https://user:geheim@example.org/x', 'geheim', `https://example.org/${'geheim'.repeat(500)}`, 'http://8.8.8.8/geheim']) {
      const result = checkWebhookUrl('webhook', url);
      expect(result).toHaveProperty('error');
      expect(JSON.stringify(result)).not.toContain('geheim');
    }
  });
});

describe('mergeAccess', () => {
  const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

  it('verlangt beim Anlegen jedes Feld der Art und übernimmt kein fremdes', () => {
    expect(mergeAccess('telegram', null, { token: TOKEN })).toHaveProperty('error');
    expect(mergeAccess('telegram', null, { token: TOKEN, chatId: '-100123', url: 'https://example.org' })).toEqual({
      access: { token: TOKEN, chatId: '-100123' },
    });
    expect(mergeAccess('webhook', null, { url: 'https://example.org/x', secret: 'kurz' })).toHaveProperty('error');
  });

  it('behält beim Ändern, was leer bleibt', () => {
    expect(mergeAccess('telegram', { token: TOKEN, chatId: '1' }, { token: '', chatId: '@ops_kanal' })).toEqual({
      access: { token: TOKEN, chatId: '@ops_kanal' },
    });
  });

  it('lehnt ab, was nicht die Form hat', () => {
    expect(mergeAccess('telegram', null, { token: '../../x', chatId: '1' })).toHaveProperty('error');
    expect(mergeAccess('telegram', null, { token: TOKEN, chatId: 'ops' })).toHaveProperty('error');
    expect(mergeAccess('slack', null, { url: 42 })).toHaveProperty('error');
    expect(parseAccess('kein json')).toBeNull();
    expect(parseAccess('["a"]')).toBeNull();
  });
});
