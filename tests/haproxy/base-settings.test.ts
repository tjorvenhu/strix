import { describe, expect, it } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { additions, diffBaseConfig, directiveLabel } from '@/lib/haproxy/base-config-diff';
import {
  BASE_SETTINGS,
  readBaseSettings,
  readDuration,
  settingOf,
  validateBaseSettings,
  writeBaseSettings,
  writeDuration,
} from '@/lib/haproxy/base-settings';

const OPTIONS = { ipv6: true, errorStatuses: [404, 503] };
const BASE = renderBaseConfig(OPTIONS);
const valueOf = (text: string, key: string) => readBaseSettings(text, OPTIONS).find((entry) => entry.key === key)!;

describe('Werte der Grundkonfiguration', () => {
  it('eine frische Datei entspricht überall der Empfehlung', () => {
    const settings = readBaseSettings(BASE, OPTIONS);
    expect(settings).toHaveLength(BASE_SETTINGS.length);
    for (const setting of settings) expect(setting.value, setting.key).toBe(setting.recommended);
    expect(valueOf(BASE, 'server').value).toBe(50);
    expect(valueOf(BASE, 'tunnel').value).toBe(3600);
    expect(valueOf(BASE, 'tlsMin').value).toBe('TLSv1.2');
  });

  it('ändert genau die genannten Zeilen und führt mit der Empfehlung zurück', () => {
    const next = writeBaseSettings(BASE, OPTIONS, { server: 120, tlsMin: 'TLSv1.3', hardStop: 7200 });
    const before = BASE.split('\n');
    const changed = next.split('\n').filter((line, index) => line !== before[index]);
    expect(changed).toEqual([
      '    hard-stop-after 2h',
      '    ssl-default-bind-options ssl-min-ver TLSv1.3 no-tls-tickets prefer-client-ciphers',
      '    timeout server 2m',
    ]);
    expect(writeBaseSettings(next, OPTIONS, { server: 50, tlsMin: 'TLSv1.2', hardStop: 3600 })).toBe(BASE);
  });

  it('legt eine fehlende Zeile an ihrem Platz an', () => {
    const old = BASE.replace('    timeout tunnel          1h\n', '');
    expect(valueOf(old, 'tunnel').value).toBeNull();
    const next = writeBaseSettings(old, OPTIONS, { tunnel: 7200 });
    expect(valueOf(next, 'tunnel').value).toBe(7200);
    expect(next.split('\n')).toHaveLength(BASE.split('\n').length);
  });

  it('lässt gleichnamige Zeilen in Zielen in Ruhe', () => {
    const text = `${BASE}\nbackend shop\n    timeout server 5m\n    server shop 10.0.0.5:80\n`;
    expect(writeBaseSettings(text, OPTIONS, { server: 90 })).toContain('backend shop\n    timeout server 5m');
  });

  it('meldet einen angepassten Wert nicht noch einmal als Abweichung', () => {
    const next = writeBaseSettings(BASE, OPTIONS, { client: 90, tlsMin: 'TLSv1.3' });
    const { drifts } = diffBaseConfig(next, OPTIONS);
    expect(drifts).toHaveLength(2);
    expect(drifts.map(settingOf).sort()).toEqual(['client', 'tlsMin']);
    // Fehlt an der Zeile für TLS noch etwas anderes, bleibt das eine Abweichung.
    const loose = diffBaseConfig(BASE.replace(' no-tls-tickets', ''), OPTIONS).drifts;
    expect(loose).toHaveLength(1);
    expect(settingOf(loose[0])).toBeNull();
  });

  it('zeigt eine fehlende Zeile an ihrer Einstellung und den Rest mit eigenem Namen', () => {
    const old = BASE.split('\n').filter((line) => !/timeout tunnel|hard-stop-after|option redispatch|init-addr/.test(line)).join('\n');
    const { drifts } = diffBaseConfig(old, OPTIONS);
    expect(drifts.map(settingOf)).toEqual(['hardStop', null, 'tunnel', null]);
    expect(drifts.filter((drift) => settingOf(drift) === null).map(directiveLabel)).toEqual(['Ausgefallener Server', 'Unbekannte Namen beim Start']);
  });

  it('unterscheidet eine unvollständige Zeile von einem eigenen Wert', () => {
    const [tls] = diffBaseConfig(BASE.replace(' prefer-client-ciphers', ''), OPTIONS).drifts;
    expect(additions(tls)).toEqual(['prefer-client-ciphers']);
    const own = diffBaseConfig(BASE.replace('ssl-min-ver TLSv1.2 no-tls-tickets', 'ssl-min-ver TLSv1.3').replace('timeout server 50s', 'timeout server 90s'), OPTIONS).drifts;
    expect(own.map(additions)).toEqual([null, null]);
    const [missing] = diffBaseConfig(BASE.replace('    option redispatch\n', ''), OPTIONS).drifts;
    expect(additions(missing)).toBeNull();
  });

  it('nimmt eine Zeile, die es nur in der Datei gibt, nie für eine Einstellung', () => {
    const { drifts } = diffBaseConfig(BASE.replace('    timeout server ', '    maxconn 5000\n    timeout server '), OPTIONS);
    expect(drifts.map(settingOf)).toEqual([null]);
  });

  it('liest und schreibt Zeitangaben', () => {
    expect(['50s', '1h', '5m', '500ms', '5000', '2d'].map(readDuration)).toEqual([50, 3600, 300, 0.5, 5, 172800]);
    expect([50, 90, 120, 3600, 86400].map(writeDuration)).toEqual(['50s', '90s', '2m', '1h', '1d']);
    expect(readDuration('bald')).toBeNull();
  });

  it('lehnt ab, was es nicht gibt oder was außerhalb der Grenzen liegt', () => {
    expect(validateBaseSettings({ server: 60, tlsMin: 'TLSv1.3' })).toBeNull();
    for (const bad of [null, {}, [], { fremd: 5 }, { server: 0 }, { server: 1.5 }, { server: '60' }, { server: 999999 }, { tlsMin: 'TLSv1.0' }, { tlsMin: 'x\n daemon' }]) {
      expect(validateBaseSettings(bad), JSON.stringify(bad)).not.toBeNull();
    }
  });
});
