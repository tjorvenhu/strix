import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  channelRequest,
  discordPayload,
  escapeDiscord,
  escapeMattermost,
  mattermostPayload,
  slackPayload,
  teamsPayload,
  telegramPayload,
  webhookPayload,
} from '@/lib/notifications/channel-format';
import { channelMessage, channelTestMessage, clip, SEVERITIES, type ChannelMessage } from '@/lib/notifications/channel-message';
import type { NotificationEvent } from '@/lib/notifications/events';
import { NOTIFICATION_EVENT_TYPES } from '@/lib/types';

const ctx = { nodeName: 'proxy01', publicUrl: 'https://hapm.example.org', now: new Date('2026-11-24T12:00:00.000Z') };

const plain: ChannelMessage = {
  id: 'id-1',
  event: 'backend_down',
  severity: 'danger',
  title: 'shop.example.org: kein Ziel antwortet',
  text: 'Anfragen bekommen eine Fehlerseite.',
  target: 'shop.example.org',
  node: 'proxy01',
  at: '2026-11-24T12:00:00.000Z',
  link: { label: 'Ziele ansehen', url: 'https://hapm.example.org/reverse-proxy' },
  labels: { target: 'Ziel', node: 'Server' },
};

/** Was jemand in den Namen eines Eintrags oder in eine Fehlermeldung schreiben könnte. */
const HOSTILE = '<!channel> @everyone <@123> *fett* [hier](https://evil.example) <b>x</b> & "y" `z`';
const hostile: ChannelMessage = { ...plain, title: HOSTILE, text: HOSTILE, target: HOSTILE, node: HOSTILE };

