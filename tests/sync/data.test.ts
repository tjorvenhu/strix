import { describe, it, expect } from 'vitest';
import {
  SYNCED_SETTINGS,
  SyncDataError,
  canonical,
  dataFingerprint,
  dataOnWire,
  lookFingerprint,
  parseSyncData,
  type SyncData,
} from '@/lib/sync/data';
import { defaultPageDesign } from '@/lib/haproxy/page-design';
import { changesSyncedData } from '@/lib/sync/kick';
import { AUDIT_ACTIONS } from '@/lib/audit-log/labels';
import { sampleSyncData } from '../helpers/sync-data';

/**
 * Der Datenteil eines Pakets (`lib/sync/data.ts`): wann zwei Stände als
 * derselbe gelten und was ein Folgeknoten als Datenteil annimmt.
 */

describe('der Fingerabdruck der Daten', () => {
  it('hängt nicht an der Reihenfolge, in der gelesen wurde', () => {
    const a = sampleSyncData();
    const b = sampleSyncData();
    b.accounts.users.reverse();
    b.accounts.accounts.reverse();
    b.accounts.twoFactor[0].recoveryCodes.reverse();
    expect(dataFingerprint(b)).toBe(dataFingerprint(a));
    expect(canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(canonical({ a: [2, { c: 2, d: 1 }], b: 1 }));
  });

  it('ändert sich mit jedem Teil, der übertragen wird', () => {
    const base = dataFingerprint(sampleSyncData());
    const changed = (change: (data: SyncData) => void) => {
      const data = sampleSyncData();
      change(data);
      return dataFingerprint(data);
    };
    expect(changed((data) => (data.accounts.accounts[0].password = 'salz:anders'))).not.toBe(base);
    expect(changed((data) => data.accounts.users.pop() && data.accounts.accounts.pop())).not.toBe(base);
    expect(changed((data) => (data.accounts.twoFactor[0].enabled = false))).not.toBe(base);
    expect(changed((data) => (data.accounts.twoFactor[0].recoveryCodes = ['h1']))).not.toBe(base);
    expect(changed((data) => (data.accounts.passkeys[0].name = 'Telefon'))).not.toBe(base);
    expect(changed((data) => (data.settings.smtpPass = 'neu'))).not.toBe(base);
    expect(changed((data) => (data.settings.notifyRecipients = []))).not.toBe(base);
    expect(changed((data) => (data.dnsZones[0].access = 'token-b'))).not.toBe(base);
    expect(changed((data) => (data.dnsDelegations[0].target = 'b.example.net'))).not.toBe(base);
    expect(changed((data) => (data.channels[0].enabled = false))).not.toBe(base);
    expect(changed((data) => (data.channels[0].access = '{}'))).not.toBe(base);
    expect(changed((data) => data.channels[0].events.reverse())).toBe(base);
    expect(changed((data) => (data.serviceTokens[0].allowedIps = '10.0.0.0/8'))).not.toBe(base);
  });

  it('zählt nicht mit, was jeder Knoten für sich führt', () => {
    const base = dataFingerprint(sampleSyncData());
    const data = sampleSyncData();
    // Jede Anmeldung mit einem Passkey erhöht seinen Zähler.
    data.accounts.passkeys[0].counter = 99;
    expect(dataFingerprint(data)).toBe(base);
  });

  it('nennt jede Einstellung, die übertragen wird, und keine, die je Knoten gilt', () => {
    expect(SYNCED_SETTINGS).not.toContain('autoUpdate');
    expect(SYNCED_SETTINGS).not.toContain('autoUpdateTime');
    expect(SYNCED_SETTINGS).not.toContain('setupStatus');
    expect(Object.keys(sampleSyncData().settings).sort()).toEqual([...SYNCED_SETTINGS, 'smtpPass'].sort());
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any -- der Datenteil kommt als ungeprüftes JSON an */
describe('was als Datenteil angenommen wird', () => {
  const parse = (change: (data: Record<string, any>) => void) => {
    const data = JSON.parse(JSON.stringify(sampleSyncData())) as Record<string, any>;
    change(data);
    return () => parseSyncData(data);
  };

  it('ein Datenteil, wie ihn ein Hauptknoten packt, unverändert', () => {
    const data = sampleSyncData();
    const parsed = parseSyncData(JSON.parse(JSON.stringify(data)));
    expect(parsed).toEqual(data);
    expect(dataFingerprint(parsed)).toBe(dataFingerprint(data));
  });

  it('das Zeichen einer Sperre, und auch einen Hauptknoten, der keines kennt', () => {
    const data = parse((given) => (given.accounts.users[1].blockMark = 'a1b2c3'))();
    expect(data.accounts.users.map((user) => user.blockMark)).toEqual([undefined, 'a1b2c3']);
    expect(dataFingerprint(data)).not.toBe(dataFingerprint(sampleSyncData()));
    expect(parse((given) => (given.accounts.users[1].blockMark = 7))).toThrow(SyncDataError);
  });

  it('den Schalter eines Hauptknotens, der nur an und aus kennt, mit demselben Fingerabdruck', () => {
    for (const [features, old] of [[['patterns', 'behaviour', 'lists', 'bot'], true], [[], false]] as const) {
      const data = sampleSyncData();
      data.settings.experimental = [...features];
      const sent = JSON.parse(JSON.stringify(dataOnWire(data)));
      expect(sent.settings.experimental).toBe(old);
      expect(parseSyncData(sent).settings.experimental).toEqual(features);
      expect(dataFingerprint(parseSyncData(sent))).toBe(dataFingerprint(data));
    }
    const some = sampleSyncData();
    some.settings.experimental = ['lists'];
    expect(parseSyncData(JSON.parse(JSON.stringify(dataOnWire(some)))).settings.experimental).toEqual(['lists']);
  });

  it('das Aussehen neben dem Fingerabdruck der Daten: ein älterer Knoten rechnet ihn ohne', () => {
    const data = sampleSyncData();
    const look = { pages: defaultPageDesign(), portal: { ...defaultPageDesign(), footer: 'x' }, branding: { name: 'Beispiel', pill: { enabled: false, text: '' }, accent: null }, images: {} };
    const withLook: SyncData = { ...data, look };
    expect(dataFingerprint(withLook)).toBe(dataFingerprint(data));
    const parsed = parseSyncData(JSON.parse(JSON.stringify(withLook)));
    expect(parsed.look).toEqual(look);
    expect(lookFingerprint(parsed.look!)).toBe(lookFingerprint(look));
    expect(parse((raw) => (raw.look = { ...look, images: { logo: { data: 'a2VpbiBCaWxk' } } }))()).toMatchObject({ lookProblem: expect.stringContaining('Darstellung') });
  });

  it('nichts, was die Typen nicht nennen', () => {
    const parsed = parse((data) => {
      data.accounts.users[0].isAdmin = true;
      data.settings.setupStatus = 'open';
      data.settings.autoUpdateTime = '00:00';
      data.sessions = [{ token: 'x' }];
    })() as unknown as Record<string, any>;
    expect(parsed.accounts.users[0]).not.toHaveProperty('isAdmin');
    expect(parsed.settings).not.toHaveProperty('setupStatus');
    expect(parsed.settings).not.toHaveProperty('autoUpdateTime');
    expect(parsed).not.toHaveProperty('sessions');
  });

  it('kein Konto ohne Rolle: im Zweifel dürfte es sonst alles', () => {
    expect(parse((data) => delete data.accounts.users[0].role)).toThrow(/Rolle/);
    expect(parse((data) => (data.accounts.users[0].role = 'chef'))).toThrow(/Rolle/);
    expect(parse((data) => data.accounts.users.forEach((user: any) => (user.role = 'website')))).toThrow(/das Strix verwaltet/);
  });

  it('kein Datenteil, nach dem sich niemand mehr anmelden könnte', () => {
    expect(parse((data) => (data.accounts.users = []))).toThrow(/kein Konto/);
    expect(parse((data) => data.accounts.accounts.forEach((account: any) => (account.password = null)))).toThrow(/kein Konto mit Passwort/);
    expect(parse((data) => (data.accounts.accounts = []))).toThrow(SyncDataError);
  });

  it('keine Zeile, die an einem Konto hängt, das nicht im Datenteil steht', () => {
    expect(parse((data) => (data.accounts.accounts[0].userId = 'fremd'))).toThrow(/Konto dazu/);
    expect(parse((data) => (data.accounts.passkeys[0].userId = 'fremd'))).toThrow(/Konto dazu/);
    expect(parse((data) => (data.accounts.twoFactor[0].userId = 'fremd'))).toThrow(/Konto dazu/);
  });

  it('nichts doppelt', () => {
    expect(parse((data) => (data.accounts.users[1].id = 'user-a'))).toThrow(/doppelt/);
    expect(parse((data) => (data.accounts.users[1].email = 'ADA@example.org'))).toThrow(/doppelt/);
    expect(parse((data) => data.dnsZones.push({ ...data.dnsZones[0], id: 'zone-b' }))).toThrow(/doppelt/);
    expect(parse((data) => data.serviceTokens.push({ ...data.serviceTokens[0], id: 'tok-b' }))).toThrow(/doppelt/);
  });

  it('nichts in der falschen Form', () => {
    expect(() => parseSyncData(null)).toThrow(SyncDataError);
    expect(() => parseSyncData([])).toThrow(SyncDataError);
    expect(parse((data) => delete data.dnsZones)).toThrow(/DNS-Zonen/);
    expect(parse((data) => delete data.dnsDelegations)).toThrow(/CNAME-Wege/);
    expect(parse((data) => (data.dnsDelegations[0].kind = 'fremd'))).toThrow(/Art ist unbekannt/);
    expect(parse((data) => delete data.channels)).toThrow(/Kanäle/);
    expect(parse((data) => (data.channels[0].events = 'haproxy_down'))).toThrow(/Ereignisse/);
    expect(parse((data) => (data.channels[0].enabled = 1))).toThrow(SyncDataError);
    expect(parse((data) => (data.serviceTokens[0].tokenHash = 'kein-hash'))).toThrow(/Hash/);
    expect(parse((data) => delete data.settings.exposure)).toThrow(/exposure/);
    expect(parse((data) => (data.settings.smtpPort = '587'))).toThrow(SyncDataError);
    expect(parse((data) => (data.settings.notifyRecipients = 'ops@example.org'))).toThrow(/Empfänger/);
    expect(parse((data) => (data.accounts.twoFactor[0].recoveryCodes = 'h1'))).toThrow(/Wiederherstellungscodes/);
  });

  it('ein Geheimnis, das der Hauptknoten nicht lesen konnte, als solches', () => {
    const parsed = parse((data) => {
      data.accounts.twoFactor[0].secret = null;
      data.dnsZones[0].access = null;
      data.settings.smtpPass = null;
    })();
    expect(parsed.accounts.twoFactor[0].secret).toBeNull();
    expect(parsed.dnsZones[0].access).toBeNull();
    expect(parsed.settings.smtpPass).toBeNull();
  });
});

describe('der Anstoß nach einer Handlung', () => {
  it('kommt nach allem, was der Abgleich überträgt', () => {
    for (const action of [
      'user_created',
      'user_deleted',
      'password_changed',
      'password_reset_completed',
      'passkey_added',
      '2fa_setup',
      '2fa_disabled',
      '2fa_recovery_codes_created',
      '2fa_recovery_code_used',
      'settings_updated',
      'notification_channel_created',
      'address_move_finished',
      'dns_zone_created',
      'dns_zone_deleted',
      'service_token_created',
      'service_token_revoked',
      'branding_updated',
      'portal_updated',
    ]) {
      expect(changesSyncedData(action), action).toBe(true);
    }
  });

  it('kommt nicht nach dem, was jeder Knoten für sich tut oder was schon die Dateien anstoßen', () => {
    for (const action of ['login', 'login_failed', 'logout', '2fa_verified', 'sync_applied', 'sync_completed', 'backup_completed', 'update_started', 'haproxy_service_created', 'audit_exported', 'gibt_es_nicht']) {
      expect(changesSyncedData(action), action).toBe(false);
    }
  });

  it('kennt jede Handlung des Protokolls', () => {
    // Eine neue Handlung ohne Bereich fiele hier still heraus.
    for (const action of Object.keys(AUDIT_ACTIONS)) expect(typeof changesSyncedData(action)).toBe('boolean');
  });
});
