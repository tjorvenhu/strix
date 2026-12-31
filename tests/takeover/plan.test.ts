import { describe, expect, it } from 'vitest';
import { parseConf } from '@/lib/acme/store';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { parseHaproxyConfig } from '@/lib/haproxy/config';
import { planTakeover, takeoverFingerprint, type CurrentState } from '@/lib/takeover/plan';
import type { ArchiveFiles } from '@/lib/takeover/archive';
import { CN_ONLY_CERT, CN_ONLY_KEY, LEAF_CERT, LEAF_KEY } from '../haproxy/fixtures/upload-certs';
import { HOST_CONFIG, hostFiles, renewal } from './fixture';

const files = (entries: Record<string, string>): ArchiveFiles =>
  new Map(Object.entries(entries).map(([path, content]) => [path, { content: Buffer.from(content), mode: 0o600 }]));

const FRESH: CurrentState = {
  config: renderBaseConfig({ ipv6: false, errorStatuses: [] }),
  haproxy: files({ 'haproxy.cfg': 'x', 'certs/000-strix-default.pem': 'platzhalter', 'errors/404.http': 'von Strix' }),
  acme: files({ 'account.conf': '', 'ca/acme.example/account.key': 'konto' }),
  experimental: ['patterns', 'behaviour', 'lists', 'bot'],
};
const content = (map: ArchiveFiles, path: string) => map.get(path)?.content.toString('utf8');
const conf = (map: ArchiveFiles, path: string) => parseConf(content(map, path) ?? '');
const RENEWAL = 'app.example.org_ecc/app.example.org.conf';

