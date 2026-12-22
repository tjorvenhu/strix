import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '@/lib/types';

/**
 * Kanäle von Ende zu Ende: anlegen, ein Ereignis melden, ankommen. Die Datenbank
 * liegt im Speicher (`fake-db.ts`), der Dienst ist ein Server auf 127.0.0.1.
 */

const state = vi.hoisted(() => ({
  replica: false,
  audit: [] as { action: string; details?: string }[],
  mails: [] as string[],
  mailFails: false,
}));

vi.mock('@/lib/db', async () => await import('./fake-db'));
vi.mock('@/lib/crypto', () => ({
  // Umgedreht statt unverändert: so fällt auf, wenn etwas unverschlüsselt in der Zeile steht.
  encrypt: (plaintext: string) => `enc:${[...plaintext].reverse().join('')}`,
  decrypt: (ciphertext: string) => {
    if (!ciphertext.startsWith('enc:')) throw new Error('Ungültiges Chiffrat');
    return [...ciphertext.slice(4)].reverse().join('');
  },
}));
vi.mock('@/lib/sync/role', async () => {
  const { ApiError } = await import('@/lib/api');
  return {
    assertDataWritable: async () => {
      if (state.replica) throw new ApiError('Dieser Knoten ist ein Folgeknoten.', 409);
    },
    isReplica: async () => state.replica,
  };
});
vi.mock('@/lib/audit', () => ({
  logAudit: async (entry: { action: string; details?: string }) => void state.audit.push(entry),
}));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => ({ success: true }) }));
vi.mock('@/lib/mail', async () => {
  const { MailError } = await import('@/lib/mail/config');
  return {
    MailError,
    mailConfigured: async () => true,
    sendMail: async (mail: { to: string }) => {
      if (state.mailFails) throw new MailError('Keine Verbindung.', 'unavailable');
      state.mails.push(mail.to);
    },
  };
});

import { createDocument, resetFakeDb, rowsOf, updateDocument } from './fake-db';
import { changeChannel, channelViews, createChannel, removeChannel, testChannel } from '@/lib/notifications/channels';
import { resolveOutage } from '@/lib/notifications/channel-delivery';
import { notify } from '@/lib/notifications';
import type { NotificationEvent } from '@/lib/notifications/events';

const actor = { userId: 'u1', userEmail: 'admin@example.org', ip: '10.0.0.9' };
const SECRET = 'ein-schluessel-mit-laenge';
const HIDDEN = 'geheimer-pfad';

interface Hook {
  url: string;
  status: number;
  seen: { headers: http.IncomingHttpHeaders; body: string }[];
}

const servers: http.Server[] = [];

