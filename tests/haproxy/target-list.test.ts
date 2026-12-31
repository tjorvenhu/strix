import { NO_COUNTRIES } from '@/lib/haproxy/countries';
import { describe, expect, it } from 'vitest';
import {
  countTargets, matchesQuery, matchesState, nextOrder, sortTargets, targetRows, targetSections,
  type TargetRow, type TargetSort,
} from '@/components/reverse-proxy/targetList';
import { protectionBadges } from '@/components/reverse-proxy/serviceBadges';
import { firstSelectable, newGroupName, scopePages, writableGroups, type ProxyRow } from '@/components/reverse-proxy/types';
import type { HaproxyService } from '@/lib/haproxy/config';
import { groupHref, targetHref } from '@/lib/haproxy/target-links';
import { createTranslator } from '@/lib/i18n';

const service = (id: string, extra: object = {}) => ({
  id,
  scope: 'PUBLIC',
  domains: [`${id}.example.org`],
  servers: [{ name: 'server1', target: `${id}:80`, tls: 'off', weight: null }],
  routes: [],
  redirect: null,
  balance: null,
  sticky: false,
  lockedDomains: [],
  lockedBy: [],
  botCheck: false,
  paused: false,
  ...NO_COUNTRIES,
  ...extra,
});

function proxy(extra: object = {}): ProxyRow {
  return {
    $id: 'local',
    scopes: ['PUBLIC', 'INTERN'].map((name) => ({ name, slug: name.toLowerCase(), label: name, removable: true })),
    services: [
      service('strix', { scope: 'STRIX' }),
      service('blog'),
      service('app', { routes: [{ name: 'api', paths: ['/api'], servers: [{ target: 'app-api:9000' }] }] }),
      service('kaputt', { scope: 'INTERN' }),
      service('halb'),
      service('pause', { paused: true, lockedDomains: ['pause.example.org'] }),
      service('alt', { servers: [], redirect: { to: 'https://neu.example.org' } }),
      service('neu'),
      service('fremd', { scope: null }),
    ],
    streams: [{ id: 'tcp_22', name: '', scope: 'PUBLIC', port: 22, domains: [], servers: [{ target: 'git:22' }], allowedSources: ['192.0.2.1'], ...NO_COUNTRIES }],
    surface: { serviceId: 'strix', scope: 'STRIX' },
    health: { blog: 'up', app: 'up', kaputt: 'down', halb: 'partial', pause: 'down', alt: 'down', tcp_22: 'up' },
    botCheck: 'targets',
    ...extra,
  } as unknown as ProxyRow;
}

const ids = (rows: TargetRow[]) => rows.map((row) => row.id);
const by = (sort: TargetSort) => ({ by: sort, reversed: false });

describe('Zeilen der Liste „Ziele“', () => {
  it('lässt das Ziel der Oberfläche und alles außerhalb einer Gruppe weg', () => {
    expect(ids(targetRows(proxy(), null))).toEqual(['blog', 'app', 'kaputt', 'halb', 'pause', 'alt', 'neu', 'tcp_22']);
  });

  it('zählt pausierte, ungeprüfte und Weiterleitungen weder als erreichbar noch als gestört', () => {
    expect(countTargets(targetRows(proxy(), null))).toEqual({ all: 8, up: 3, checked: 5, trouble: 2, down: 1, protected: 2 });
  });

  it('zählt die Bot-Prüfung für alle als Schutz, außer an einer Weiterleitung', () => {
    expect(countTargets(targetRows(proxy({ botCheck: 'all' }), null)).protected).toBe(7);
  });

  it('zeigt zu jeder Kennzahl genau so viele Zeilen, wie sie nennt', () => {
    const rows = targetRows(proxy(), null);
    const counts = countTargets(rows);
    for (const filter of ['all', 'up', 'trouble', 'protected'] as const) {
      expect(rows.filter((row) => matchesState(row, filter))).toHaveLength(counts[filter]);
    }
  });

  it('sucht in Domains, Adressen, Ports und Pfaden', () => {
    const found = (query: string) => ids(targetRows(proxy(), null).filter((row) => matchesQuery(row, query)));
    expect(found('BLOG')).toEqual(['blog']);
    expect(found('app-api:9000')).toEqual(['app']);
    expect(found('neu.example')).toEqual(['alt', 'neu']);
    expect(found('22')).toEqual(['tcp_22']);
  });
});