describe('planTakeover', () => {
  it('nimmt alles mit, und jeder Eintrag bleibt bearbeitbar', () => {
    const { report, config } = planTakeover(hostFiles(), FRESH);
    expect(report.targets.map(({ id, label, editable }) => [id, label, editable])).toEqual([
      ['app', 'app.example.org', true],
      ['preview', 'preview.example.org', true],
      ['shop', 'shop.example.org', true],
      ['tcp_5432', 'Port 5432', true],
    ]);
    expect(report).toMatchObject({ scopes: 1, missing: [], replaced: [], notes: [] });
    expect(parseHaproxyConfig(config)).toHaveLength(3);
  });

  it('gibt dem Zertifikat den Namen, unter dem Strix es erneuert, und behält es unverändert', () => {
    const { haproxy, report } = planTakeover(hostFiles(), FRESH);
    expect([...haproxy.keys()].filter((path) => path.startsWith('certs/'))).toEqual(['certs/app.example.org.pem']);
    expect(content(haproxy, 'certs/app.example.org.pem')).toBe(hostFiles().get('etc/haproxy/certs/web.pem')!.content.toString());
    expect(report.certificates).toMatchObject([{ mainDomain: 'app.example.org', renewal: 'http', reason: null }]);
    expect(report.uncovered).toEqual(['preview.example.org', 'shop.example.org']);
  });

  it('nimmt die Einträge von acme.sh mit, ohne Befehle und Pfade des alten Servers und ohne das Programm', () => {
    const { acme } = planTakeover(hostFiles(), FRESH);
    const entry = conf(acme, RENEWAL);
    expect(entry.get('Le_Alt')).toBe('www.example.org');
    expect(entry.get('Le_NextRenewTimeStr')).toBe('2027-01-24T08:41:42Z');
    expect([...entry.keys()].filter((name) => /Cmd|Hook|Real/.test(name))).toEqual([]);
    expect(acme.has('acme.sh')).toBe(false);
    expect(content(acme, 'ca/acme.example/account.key')).toBe('konto');
  });

  it('führt mit dem zusammen, was hier schon liegt: das Archiv gewinnt, Zugänge von hier bleiben', () => {
    const { haproxy, acme } = planTakeover(hostFiles(), {
      ...FRESH,
      haproxy: files({ 'certs/strix.example.org.pem': 'eigenes', 'errors/503.http': 'von Strix', 'errors/404.http': 'von Strix' }),
      acme: files({ 'account.conf': "SAVED_HETZNER_TOKEN='hier'\nSAVED_CF_Token='hier'\n" }),
    });
    expect(content(haproxy, 'certs/strix.example.org.pem')).toBe('eigenes');
    expect(content(haproxy, 'errors/503.http')).toContain('HTTP/1.0 503');
    expect(content(haproxy, 'errors/404.http')).toBe('von Strix');
    expect(Object.fromEntries(conf(acme, 'account.conf'))).toMatchObject({ SAVED_HETZNER_TOKEN: 'hier', SAVED_CF_Token: 'hier' });
  });

  it('sagt je Zertifikat, ob Strix es erneuern kann', () => {
    const dns = (hook: string, extra: Record<string, string> = {}) =>
      planTakeover(
        hostFiles({
          [`root/.acme.sh/${RENEWAL}`]: renewal({ Le_Domain: 'app.example.org', Le_Webroot: hook, Le_CertCreateTimeStr: '2026-11-25T08:41:42Z', ...extra }),
        }),
        FRESH
      ).report.certificates[0];
    expect(dns('dns_cf')).toMatchObject({ renewal: 'dns', reason: null });
    expect(dns('dns_hetznercloud').reason?.text).toContain('fehlen Zugangsdaten');
    expect(dns('dns_ovh').reason?.params).toEqual({ provider: 'OVHcloud' });
    expect(dns('dns_gandi').reason?.params).toEqual({ hook: 'gandi' });
    expect(dns('dns_cf', { Le_ChallengeAlias: 'alias.example.org' }).renewal).toBe('blocked');

    const without = hostFiles({ 'etc/haproxy/haproxy.cfg': HOST_CONFIG.replace('use_backend acme_challenge if acme', '') });
    expect(planTakeover(without, FRESH).report.certificates[0].renewal).toBe('blocked');
  });

  it('nennt ein Zertifikat ohne Eintrag von acme.sh und Befehle, die Strix nicht ausführt', () => {
    const { report, haproxy } = planTakeover(
      hostFiles({
        'etc/haproxy/certs/alt.crt': `${CN_ONLY_CERT}\n${CN_ONLY_KEY}\n`,
        [`root/.acme.sh/${RENEWAL}`]: renewal({ Le_Domain: 'app.example.org', Le_Webroot: 'no', Le_CertCreateTimeStr: 'x', Le_ReloadCmd: 'systemctl reload postfix' }),
      }),
      FRESH
    );
    expect(haproxy.has('certs/alt.pem')).toBe(true);
    expect(report.certificates.find((cert) => cert.renewal === 'none')?.mainDomain).toBe('legacy.example.org');
    expect(report.notes).toMatchObject([{ text: 'systemctl reload postfix' }]);
  });

  it('holt Zertifikate aus einem anderen Ordner und setzt Schlüssel und Kette zusammen', () => {
    const config = HOST_CONFIG.replace('crt /etc/haproxy/certs/', 'crt /etc/ssl/haproxy/');
    const archive = hostFiles({ 'etc/haproxy/haproxy.cfg': config, 'etc/ssl/haproxy/app.crt': LEAF_CERT });
    archive.delete('etc/haproxy/certs/web.pem');
    const { config: next, haproxy } = planTakeover(archive, FRESH);
    expect(next).toContain('ssl crt /etc/haproxy/certs/ alpn');
    expect(content(haproxy, 'certs/app.example.org.pem')).toBe(`${LEAF_CERT.trim()}\n${LEAF_KEY.trim()}\n`);
  });

  it('sagt, was hier wegfällt, und wenn die Datei keine Gruppen hat', () => {
    const report = planTakeover(hostFiles({ 'etc/haproxy/haproxy.cfg': HOST_CONFIG.replace(/^.*AUTO WEB.*$/gm, '') }), { ...FRESH, config: HOST_CONFIG.replaceAll('tcp_5432', 'tcp_hier') }).report;
    expect(report.replaced).toEqual(['tcp_hier']);
    expect(report.targets.every((target) => !target.editable)).toBe(true);
    expect(report.notes.map((note) => note.reason.text).join()).toContain('keine Gruppen');
  });

  it('erkennt am Fingerabdruck, was sich seit der Vorschau geändert hat, aber nicht, was sie selbst schrieb', () => {
    const print = (current: CurrentState) => takeoverFingerprint(planTakeover(hostFiles(), current), 'x');
    const before = print(FRESH);
    expect(print({ ...FRESH, haproxy: new Map([...FRESH.haproxy, ...files({ 'strix-lock/lock.html': 'eben geschrieben' })]) })).toBe(before);
    expect(print({ ...FRESH, haproxy: new Map([...FRESH.haproxy, ...files({ 'certs/neu.pem': 'neu' })]) })).not.toBe(before);
  });

  it('lehnt ein Archiv ohne haproxy.cfg ab', () => {
    const archive = hostFiles();
    archive.delete('etc/haproxy/haproxy.cfg');
    expect(() => planTakeover(archive, FRESH)).toThrow('haproxy.cfg');
  });
});