/** Alle Zeichenketten einer Antwort, damit kein Feld übersehen wird. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('Slack', () => {
  it('trägt Titel, Text, Ziel, Server und den Link', () => {
    expect(slackPayload(plain)).toEqual({
      text: 'shop.example.org: kein Ziel antwortet',
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: 'shop.example.org: kein Ziel antwortet', emoji: false } },
        {
          type: 'section',
          text: { type: 'plain_text', text: 'Anfragen bekommen eine Fehlerseite.', emoji: false },
          fields: [
            { type: 'plain_text', text: 'Ziel\nshop.example.org', emoji: false },
            { type: 'plain_text', text: 'Server\nproxy01', emoji: false },
          ],
        },
        { type: 'section', text: { type: 'mrkdwn', text: '<https://hapm.example.org/reverse-proxy|Ziele ansehen>' } },
      ],
    });
  });

  it('ruft niemanden und baut keinen fremden Link', () => {
    for (const text of strings(slackPayload({ ...hostile, link: null }))) expect(text).not.toMatch(/[<>]/);
    expect(JSON.stringify(slackPayload(hostile))).toContain('&lt;!channel&gt;');
  });

  it('hält die Grenzen auch nach dem Maskieren ein', () => {
    const long = '&'.repeat(5000);
    const { blocks } = slackPayload({ ...plain, title: long, text: long, target: long }) as {
      blocks: { text: { text: string }; fields?: { text: string }[] }[];
    };
    expect(blocks[0].text.text.length).toBeLessThanOrEqual(150);
    expect(blocks[0].text.text).toMatch(/^(&amp;)+…$/);
    expect(blocks[1].text.text.length).toBeLessThanOrEqual(3000);
    for (const field of blocks[1].fields ?? []) expect(field.text.length).toBeLessThanOrEqual(2000);
  });
});

describe('Mattermost', () => {
  it('trägt Titel, Text, Ziel, Server und den Link', () => {
    expect(mattermostPayload(plain)).toEqual({
      text: [
        '**shop.example.org: kein Ziel antwortet**',
        'Anfragen bekommen eine Fehlerseite.',
        'Ziel: shop.example.org\nServer: proxy01',
        '[Ziele ansehen](https://hapm.example.org/reverse-proxy)',
      ].join('\n\n'),
    });
  });

  it('maskiert Markdown und nimmt einer Erwähnung die Wirkung', () => {
    const { text } = mattermostPayload(hostile) as { text: string };
    expect(text).not.toContain('@everyone');
    expect(text).not.toContain('[hier](');
    expect(text).not.toMatch(/<[!@b]/);
    expect(escapeMattermost('@channel *a* #1')).toBe('@\u200bchannel \\*a\\* \\#1');
    expect(escapeMattermost('1. Punkt')).toBe('1\\. Punkt');
    expect(escapeMattermost('~~weg~~ | <b> & \\')).toBe('\\~\\~weg\\~\\~ \\| &lt;b&gt; &amp; \\\\');
  });
});

describe('Discord', () => {
  it('trägt Titel, Text, Ziel, Server und den Link', () => {
    expect(discordPayload(plain)).toEqual({
      embeds: [
        {
          title: 'shop.example.org\\: kein Ziel antwortet',
          description: 'Anfragen bekommen eine Fehlerseite.\n\n[Ziele ansehen](https://hapm.example.org/reverse-proxy)',
          fields: [
            { name: 'Ziel', value: 'shop.example.org', inline: true },
            { name: 'Server', value: 'proxy01', inline: true },
          ],
          timestamp: '2026-11-24T12:00:00.000Z',
        },
      ],
      allowed_mentions: { parse: [] },
    });
  });

  it('maskiert Markdown und Erwähnungen und lässt niemanden rufen', () => {
    const payload = discordPayload(hostile) as { embeds: { title: string }[]; allowed_mentions: unknown };
    expect(payload.allowed_mentions).toEqual({ parse: [] });
    expect(payload.embeds[0].title).toContain('\\[hier\\]\\(');
    expect(payload.embeds[0].title).toContain('\\<\\@123\\>');
    expect(escapeDiscord('**a** __b__ ||c|| `d` > e')).toBe('\\*\\*a\\*\\* \\_\\_b\\_\\_ \\|\\|c\\|\\| \\`d\\` \\> e');
  });

  it('hält die Grenzen auch nach dem Maskieren ein', () => {
    const long = '*'.repeat(5000);
    const { embeds } = discordPayload({ ...plain, title: long, text: long, target: long, node: long }) as {
      embeds: { title: string; description: string; fields: { value: string }[] }[];
    };
    const [embed] = embeds;
    expect(embed.title.length).toBeLessThanOrEqual(256);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    for (const field of embed.fields) expect(field.value.length).toBeLessThanOrEqual(1024);
    // Alles zusammen höchstens 6000 Zeichen, sonst lehnt Discord die Nachricht ab.
    expect(strings(embed).join('').length).toBeLessThanOrEqual(6000);
  });
});

describe('Microsoft Teams', () => {
  it('ist eine Adaptive Card im Umschlag einer Nachricht', () => {
    const payload = teamsPayload(plain) as { type: string; attachments: { contentType: string; content: Record<string, unknown> }[] };
    expect(payload.type).toBe('message');
    expect(payload.attachments).toHaveLength(1);
    expect(payload.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
    const { content } = payload.attachments[0];
    expect(content).toMatchObject({ type: 'AdaptiveCard', version: '1.4' });
    expect(content.actions).toEqual([{ type: 'Action.OpenUrl', title: 'Ziele ansehen', url: 'https://hapm.example.org/reverse-proxy' }]);
    expect(strings(content.body)).toEqual(expect.arrayContaining([plain.title, plain.text, 'Ziel: ', 'shop.example.org', 'Server: ', 'proxy01']));
  });

  it('zeigt fremden Text nur in Feldern, die kein Markdown deuten', () => {
    const payload = teamsPayload(hostile) as { attachments: { content: { body: { type: string; inlines: { type: string }[] }[] } }[] };
    for (const block of payload.attachments[0].content.body) {
      expect(block.type).toBe('RichTextBlock');
      for (const inline of block.inlines) expect(inline.type).toBe('TextRun');
    }
  });

  it('kommt ohne Link ohne Knopf aus', () => {
    const payload = teamsPayload({ ...plain, link: null }) as { attachments: { content: object }[] };
    expect(payload.attachments[0].content).not.toHaveProperty('actions');
  });
});

describe('Telegram', () => {
  it('trägt Titel, Text, Ziel, Server und den Link', () => {
    expect(telegramPayload(plain, '-100123')).toEqual({
      chat_id: '-100123',
      text: [
        '<b>shop.example.org: kein Ziel antwortet</b>',
        'Anfragen bekommen eine Fehlerseite.',
        '',
        'Ziel: shop.example.org',
        'Server: proxy01',
        '<a href="https://hapm.example.org/reverse-proxy">Ziele ansehen</a>',
      ].join('\n'),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  });

  it('maskiert HTML', () => {
    const { text } = telegramPayload({ ...hostile, link: null }, '1') as { text: string };
    expect(text.replace(/<\/?b>/g, (tag, at: number) => (at === 0 || tag === '</b>' ? '' : tag))).not.toMatch(/<(?!\/?b>)/);
    expect(text).toContain('&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;');
    expect(text.match(/<b>/g)).toHaveLength(1);
  });

  it('bleibt unter 4096 Zeichen', () => {
    const long = 'x'.repeat(9000);
    const { text } = telegramPayload({ ...plain, title: long, text: long, target: long, node: long }, '1') as { text: string };
    expect(text.length).toBeLessThan(4096);
  });
});

describe('Allgemeiner Webhook', () => {
  it('trägt den Klartext in festen Feldern', () => {
    expect(webhookPayload(hostile)).toEqual({
      id: 'id-1',
      event: 'backend_down',
      severity: 'danger',
      title: HOSTILE,
      text: HOSTILE,
      target: HOSTILE,
      server: HOSTILE,
      url: 'https://hapm.example.org/reverse-proxy',
      at: '2026-11-24T12:00:00.000Z',
    });
  });

  it('unterschreibt Zeitstempel und Rumpf', () => {
    const secret = 'ein-schluessel-mit-laenge';
    const now = Date.parse('2026-11-24T12:00:00.900Z');
    const request = channelRequest('webhook', { url: 'https://example.org/h', secret }, plain, now);
    expect(request.headers['X-Tyto-Timestamp']).toBe('1795521600');
    expect(request.headers['X-Tyto-Id']).toBe('id-1');
    // So rechnet ein Empfänger nach.
    const expected = createHmac('sha256', secret).update(`1795521600.${request.body}`).digest('hex');
    expect(request.headers['X-Tyto-Signature']).toBe(`sha256=${expected}`);
    // Eine Minute später ist die Unterschrift eine andere: der Zeitstempel lässt sich nicht austauschen.
    const later = channelRequest('webhook', { url: 'https://example.org/h', secret }, plain, now + 60_000);
    expect(later.body).toBe(request.body);
    expect(later.headers['X-Tyto-Signature']).not.toBe(request.headers['X-Tyto-Signature']);
  });
});

describe('channelRequest', () => {
  it('schickt an die Adresse des Kanals, bei Telegram an die der Bot-API, und unterschreibt nur den allgemeinen Webhook', () => {
    const url = 'https://chat.example.org/hooks/abc';
    for (const kind of ['slack', 'mattermost', 'discord', 'teams'] as const) {
      const request = channelRequest(kind, { url }, plain, 0);
      expect(request.url).toBe(url);
      expect(request.headers).toEqual({});
      expect(request.body).not.toContain('hooks/abc');
    }
    const telegram = channelRequest('telegram', { token: '123456:abc', chatId: '@ops' }, plain, 0);
    expect(telegram.url).toBe('https://api.telegram.org/bot123456:abc/sendMessage');
    expect(telegram.body).not.toContain('123456:abc');
  });
});

describe('channelMessage', () => {
  const EVENTS: NotificationEvent[] = [
    { type: 'certificate_renewal_failed', output: `${'Belanglos\n'.repeat(200)}Verify error: NXDOMAIN` },
    { type: 'certificate_expiring', certificates: [{ mainDomain: 'shop.example.org', expiresAt: '2026-11-29T12:00:00.000Z', daysLeft: 5 }] },
    { type: 'backend_ca_expiring', authorities: [{ name: 'intern', expiresAt: '2026-12-06T12:00:00.000Z', daysLeft: 12, usedBy: ['a'] }] },
    { type: 'backend_down', kind: 'service', id: 'shop', addresses: ['shop.example.org'], targets: ['10.0.0.5:80'], since: '2026-11-24T11:56:00.000Z' },
    { type: 'backend_recovered', kind: 'stream', id: 'pg', addresses: ['Port 5432'], up: 1, total: 2, downSince: null },
    { type: 'haproxy_down', container: 'hapm-haproxy', exists: true, status: 'exited', since: '2026-11-24T11:58:00.000Z' },
    { type: 'run_failed', action: 'create', entry: 'shop', addresses: null, error: 'Zeile 1\n\tZeile 2', triggeredBy: null },
    { type: 'update_available', component: 'hapm', currentVersion: '0.6.0', latestVersion: '0.7.0', latestDigest: null },
    { type: 'update_completed', component: 'hapm', runId: 'r', fromVersion: '0.6.0', toVersion: '0.7.0', triggeredBy: null },
    { type: 'update_failed', component: 'haproxy', fromVersion: '3.4.8', error: 'kaputt', triggeredBy: null },
    { type: 'backup_failed', detail: '' },
    { type: 'audit_forward_failed', destination: 'http', target: 'https://siem.example.org/in?token=geheim', since: '2026-11-24T11:40:00.000Z', error: 'siem.example.org antwortet mit 401' },
    { type: 'sync_failed', peer: 'proxy02', url: 'http://10.0.0.2:7080', error: 'antwortet nicht' },
    { type: 'crowdsec_down', role: 'bouncer', container: 'hapm-crowdsec-bouncer', exists: true, status: 'exited', since: '2026-11-24T11:58:00.000Z', global: true, protectedServices: 0 },
    { type: 'crowdsec_report', from: '', to: '', totals: { alerts: 12, waf: 4, scenario: 7, manual: 1, sources: 5 }, activeDecisions: 3, scenarios: [], sources: [], targets: [] },
  ];

  it('hat für jedes Ereignis ein Beispiel', () => {
    expect(EVENTS.map((event) => event.type).sort()).toEqual([...NOTIFICATION_EVENT_TYPES].sort());
  });

  it.each(EVENTS)('$type: kurz, in einer Zeile, deutsch und englisch', (event) => {
    const de = channelMessage(event, ctx);
    const en = channelMessage(event, { ...ctx, locale: 'en' });
    for (const message of [de, en]) {
      expect(message).toMatchObject({ event: event.type, severity: SEVERITIES[event.type], node: 'proxy01' });
      expect(message.title).not.toBe('');
      expect(message.text).not.toBe('');
      expect(`${message.title}${message.text}`).not.toMatch(/[\n–—]|\{\w+\}/);
      expect([...message.text].length).toBeLessThanOrEqual(500);
      if (message.link) expect(message.link.url).toMatch(/^https:\/\/hapm\.example\.org\//);
    }
    expect(en.title).not.toBe(de.title);
    expect(channelMessage(event, { ...ctx, publicUrl: null }).link).toBeNull();
  });

  it('zeigt von einer langen Ausgabe das Ende und nennt den Empfänger des Protokolls ohne Adresse', () => {
    expect(channelMessage(EVENTS[0], ctx).text).toMatch(/^….*Verify error: NXDOMAIN$/);
    expect(JSON.stringify(channelMessage(EVENTS[11], ctx))).not.toMatch(/geheim|siem\.example/);
  });

  it('nennt bei vielen Zertifikaten fünf und zählt den Rest', () => {
    const certificates = Array.from({ length: 8 }, (_, i) => ({ mainDomain: `d${i}.example.org`, expiresAt: '2026-11-29T12:00:00.000Z', daysLeft: i }));
    expect(channelMessage({ type: 'certificate_expiring', certificates }, ctx).target).toBe(
      'd0.example.org, d1.example.org, d2.example.org, d3.example.org, d4.example.org und 3 weitere'
    );
  });

  it('hat eine Testnachricht mit dem Link auf die Kanäle', () => {
    expect(channelTestMessage(ctx)).toMatchObject({
      event: 'test',
      title: 'Testnachricht von Tyto',
      link: { url: 'https://hapm.example.org/notifications?bereich=kanaele' },
    });
  });

  it('kürzt, ohne ein Zeichen zu zerschneiden', () => {
    expect(clip('ab😀cd', 4)).toBe('ab😀…');
    expect(clip('kurz', 10)).toBe('kurz');
  });
});
