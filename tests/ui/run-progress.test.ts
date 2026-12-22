import { describe, it, expect } from 'vitest';
import { doneText, ringShare, runProgress } from '@/components/runs/progress';
import type { RunView } from '@/components/runs/sources';

/** Aus einem Lauf werden wenige grobe Schritte: was man sieht, wenn man ein Ziel anlegt. */

function haproxy(over: Partial<RunView>): RunView {
  return { kind: 'haproxy', status: 'running', action: 'create', phase: null, steps: [], pending: [], ...over } as RunView;
}

const keys = (view: RunView, seen: string[] = []) => runProgress(view, new Set(seen)).stages.map((stage) => stage.key);

describe('runProgress', () => {
  it('zeigt beim Anlegen das Zertifikat, DNS und Aufräumen aber erst, wenn der Lauf sie meldet', () => {
    expect(keys(haproxy({}))).toEqual(['preflight', 'certificate', 'checking', 'installing']);
    expect(keys(haproxy({}), ['dns', 'cleanup'])).toEqual([
      'dns',
      'preflight',
      'certificate',
      'checking',
      'installing',
      'cleanup',
    ]);
  });

  it('verspricht beim Ändern kein Zertifikat, das es nicht gibt', () => {
    expect(keys(haproxy({ action: 'update' }))).not.toContain('certificate');
    expect(keys(haproxy({ action: 'update' }), ['certificate'])).toContain('certificate');
  });

  it('steht auf dem laufenden Schritt, nach dem Erfolg hinter dem letzten, nach einem Fehler auf dem gescheiterten', () => {
    expect(runProgress(haproxy({ phase: 'checking' }), new Set()).index).toBe(2);
    expect(runProgress(haproxy({ status: 'success', phase: 'done' }), new Set()).index).toBe(4);
    expect(runProgress(haproxy({ status: 'error', phase: 'certificate' }), new Set()).index).toBe(1);
  });

  it('sagt, dass ein Lauf wartet', () => {
    expect(runProgress(haproxy({ phase: 'queued' }), new Set())).toMatchObject({ queued: true, index: -1 });
  });

  it('nimmt bei den übrigen Arten die Schritte des Laufs, samt der kommenden', () => {
    const view = {
      kind: 'backup',
      status: 'running',
      steps: [{ label: 'Datenbank', ok: true }],
      pending: ['Dateien', 'Prüfen'],
    } as unknown as RunView;
    const progress = runProgress(view, new Set());
    expect(progress.stages.map((stage) => stage.label)).toEqual(['Datenbank', 'Dateien', 'Prüfen']);
    expect(progress.index).toBe(1);
  });
});

describe('ringShare', () => {
  it('ist nie leer, wächst mit jedem Schritt und ist erst am Ende voll', () => {
    const shares = [-1, 0, 1, 2, 3].map((index) => ringShare(index, 3));
    expect(shares[0]).toBeGreaterThan(0);
    for (let i = 1; i < shares.length; i++) expect(shares[i]).toBeGreaterThan(shares[i - 1]);
    expect(shares[3]).toBeLessThan(1);
    expect(shares[4]).toBe(1);
  });
});

describe('doneText', () => {
  it('sagt am Ende, was jetzt gilt', () => {
    expect(doneText(haproxy({ status: 'success' }))).toBe('Ist jetzt online');
    expect(doneText(haproxy({ status: 'success', action: 'delete' }))).toBe('Ist entfernt');
    expect(doneText(haproxy({ status: 'warning' }))).toBe('Fertig, mit Hinweisen');
  });
});
