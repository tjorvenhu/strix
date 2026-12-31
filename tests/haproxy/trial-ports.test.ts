import { describe, expect, it } from 'vitest';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { diffBaseConfig } from '@/lib/haproxy/base-config-diff';
import { addStream, parseBindPorts, parseStreams } from '@/lib/haproxy/streams';
import { addScope } from '@/lib/haproxy/config';
import { fromTrialPorts, inRealPorts, livePort, toTrialPorts, trialOffset, trialPorts } from '@/lib/haproxy/trial-ports';

const OPTIONS = { ipv6: true, errorStatuses: [404, 503] };
const BASE = renderBaseConfig(OPTIONS);
const TRIAL = toTrialPorts(BASE, 8000).text;

const bound = (text: string) => [...new Set(parseBindPorts(text).map((entry) => entry.port))];

describe('Probe auf anderen Ports', () => {
  it('verschiebt jede Bindung und findet zurück, Zeichen für Zeichen', () => {
    expect(bound(TRIAL)).toEqual([8080, 8443]);
    expect(trialPorts(TRIAL)).toEqual([{ port: 80, trial: 8080 }, { port: 443, trial: 8443 }]);
    expect(TRIAL).toContain('    # STRIX PROBE: bind :::443 v6only ssl');
    expect(TRIAL).toContain('    bind quic6@:8443 ssl');
    expect(fromTrialPorts(TRIAL)).toBe(BASE);
    expect(toTrialPorts(TRIAL, 8000).text).toBe(TRIAL);
  });

  it('lässt eine Datei ohne Probe in Ruhe', () => {
    expect(trialPorts(BASE)).toEqual([]);
    expect(fromTrialPorts(BASE)).toBe(BASE);
    expect(livePort(BASE, 443)).toBe(443);
    expect(livePort(TRIAL, 443)).toBe(8443);
  });

  it('kennt feste Adressen, Listen, Bereiche und hohe Ports, und lässt Sockets stehen', () => {
    const text = [
      'listen a', '    bind 192.0.2.1:25,[2001:db8::1]:25', '    bind :6000-6010', '    bind *:60000 name hoch',
      '    bind unix@/run/haproxy/a.sock', '    bind /run/haproxy/b.sock',
    ].join('\n');
    const { text: next, fixed } = toTrialPorts(text, 8000);
    expect(fixed).toEqual([]);
    expect(next).toContain('bind 192.0.2.1:8025,[2001:db8::1]:8025');
    expect(next).toContain('bind :14000-14010');
    expect(next).toContain('bind *:52000 name hoch');
    expect(next.match(/STRIX PROBE/g)).toHaveLength(3);
    expect(fromTrialPorts(next)).toBe(text);
  });

  it('nennt Zeilen, deren Port sich nicht lesen lässt', () => {
    expect(toTrialPorts('frontend a\n    bind ":${PORT}"', 8000).fixed).toEqual(['bind ":${PORT}"']);
  });

  it('weicht belegten Ports aus', () => {
    expect(trialOffset(BASE, [])).toBe(8000);
    expect(trialOffset(BASE, [80, 443, 8080])).toBe(18000);
    expect(trialOffset('listen a\n    bind :80\n    bind :8080', [])).toBe(18000);
    expect(trialOffset(BASE, [8080, 18080, 28080, 38080, 48080])).toBeNull();
  });

  it('schreibt eine Weiterleitung, die während der Probe entsteht, mit ihrem gemeinten Port', () => {
    const input = { scope: 'TCP', id: 'tcp_5432', name: '', port: 5432, servers: [{ name: '', target: '10.0.0.5:5432', weight: null }], balance: null, check: true, allowedSources: [] };
    const next = inRealPorts(TRIAL, (text) => addStream(addScope(text, 'TCP'), input));
    expect(bound(next)).toContain(13432);
    expect(trialPorts(next)).toContainEqual({ port: 5432, trial: 13432 });
    expect(parseStreams(fromTrialPorts(next))[0]).toMatchObject({ port: 5432, editable: true });
  });

  it('ist für den Abgleich mit der Grundkonfiguration keine Abweichung', () => {
    expect(diffBaseConfig(fromTrialPorts(TRIAL), OPTIONS).drifts).toEqual([]);
  });
});