describe('Die Marke der Sperre', () => {
  const label = (domains: string[], lockedDomains: string[]) =>
    protectionBadges(
      { ...service('x'), domains, lockedDomains, passwordLock: 'unchanged', userLock: null, allowedIps: [] } as unknown as HaproxyService,
      proxy(),
      createTranslator('de')
    )[0]?.label;

  it('nennt ein Ziel nur ganz gesperrt, wenn jede Domain es ist', () => {
    expect(label(['a.example.org', 'b.example.org'], ['b.example.org', 'a.example.org'])).toBe('Passwort');
    expect(label(['a.example.org', 'b.example.org'], ['b.example.org'])).toBe('1 von 2 gesperrt');
    expect(label(['*.example.org'], ['*.example.org'])).toBe('Passwort');
  });

  it('zählt ohne „von“, was unter einer Wildcard gesperrt ist', () => {
    expect(label(['*.example.org'], ['intern.example.org'])).toBe('1 Domain gesperrt');
    expect(label(['*.example.org'], ['intern.example.org', 'admin.example.org'])).toBe('2 Domains gesperrt');
  });
});

describe('Ein Ziel unter der gesperrten Wildcard eines anderen', () => {
  const services = [
    service('wild', { domains: ['*.example.org'], lockedDomains: ['*.example.org'], passwordLock: 'unchanged', userLock: null, allowedIps: [] }),
    service('app', { lockedBy: ['wild'] }),
  ];

  it('heißt nicht offen, und die Marke nennt die Wildcard', () => {
    const row = targetRows(proxy({ services }), null).find((entry) => entry.id === 'app')!;
    expect(row).toMatchObject({ locked: true, protected: true });
    const badges = protectionBadges(services[1] as unknown as HaproxyService, proxy({ services }), createTranslator('de'));
    expect(badges.map((badge) => [badge.label, badge.tooltip])).toEqual([
      ['Über Wildcard gesperrt', 'Die Sperre von *.example.org gilt auch hier.'],
    ]);
  });
});

describe('Die Gruppe eines neuen Ziels', () => {
  const groups = (names: string[], surface: string | null) =>
    [proxy({
      scopes: names.map((name) => ({ name, slug: name.toLowerCase(), label: name, removable: true })),
      surface: surface && { serviceId: 'strix', scope: surface },
    })];

  it('ist nie die der Oberfläche', () => {
    expect(writableGroups(groups(['STANDARD'], 'STANDARD'))).toEqual([]);
    expect(writableGroups(groups(['STANDARD', 'WEB'], 'STANDARD')).map((page) => page.scope)).toEqual(['WEB']);
  });

  it('bekommt einen freien Namen', () => {
    expect(newGroupName(groups(['STRIX'], 'STRIX'))).toBe('STANDARD');
    expect(newGroupName(groups(['Standard'], 'Standard'))).toBe('STANDARD_2');
    expect(newGroupName(groups(['STANDARD', 'STANDARD_2'], 'STANDARD'))).toBe('STANDARD_3');
  });

  it('kommt beim Duplizieren von der Vorlage, wenn sie zur Wahl steht', () => {
    const options = [{ name: 'WEB' }, { name: 'INTERN' }];
    expect(firstSelectable(options, ['INTERN', ''])).toBe('INTERN');
    expect(firstSelectable(options, ['STANDARD', 'INTERN'])).toBe('INTERN');
    expect(firstSelectable(options, ['STANDARD', ''])).toBe('WEB');
    expect(firstSelectable([], ['STANDARD'])).toBe('');
  });
});

