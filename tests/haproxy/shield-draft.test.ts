import { describe, expect, it } from 'vitest';
import { anyRuleActive, draftAfterSave, rebaseDraft, toDraft, toSettings, type ShieldDraft } from '@/components/reverse-proxy/shieldDraft';
import { renderBaseConfig } from '@/lib/haproxy/base-config';
import { parseGlobalSettings, syncShield } from '@/lib/haproxy/config';
import { DEFAULT_SHIELD, type ShieldSettings } from '@/lib/haproxy/shield';

/** Der Entwurf der Seite „Schutzregeln“: was er speichert, muss nach dem Speichern in der Datei stehen. */

const KEY = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
const BASE = renderBaseConfig({ ipv6: false, errorStatuses: [] });
const draft = (patch: Partial<ShieldDraft>): ShieldDraft => ({ ...toDraft(DEFAULT_SHIELD), ...patch });

function saved(form: ShieldDraft) {
  const text = syncShield(BASE, { settings: toSettings(form, false), newKey: KEY, freeHost: null });
  return parseGlobalSettings(text).shield;
}

describe('Entwurf der Schutzregeln', () => {
  const forms: [string, ShieldDraft][] = [
    ['Ausnahmen ohne Regel', draft({ freePaths: ['/api/webhook'], freeIps: ['203.0.113.7'] })],
    ['Schwierigkeit ohne Bot-Prüfung', draft({ difficulty: 'hard' })],
    ['Schwellwert ohne Andrang', draft({ bot: 'always', surgeRate: '500' })],
    ['geleerter Schwellwert ohne Andrang', draft({ bot: 'targets', surgeRate: '' })],
    ['Regel und Ausnahme zusammen', draft({ probes: 'log', freePaths: [' /api/webhook ', ''], freeIps: ['203.0.113.7'] })],
    ['Andrang', draft({ bot: 'surge', surgeRate: '500', difficulty: 'hard' })],
  ];
  it.each(forms)('zeigt nach dem Speichern nichts als geändert: %s', (_name, form) => {
    expect(JSON.stringify(saved(form))).toBe(JSON.stringify(toSettings(form, false)));
  });

  it('speichert Ausnahmen zusammen mit der ersten Regel', () => {
    expect(saved(draft({ lists: ['attackers'], freePaths: ['/api/webhook'] }))?.freePaths).toEqual(['/api/webhook']);
  });

  it('kennt eine Regel auch dann, wenn nur ein Ziel die Bot-Prüfung nutzt', () => {
    expect(anyRuleActive(draft({}), false)).toBe(false);
    expect(anyRuleActive(draft({}), true)).toBe(true);
    expect(toSettings(draft({ difficulty: 'hard', freePaths: ['/a'] }), true)).toMatchObject({ difficulty: 'hard', freePaths: ['/a'] });
  });

  it('verwirft den Entwurf nach dem Speichern nur, wenn niemand weitergetippt hat', () => {
    const sent = draft({ probes: 'block' });
    expect(draftAfterSave(draft({ probes: 'block' }), sent)).toBeNull();
    const later = draft({ probes: 'block', freePaths: ['/neu'] });
    expect(draftAfterSave(later, sent)).toBe(later);
  });
});

describe('Entwurf auf einem neuen Stand der Datei', () => {
  const file = (patch: Partial<ShieldSettings>): ShieldSettings => ({ ...DEFAULT_SHIELD, ...patch });
  const base = file({ probes: 'log', freePaths: ['/a', '/b'], freeIps: ['203.0.113.7'] });

  it('nimmt Unberührtes aus der Datei und lässt Geändertes stehen', () => {
    const mine: ShieldDraft = { ...toDraft(base), probes: 'block' };
    const next = file({ ...base, probes: 'off', lists: ['attackers'], guard: { logins: 5, scans: null, duration: '1h' } });
    expect(rebaseDraft(mine, base, next)).toMatchObject({
      probes: 'block',
      lists: ['attackers'],
      guard: { logins: '5', scans: '', duration: '1h' },
    });
  });

  it('behält eine Ausnahme, die inzwischen dazukam, neben den eigenen', () => {
    const mine = { ...toDraft(base), freePaths: ['/a', '/b', '/meine'] };
    const merged = rebaseDraft(mine, base, file({ ...base, freePaths: ['/a', '/b', '/webhook'], freeIps: ['203.0.113.7', '198.51.100.1'] }));
    expect(merged.freePaths).toEqual(['/a', '/b', '/meine', '/webhook']);
    expect(merged.freeIps).toEqual(['203.0.113.7', '198.51.100.1']);
  });

  it('bringt Entferntes nicht zurück, auf keiner Seite', () => {
    const mine = { ...toDraft(base), freePaths: ['/b'] };
    expect(rebaseDraft(mine, base, file({ ...base, freePaths: ['/a', '/b', '/c'] })).freePaths).toEqual(['/b', '/c']);
    expect(rebaseDraft(mine, base, file({ ...base, freePaths: ['/a'] })).freePaths).toEqual(['']);
  });

  it('nennt nichts doppelt und lässt halb Getipptes und leere Zeilen stehen', () => {
    const mine = { ...toDraft(base), freePaths: ['/a', '/b', ' /neu ', '/hal', ''] };
    expect(rebaseDraft(mine, base, file({ ...base, freePaths: ['/a', '/b', '/neu'] })).freePaths).toEqual(mine.freePaths);
    expect(rebaseDraft(draft({}), DEFAULT_SHIELD, file({ probes: 'log', freePaths: ['/neu'] })).freePaths).toEqual(['/neu']);
  });

  it('ändert nach dem eigenen Speichern nichts, damit der Entwurf als gesendet erkannt wird', () => {
    const sent = { ...toDraft(base), probes: 'block' as const, freePaths: ['/b', ' /neu '], ban: { hits: '5', duration: '1h' as const } };
    expect(draftAfterSave(rebaseDraft(sent, base, toSettings(sent, false)), sent)).toBeNull();
  });
});