async function hook(status = 200): Promise<Hook> {
  const result: Hook = { url: '', status, seen: [] };
  const server = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      result.seen.push({ headers: request.headers, body });
      response.writeHead(result.status);
      response.end();
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  result.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${HIDDEN}`;
  return result;
}

const create = (target: Hook, name: string, events = ['backend_down', 'backend_recovered']) =>
  createChannel({ kind: 'webhook', name, events, access: { url: target.url, secret: SECRET } }, actor);

const down = (id: string): NotificationEvent => ({
  type: 'backend_down',
  kind: 'service',
  id,
  addresses: [`${id}.example.org`],
  targets: [],
  since: '2026-11-24T12:00:00.000Z',
});

const recovered = (id: string): NotificationEvent => ({
  type: 'backend_recovered',
  kind: 'service',
  id,
  addresses: [`${id}.example.org`],
  up: 1,
  total: 1,
  downSince: null,
});

let errors: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  resetFakeDb();
  Object.assign(state, { replica: false, audit: [], mails: [], mailFails: false });
  delete (globalThis as { __strixNotify?: unknown }).__strixNotify;
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const settings: Partial<Settings> = {
    publicUrl: 'https://strix.example.org',
    smtpHost: 'smtp.example.org',
    mailFrom: 'strix@example.org',
    notifyRecipients: ['a@example.org'],
  };
  await createDocument('settings', settings as Record<string, unknown>, 'main');
});

afterEach(async () => {
  // Nichts, was hier hinausging, darf Pfad oder Schlüssel nennen: Protokoll, Log, Ansicht, Zustand.
  const visible = JSON.stringify([state.audit, errors.mock.calls, await channelViews(), rowsOf('notification_state')]);
  expect(visible).not.toContain(HIDDEN);
  expect(visible).not.toContain(SECRET);
  expect(visible).not.toContain('127.0.0.1');
  expect(JSON.stringify(rowsOf('notification_channels'))).not.toContain(HIDDEN);
  errors.mockRestore();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe('Kanäle verwalten', () => {
  it('legt an, zeigt keinen Zugang und schreibt das Protokoll', async () => {
    const target = await hook();
    const view = await create(target, 'Bereitschaft');
    expect(view).toEqual({
      id: expect.any(String),
      name: 'Bereitschaft',
      kind: 'webhook',
      enabled: true,
      events: ['backend_down', 'backend_recovered'],
      accessReadable: true,
      last: null,
    });
    expect(state.audit).toMatchObject([
      { action: 'notification_channel_created', details: 'Kanal „Bereitschaft“ (Allgemeiner Webhook), an, Ereignisse: backend_down, backend_recovered' },
    ]);
  });

  it('lehnt ab, was nicht stimmt', async () => {
    const access = { url: 'https://hooks.example.org/x' };
    const events = ['haproxy_down'];
    for (const body of [
      { kind: 'pager', name: 'x', events, access },
      { kind: 'slack', name: ' ', events, access },
      { kind: 'slack', name: 'x\ny', events, access },
      { kind: 'slack', name: 'x', events: [], access },
      { kind: 'slack', name: 'x', events: ['gibt_es_nicht'], access },
      { kind: 'slack', name: 'x', events, access: {} },
      { kind: 'slack', name: 'x', events },
      { kind: 'slack', name: 'x', events, access: { url: 'http://10.0.0.5/x' } },
    ]) {
      await expect(createChannel(body, actor), JSON.stringify(body)).rejects.toMatchObject({ status: 400 });
    }
    await createChannel({ kind: 'slack', name: 'Ops', events, access }, actor);
    await expect(createChannel({ kind: 'slack', name: 'ops', events, access }, actor)).rejects.toMatchObject({ status: 409 });
    expect(rowsOf('notification_channels')).toHaveLength(1);
  });

  it('ändert nur, was genannt ist, und nennt im Protokoll nur, dass der Zugang neu ist', async () => {
    const target = await hook();
    const { id } = await create(target, 'Bereitschaft');
    state.audit = [];
    // Leere Felder behalten den Zugang, nichts geändert heißt keine Zeile.
    await changeChannel(id, { name: 'Bereitschaft', access: { url: '', secret: '' } }, actor);
    expect(state.audit).toEqual([]);

    await changeChannel(id, { name: 'Nacht', enabled: false, events: ['haproxy_down', 'backend_down'], access: { secret: `${SECRET}-neu` } }, actor);
    expect(state.audit).toMatchObject([
      {
        action: 'notification_channel_updated',
        details:
          'Kanal „Bereitschaft“ (Allgemeiner Webhook): Name: Bereitschaft → Nacht; ausgeschaltet; Ereignisse: haproxy_down an, backend_recovered aus; Zugang ausgetauscht',
      },
    ]);
    await testChannel(id, actor);
    const [sent] = target.seen;
    const expected = createHmac('sha256', `${SECRET}-neu`).update(`${sent.headers['x-strix-timestamp']}.${sent.body}`).digest('hex');
    expect(sent.headers['x-strix-signature']).toBe(`sha256=${expected}`);
  });

  it('entfernt den Kanal samt Zustand, und es gibt ihn danach nicht mehr', async () => {
    const { id } = await create(await hook(), 'Bereitschaft');
    await testChannel(id, actor);
    expect(rowsOf('notification_state')).toHaveLength(1);
    await removeChannel(id, actor);
    expect(rowsOf('notification_channels')).toHaveLength(0);
    expect(rowsOf('notification_state')).toHaveLength(0);
    await expect(removeChannel(id, actor)).rejects.toMatchObject({ status: 404 });
    await expect(testChannel(id, actor)).rejects.toMatchObject({ status: 404 });
  });

  it('ändert auf einem Folgeknoten nichts, testet aber', async () => {
    const target = await hook();
    const { id } = await create(target, 'Bereitschaft');
    state.replica = true;
    await expect(create(target, 'Zwei')).rejects.toMatchObject({ status: 409 });
    await expect(changeChannel(id, { enabled: false }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(removeChannel(id, actor)).rejects.toMatchObject({ status: 409 });
    expect(await testChannel(id, actor)).toEqual({ sent: true, error: null });
  });
});

describe('Test senden', () => {
  it('hält Erfolg und Fehler am Kanal fest, und wann zuletzt etwas ankam', async () => {
    const target = await hook();
    const { id } = await create(target, 'Bereitschaft');
    expect(await testChannel(id, actor)).toEqual({ sent: true, error: null });
    const [first] = await channelViews();
    expect(first.last).toMatchObject({ ok: true, kind: 'test', error: null, sentAt: expect.any(String) });

    target.status = 401;
    const failed = await testChannel(id, actor);
    expect(failed).toEqual({ sent: false, error: { text: 'Status {status}: {reason}', params: { status: 401, reason: 'Unauthorized' } } });
    const [second] = await channelViews();
    expect(second.last).toMatchObject({ ok: false, error: failed.error, sentAt: first.last?.sentAt });
    expect(state.audit.at(-1)).toMatchObject({
      action: 'notification_channel_test_failed',
      details: 'Kanal „Bereitschaft“ (Allgemeiner Webhook): Status 401: Unauthorized',
    });
  });

  it('sagt es, wenn der Zugang nicht mehr lesbar ist', async () => {
    const { id } = await create(await hook(), 'Bereitschaft');
    await updateDocument('notification_channels', id, { access: 'kaputt' });
    expect((await channelViews())[0].accessReadable).toBe(false);
    expect((await testChannel(id, actor)).error?.text).toContain('nicht lesbar');
    // Dann reicht ein Teil nicht: alle Felder sind neu einzutragen.
    await expect(changeChannel(id, { access: { secret: SECRET } }, actor)).rejects.toMatchObject({ status: 400 });
  });
});

describe('notify an die Kanäle', () => {
  it('schickt an jeden eingeschalteten Kanal, der das Ereignis will', async () => {
    const [wants, other, off] = [await hook(), await hook(), await hook()];
    await create(wants, 'Will');
    await create(other, 'Will nicht', ['haproxy_down']);
    await changeChannel((await create(off, 'Aus')).id, { enabled: false }, actor);

    expect(await notify(down('shop'))).toBe('sent');
    expect(state.mails).toEqual(['a@example.org']);
    expect(wants.seen).toHaveLength(1);
    expect(JSON.parse(wants.seen[0].body)).toMatchObject({
      event: 'backend_down',
      title: 'shop.example.org: kein Ziel antwortet',
      target: 'shop.example.org',
      url: 'https://strix.example.org/reverse-proxy',
    });
    expect(other.seen).toHaveLength(0);
    expect(off.seen).toHaveLength(0);
  });

  it('hängt nicht an der Mail: weder an ihrem Schalter noch an ihrem Konto', async () => {
    const target = await hook();
    await create(target, 'Bereitschaft');
    await updateDocument('settings', 'main', { smtpHost: null, notifyRecipients: [], notifyEvents: { backend_down: false } });
    expect(await notify(down('shop'))).toBe('disabled');
    expect(target.seen).toHaveLength(1);
  });

  it('lässt sich von einem Fehlschlag weder bei der Mail noch bei anderen Kanälen aufhalten', async () => {
    const [broken, fine] = [await hook(500), await hook()];
    await create(broken, 'Kaputt');
    await create(fine, 'Gut');
    expect(await notify(down('shop'))).toBe('sent');
    expect(fine.seen).toHaveLength(1);

    state.mailFails = true;
    expect(await notify(down('blog'))).toBe('failed');
    expect(fine.seen).toHaveLength(2);
    expect((await channelViews()).map((view) => [view.name, view.last?.ok])).toEqual([
      ['Gut', true],
      ['Kaputt', false],
    ]);
  });

  it('dämpft je Kanal, auch nach einem Neustart, und versucht es nur dort noch einmal, wo es scheiterte', async () => {
    const [broken, fine] = [await hook(500), await hook()];
    await create(broken, 'Kaputt');
    await create(fine, 'Gut');
    await notify(down('shop'));
    await notify(down('shop'));
    expect([broken.seen.length, fine.seen.length]).toEqual([1, 1]);

    delete (globalThis as { __strixNotify?: unknown }).__strixNotify;
    broken.status = 200;
    await notify(down('shop'));
    expect([broken.seen.length, fine.seen.length]).toEqual([2, 1]);
  });

  it('entwarnt nur dort, wo der Ausfall gemeldet wurde, und jedes Mal wieder', async () => {
    const [broken, fine] = [await hook(500), await hook()];
    await create(broken, 'Kaputt');
    const { id } = await create(fine, 'Gut');
    state.mailFails = true;
    expect(await resolveOutage('service:shop', new Date().toISOString())).toBeNull();

    await notify(down('shop'));
    const outage = await resolveOutage('service:shop', new Date().toISOString());
    expect([...(outage?.outlets ?? [])]).toEqual([id]);
    state.mailFails = false;
    await notify(recovered('shop'), outage?.outlets);
    expect(state.mails).toEqual([]);
    expect(broken.seen).toHaveLength(1);
    expect(fine.seen.map((entry) => JSON.parse(entry.body).event)).toEqual(['backend_down', 'backend_recovered']);
    expect(await resolveOutage('service:shop', new Date().toISOString())).toBeNull();
    await notify(recovered('shop'), new Set([id]));
    expect(fine.seen).toHaveLength(3);
  });
});