describe('Verkehr je Ziel', () => {
  const backend = (requests: number, http5xx: number, ms: number) => ({
    requests, http5xx, bytesKb: 10, responseTop: requests * ms, responseBottom: requests, hours: Array(24).fill(requests / 24),
  });
  const traffic = {
    since: '2026-12-22T10:00:00.000Z',
    backends: { blog: backend(100, 5, 50), app: backend(10, 0, 20), app_api: backend(900, 0, 120), halb: backend(1, 0, 1) },
  };

  it('zählt die Pfade eines Ziels mit und wiegt die Antwortzeit nach Anfragen', () => {
    const app = targetRows(proxy(), traffic).find((row) => row.id === 'app');
    expect(app?.traffic).toMatchObject({ requests: 910, responseMs: 119, errorShare: 0 });
  });

  it('kennt ohne Messung keine Null', () => {
    expect(targetRows(proxy(), traffic).find((row) => row.id === 'neu')?.traffic).toBeNull();
  });

  it('stellt Gestörtes immer nach oben, dann das Größte, Unbekanntes ans Ende', () => {
    const rows = targetRows(proxy(), traffic);
    expect(ids(sortTargets(rows, by('name'))).slice(0, 4)).toEqual(['halb', 'kaputt', 'alt', 'app']);
    expect(ids(sortTargets(rows, by('requests'))).slice(0, 4)).toEqual(['halb', 'kaputt', 'app', 'blog']);
    expect(ids(sortTargets(rows, by('errors'))).slice(2, 4)).toEqual(['blog', 'app']);
    expect(ids(sortTargets(rows, by('name'))).at(-1)).toBe('tcp_22');
  });

  it('hält die Adressen einer Domain beisammen, sie selbst zuerst', () => {
    const [row] = targetRows(proxy(), traffic).filter((entry) => entry.id === 'app');
    const named = (names: string[]) => names.map((name) => ({ ...row, id: name, name }));
    const names = ['app.firma.example', 'api.beispiel.org', 'www.shop.co.uk', 'beispiel.org', 'zeit.beispiel.org', 'shop.co.uk', 'a.shop.co.uk', 'app.beispiel.org', '*.beispiel.org'];
    expect(ids(sortTargets(named(names), by('name')))).toEqual([
      'beispiel.org', '*.beispiel.org', 'api.beispiel.org', 'app.beispiel.org', 'zeit.beispiel.org', 'app.firma.example', 'shop.co.uk', 'a.shop.co.uk', 'www.shop.co.uk',
    ]);
  });

  it('dreht die Reihenfolge um, lässt Gestörtes aber oben und Unbekanntes unten', () => {
    const rows = targetRows(proxy(), traffic);
    const up = ids(sortTargets(rows, { by: 'requests', reversed: true }));
    expect(up.slice(0, 4)).toEqual(['halb', 'kaputt', 'blog', 'app']);
    expect(up.slice(4)).toEqual(ids(sortTargets(rows, by('requests'))).slice(4));
    expect(nextOrder(by('name'), 'name')).toEqual({ by: 'name', reversed: true });
    expect(nextOrder({ by: 'name', reversed: true }, 'requests')).toEqual(by('requests'));
  });

  it('stellt Gesperrtes in einen eigenen Abschnitt, Gestörtes darüber', () => {
    const parts = (rows: TargetRow[]) => targetSections(rows, by('name'), 'access', []).map((part) => [part.title, ids(part.rows)]);
    const rows = targetRows(proxy(), null);
    expect(parts(rows)).toEqual([
      ['Gestört', ['halb', 'kaputt']], ['Gesperrt', ['pause', 'tcp_22']], ['Offen', ['alt', 'app', 'blog', 'neu']],
    ]);
    // Ein Abschnitt allein braucht keine Überschrift.
    expect(parts(rows.filter((row) => row.id === 'blog'))).toEqual([[null, ['blog']]]);
  });

  it('teilt auf Wunsch nach Gruppe', () => {
    const one = proxy();
    const rows = targetRows(one, traffic);
    const groups = scopePages([one]);
    expect(targetSections(rows, by('name'), 'none', groups)).toHaveLength(1);
    expect(targetSections(rows, by('name'), 'group', groups).map((part) => [part.title, part.rows.length])).toEqual([['PUBLIC', 7], ['INTERN', 1]]);
  });
});

describe('Wege auf die Seite „Ziele“', () => {
  it('nehmen eine Kennung wörtlich', () => {
    expect(targetHref('a&b=c')).toBe('/reverse-proxy?dienst=a%26b%3Dc');
    expect(groupHref('kunden-websites')).toBe('/reverse-proxy?gruppe=kunden-websites');
  });
});
