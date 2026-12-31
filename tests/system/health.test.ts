import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/lib/i18n';
import {
  BACKUP_STALE_HOURS,
  judge,
  overall,
  type BackupHealthInput,
  type SyncHealthInput,
} from '@/lib/system/health';
import { renderMetrics, escapeLabel } from '@/lib/system/metrics';
import type { SystemContainer, SystemOverview, SystemProxy } from '@/lib/system/overview';
import type { CertificateDue } from '@/lib/system/certificates';

const NOW = Date.parse('2026-11-26T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const de = createTranslator('de');

function container(name: string, patch: Partial<SystemContainer> = {}): SystemContainer {
  return {
    name,
    exists: true,
    running: true,
    status: 'running',
    health: null,
    version: '3.2.1',
    image: 'haproxy:lts',
    startedAt: '2026-11-20T08:00:00.000Z',
    restartCount: 0,
    error: null,
    ...patch,
  };
}

/** Eine Installation, an der nichts auszusetzen ist. */
function healthy(patch: Partial<SystemOverview> = {}): SystemOverview {
  return {
    generatedAt: new Date(NOW).toISOString(),
    docker: { available: true, version: '29.0.0', error: null },
    haproxy: container('strix-haproxy'),
    strix: { version: '0.7.0', containerized: true, image: null, startedAt: null, nodeName: 'lb1' },
    acme: { ready: true, accountEmail: null },
    bootstrap: { status: 'ok', steps: [], finishedAt: null },
    scheduler: {
      started: true,
      lastStatsRun: '2026-11-26T11:59:00.000Z',
      lastStatsError: null,
      lastDailyRun: null,
      lastRenewal: null,
    },
    logFollower: { connected: true, lines: 10, last: null },
    proxy: { services: 3, scopes: 1, surface: { services: 0, scopes: 0 }, streams: 1, checked: 4, down: 0, partial: 0, unhealthy: [], error: null },
    certificates: { total: 2, expiring: 0, unreadable: 0, due: [], next: [], warnDays: 14, error: null },
    runs: { recent: [], running: 0, failed: 0 },
    updates: [],
    ...patch,
  };
}

function due(patch: Partial<CertificateDue>): CertificateDue {
  return {
    mainDomain: 'app.example.org',
    domains: ['app.example.org'],
    expiresAt: '2026-12-01T00:00:00.000Z',
    daysLeft: 4,
    renewAt: null,
    renewalOverdue: false,
    uploaded: false,
    ...patch,
  };
}

const NO_BACKUP: BackupHealthInput = { enabled: false, lastRun: null, lastSuccessAt: null };

function statusOf(overview: SystemOverview, id: string, backup: BackupHealthInput | null = NO_BACKUP) {
  return judge(overview, { backup }, de, NOW).checks.find((entry) => entry.id === id)?.status;
}

const ON_RESERVE: SystemProxy['unhealthy'] = [{ id: 'shop', kind: 'service', health: 'partial', onReserve: true, slug: 'websites' }];

describe('judge', () => {
  it('ist ok, wenn alles läuft, und sagt dann nichts', () => {
    const report = judge(healthy(), { backup: NO_BACKUP }, de, NOW);
    expect(report.status).toBe('ok');
    expect(report.version).toBe('0.7.0');
    expect(report.checks.every((entry) => entry.status === 'ok' && entry.message === null)).toBe(true);
  });

  it('ist fail, wenn HAProxy steht oder es den Container nicht gibt', () => {
    expect(statusOf(healthy({ haproxy: container('strix-haproxy', { running: false }) }), 'haproxy')).toBe('fail');
    expect(
      statusOf(healthy({ haproxy: container('strix-haproxy', { exists: false, running: false }) }), 'haproxy')
    ).toBe('fail');
    expect(judge(healthy({ haproxy: container('x', { running: false }) }), { backup: NO_BACKUP }, de, NOW).status).toBe('fail');
  });

  it('nennt einen unbekannten Zustand von HAProxy unbekannt, nicht ausgefallen', () => {
    const overview = healthy({ haproxy: container('strix-haproxy', { exists: null, running: null }) });
    expect(statusOf(overview, 'haproxy')).toBe('unknown');
    // Unbekannt ist nicht ok: das Gesamturteil wird warn, aber nicht fail.
    expect(judge(overview, { backup: NO_BACKUP }, de, NOW).status).toBe('warn');
  });

  it('ist fail ohne Docker-Engine', () => {
    expect(statusOf(healthy({ docker: { available: false, version: null, error: 'ENOENT' } }), 'docker')).toBe('fail');
  });

  it('warnt bei einem Ziel ohne Backend, schlägt aber nicht fehl: das Backend ist kaputt, nicht der Proxy', () => {
    const overview = healthy({ proxy: { ...healthy().proxy, down: 2 } });
    const report = judge(overview, { backup: NO_BACKUP }, de, NOW);
    expect(report.status).toBe('warn');
    expect(report.checks.find((entry) => entry.id === 'targets')?.message).toBe(
      '2 Ziele sind nicht erreichbar.'
    );
  });

  it('sagt, wenn ein Ziel nur noch auf seiner Reserve läuft', () => {
    const overview = healthy({ proxy: { ...healthy().proxy, partial: 1, unhealthy: ON_RESERVE } });
    const report = judge(overview, { backup: NO_BACKUP }, de, NOW);
    expect(report.checks.find((entry) => entry.id === 'targets')).toMatchObject({ status: 'warn', message: 'Ein Ziel läuft auf seiner Reserve.' });
  });

  it('weiß nichts über die Ziele, wenn HAProxy kein Backend prüft', () => {
    expect(statusOf(healthy({ proxy: { ...healthy().proxy, down: null, partial: null } }), 'targets')).toBe('unknown');
  });

  it('ist fail bei einem abgelaufenen Zertifikat und warnt bei einem, das bald abläuft', () => {
    const soon = healthy({ certificates: { ...healthy().certificates, due: [due({ daysLeft: 4 })] } });
    expect(statusOf(soon, 'certificates')).toBe('warn');
    const expired = healthy({ certificates: { ...healthy().certificates, due: [due({ daysLeft: -1 })] } });
    expect(statusOf(expired, 'certificates')).toBe('fail');
  });

  it('nennt die Zertifikate unbekannt, wenn acme.sh nicht zu fragen war', () => {
    expect(statusOf(healthy({ certificates: { ...healthy().certificates, total: null } }), 'certificates')).toBe(
      'unknown'
    );
  });

  it('prüft die Sicherung nur, wenn sie täglich läuft', () => {
    expect(statusOf(healthy(), 'backup')).toBeUndefined();
    expect(statusOf(healthy(), 'backup', null)).toBe('unknown');

    const fresh = new Date(NOW - 5 * HOUR).toISOString();
    const stale = new Date(NOW - (BACKUP_STALE_HOURS + 1) * HOUR).toISOString();
    const ok: BackupHealthInput = {
      enabled: true,
      lastRun: { status: 'success', startedAt: fresh },
      lastSuccessAt: fresh,
    };
    expect(statusOf(healthy(), 'backup', ok)).toBe('ok');
    expect(statusOf(healthy(), 'backup', { ...ok, lastRun: { status: 'error', startedAt: fresh } })).toBe('warn');
    expect(statusOf(healthy(), 'backup', { ...ok, lastSuccessAt: stale })).toBe('warn');
    expect(statusOf(healthy(), 'backup', { enabled: true, lastRun: null, lastSuccessAt: null })).toBe('warn');
  });

  it('prüft die Weiterleitung des Protokolls nur, wenn ein Ziel eingeschaltet ist', () => {
    const forward = (patch: object) => [
      { destination: 'syslog', enabled: true, failingSince: null as string | null, backlog: 0 as number | null, ...patch },
      { destination: 'http', enabled: false, failingSince: null, backlog: null },
    ];
    const status = (forwarding: ReturnType<typeof forward> | null | undefined) =>
      judge(healthy(), { backup: NO_BACKUP, forwarding }, de, NOW).checks.find((entry) => entry.id === 'audit_forwarding')
        ?.status;
    expect(status(undefined)).toBeUndefined();
    expect(status(forward({ enabled: false }))).toBeUndefined();
    expect(status(null)).toBe('unknown');
    expect(status(forward({}))).toBe('ok');
    expect(status(forward({ failingSince: '2026-11-26T11:00:00.000Z', backlog: 12 }))).toBe('warn');
  });

  it('prüft den Abgleich nur auf einem Hauptknoten mit Folgeknoten und auf einem Folgeknoten', () => {
    const peer = { name: 'lb2', reachable: true as boolean | null, inSync: true as boolean | null, failed: false };
    const status = (sync: SyncHealthInput | null | undefined) =>
      judge(healthy(), { backup: NO_BACKUP, sync }, de, NOW).checks.find((entry) => entry.id === 'sync')?.status;
    const base = { peers: [], appliedAt: null, intact: null };
    expect(status(undefined)).toBeUndefined();
    expect(status(null)).toBe('unknown');
    expect(status({ ...base, role: 'single' })).toBeUndefined();
    expect(status({ ...base, role: 'primary' })).toBeUndefined();
    expect(status({ ...base, role: 'primary', peers: [peer] })).toBe('ok');
    expect(status({ ...base, role: 'primary', peers: [{ ...peer, inSync: null }] })).toBe('unknown');
    expect(status({ ...base, role: 'primary', peers: [peer, { ...peer, name: 'lb3', inSync: false }] })).toBe('warn');
    expect(status({ ...base, role: 'primary', peers: [{ ...peer, reachable: false }] })).toBe('warn');
    expect(status({ ...base, role: 'replica' })).toBe('warn');
    expect(status({ ...base, role: 'replica', appliedAt: '2026-11-26T11:00:00.000Z', intact: true })).toBe('ok');
    expect(status({ ...base, role: 'replica', appliedAt: '2026-11-26T11:00:00.000Z', intact: false })).toBe('warn');
    // Dasselbe für Konten und Einstellungen in der Datenbank.
    expect(status({ ...base, role: 'replica', appliedAt: '2026-11-26T11:00:00.000Z', intact: true, dataIntact: false })).toBe('warn');
    expect(status({ ...base, role: 'replica', appliedAt: '2026-11-26T11:00:00.000Z', intact: true, dataIntact: true })).toBe('ok');
  });

  it('warnt vor dem Ablauf dessen, wogegen Client-Zertifikate geprüft werden, und nur, wenn es solche Ziele gibt', () => {
    const authority = { name: 'firma', kind: 'crl' as const, expiresAt: '2026-11-28T00:00:00.000Z', daysLeft: 1, due: false, usedBy: ['wiki'] };
    const entry = (visitorAuthorities: (typeof authority)[] | null) =>
      judge(healthy(), { backup: NO_BACKUP, visitorAuthorities }, de, NOW).checks.find((check) => check.id === 'client_certificates');
    expect(entry(null)).toBeUndefined();
    expect(entry([])).toBeUndefined();
    expect(entry([authority])?.status).toBe('ok');
    expect(entry([{ ...authority, due: true }])).toMatchObject({ status: 'warn', message: expect.stringContaining('läuft bald ab') });
    expect(entry([{ ...authority, due: true, daysLeft: -1 }])).toMatchObject({ status: 'warn', message: expect.stringContaining('wiki') });
    const text = renderMetrics({ overview: healthy(), health: judge(healthy(), { backup: NO_BACKUP }, de, NOW), certificates: [], backup: NO_BACKUP, visitorAuthorities: [authority] });
    expect(text).toContain(`strix_client_ca_expiry_timestamp_seconds{authority="firma",kind="crl"} ${Date.parse(authority.expiresAt) / 1000}`);
  });

  it('übersetzt die Meldungen', () => {
    const report = judge(
      healthy({ haproxy: container('strix-haproxy', { running: false }) }),
      { backup: NO_BACKUP },
      createTranslator('en'),
      NOW
    );
    expect(report.checks.find((entry) => entry.id === 'haproxy')?.message).toBe('HAProxy is not running.');
  });
});

describe('overall', () => {
  it('nimmt das schlechteste Urteil', () => {
    expect(overall([])).toBe('ok');
    expect(overall([{ id: 'a', status: 'ok', message: null }])).toBe('ok');
    expect(overall([{ id: 'a', status: 'unknown', message: null }])).toBe('warn');
    expect(
      overall([
        { id: 'a', status: 'warn', message: null },
        { id: 'b', status: 'fail', message: null },
      ])
    ).toBe('fail');
  });
});

describe('renderMetrics', () => {
  function metrics(
    overview: SystemOverview,
    extra: { certificates?: CertificateDue[] | null; backup?: BackupHealthInput | null } = {}
  ) {
    const backup = extra.backup === undefined ? NO_BACKUP : extra.backup;
    return renderMetrics({
      overview,
      health: judge(overview, { backup }, de, NOW),
      certificates: extra.certificates === undefined ? [] : extra.certificates,
      backup,
    });
  }

  it('schreibt HELP, TYPE und Wert je Metrik und endet mit einem Zeilenumbruch', () => {
    const text = metrics(healthy());
    expect(text).toContain('# HELP strix_haproxy_up ');
    expect(text).toContain('# TYPE strix_haproxy_up gauge\nstrix_haproxy_up 1\n');
    expect(text).toContain('strix_info{version="0.7.0"} 1');
    expect(text).toContain('strix_health_status 0');
    expect(text).toContain('strix_targets{kind="service"} 3');
    expect(text).toContain('strix_targets_unhealthy{state="down"} 0');
    expect(text.endsWith('\n')).toBe(true);
    // Jede Zeile ist Kommentar oder `name{labels} wert`.
    for (const line of text.trimEnd().split('\n')) {
      expect(line).toMatch(/^(# (HELP|TYPE) [a-z_]+ .+|[a-z_]+(\{[^}]*\})? -?[0-9.]+)$/);
    }
  });

  it('lässt weg, was unbekannt ist, statt 0 zu schreiben', () => {
    const text = metrics(
      healthy({
        haproxy: container('strix-haproxy', { exists: null, running: null, restartCount: null }),
        proxy: { ...healthy().proxy, services: null, streams: null, checked: null, down: null, partial: null },
        certificates: { ...healthy().certificates, total: null },
        runs: { recent: null, running: null, failed: null },
      }),
      { backup: null }
    );
    for (const name of [
      'strix_haproxy_up',
      'strix_container_running',
      'strix_targets',
      'strix_targets_unhealthy',
      'strix_certificates',
      'strix_certificates_due',
      'strix_runs_failed',
      'strix_backup_enabled',
    ]) {
      expect(text, name).not.toMatch(new RegExp('^' + name + '[ {]', 'm'));
    }
    expect(text).toContain('strix_check_status{check="haproxy",status="unknown"} 1');
    expect(text).toContain('strix_health_status 1');
  });

  it('führt den Ablauf je Zertifikat als Unix-Zeit', () => {
    const text = metrics(healthy(), {
      certificates: [
        due({ mainDomain: 'a.example.org', expiresAt: '2027-01-01T00:00:00.000Z' }),
        due({ mainDomain: 'b.example.org', expiresAt: '2027-01-02T00:00:00.000Z', uploaded: true }),
        due({ mainDomain: 'c.example.org', expiresAt: null }),
      ],
    });
    expect(text).toContain('strix_certificate_expiry_timestamp_seconds{domain="a.example.org",source="acme"} 1798761600');
    expect(text).toContain(
      'strix_certificate_expiry_timestamp_seconds{domain="b.example.org",source="uploaded"} 1798848000'
    );
    expect(text).not.toContain('c.example.org');
  });

  it('nennt, wer auf seiner Reserve läuft', () => {
    const text = metrics(healthy({ proxy: { ...healthy().proxy, partial: 1, unhealthy: ON_RESERVE } }));
    expect(text).toContain('strix_target_on_reserve{target="shop",kind="service"} 1');
    expect(metrics(healthy())).not.toContain('strix_target_on_reserve{');
  });

  it('nennt jedes Ziel ohne Backend und die Sicherung', () => {
    const fresh = new Date(NOW - HOUR).toISOString();
    const text = metrics(
      healthy({
        proxy: {
          ...healthy().proxy,
          down: 1,
          unhealthy: [{ id: 'shop_example_org', kind: 'service', health: 'down', onReserve: false, slug: 'websites' }],
        },
      }),
      { backup: { enabled: true, lastRun: { status: 'error', startedAt: fresh }, lastSuccessAt: fresh } }
    );
    expect(text).toContain('strix_target_unhealthy{target="shop_example_org",kind="service",state="down"} 1');
    expect(text).toContain('strix_backup_enabled 1');
    expect(text).toContain('strix_backup_last_run_ok 0');
    expect(text).toContain('strix_backup_last_success_timestamp_seconds ' + Math.floor((NOW - HOUR) / 1000));
  });

  it('führt Störung und Rückstand je eingeschaltetem Ziel der Weiterleitung', () => {
    const overview = healthy();
    const forwarding = [
      { destination: 'syslog', enabled: true, failingSince: '2026-11-26T11:00:00.000Z', backlog: 12 },
      { destination: 'http', enabled: false, failingSince: null, backlog: null },
    ];
    const text = renderMetrics({
      overview,
      health: judge(overview, { backup: NO_BACKUP, forwarding }, de, NOW),
      certificates: [],
      backup: NO_BACKUP,
      forwarding,
    });
    expect(text).toContain('strix_audit_forward_failing{destination="syslog"} 1');
    expect(text).toContain('strix_audit_forward_backlog{destination="syslog"} 12');
    expect(text).not.toContain('destination="http"');
  });

  it('führt Rolle und Folgeknoten des Abgleichs', () => {
    const overview = healthy();
    const sync: SyncHealthInput = {
      role: 'primary',
      peers: [
        { name: 'lb2', reachable: true, inSync: false, failed: true },
        { name: 'lb3', reachable: null, inSync: null, failed: false },
      ],
      appliedAt: null,
      intact: null,
    };
    const text = renderMetrics({
      overview,
      health: judge(overview, { backup: NO_BACKUP, sync }, de, NOW),
      certificates: [],
      backup: NO_BACKUP,
      sync,
    });
    expect(text).toContain('strix_sync_role{role="primary"} 1');
    expect(text).toContain('strix_sync_peer_reachable{peer="lb2"} 1');
    expect(text).toContain('strix_sync_peer_in_sync{peer="lb2"} 0');
    expect(text).not.toContain('peer="lb3"');
    expect(text).not.toContain('strix_sync_last_applied_timestamp_seconds');
  });

  it('maskiert Labels', () => {
    expect(escapeLabel('a"b\\c\nd')).toBe('a\\"b\\\\c\\nd');
  });
});
