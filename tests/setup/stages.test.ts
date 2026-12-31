import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/haproxy/provision', () => ({ precheckCertificate: vi.fn(), readCertificateInventory: vi.fn() }));
vi.mock('@/lib/haproxy/runner', () => ({
  parseSteps: (raw: string | null) => JSON.parse(raw ?? '[]'),
  startHaproxyRun: vi.fn(),
  waitForRun: vi.fn(async (id: string) => runs[id]),
}));

import { HaproxyConfigError } from '@/lib/haproxy/config';
import { DNS_PROVIDER_IDS } from '@/lib/dns/zones';
import { visibleLimit } from '@/lib/dns/records';
import { waitForRun } from '@/lib/haproxy/runner';
import { finished, prechecked, runStages } from '@/lib/setup/stages';
import type { HaproxyRun, SetupStage } from '@/lib/types';

/** Was Einrichtung und Umzug der Adresse gemeinsam haben: die Folge der Schritte und das Warten auf Läufe. */

const runs: Record<string, Partial<HaproxyRun>> = {
  gut: { $id: 'gut', status: 'success' },
  schlecht: { $id: 'schlecht', status: 'error', error: null, steps: JSON.stringify([{ label: 'Prüfen', ok: false, detail: 'unknown keyword' }]) },
  offen: { $id: 'offen', status: 'running' },
};

const stage = (key: SetupStage['key']): SetupStage => ({ key, status: 'pending', detail: null, runId: null });

describe('runStages', () => {
  it('führt der Reihe nach aus und hält jeden Zustand fest', async () => {
    const saved: string[] = [];
    let last: SetupStage[] = [];
    const failure = await runStages(
      [stage('scope'), stage('certificate')],
      async (stages) => {
        last = stages;
        saved.push(stages.map((entry) => `${entry.status}${entry.runId ? `:${entry.runId}` : ''}`).join(' '));
      },
      async (current, attachRun) => {
        if (current.key === 'certificate') await attachRun('lauf-1');
        return `${current.key} fertig`;
      }
    );
    expect(failure).toBeNull();
    expect(saved).toEqual(['running pending', 'ok pending', 'ok running', 'ok running:lauf-1', 'ok ok:lauf-1']);
    expect(last.map((entry) => entry.detail)).toEqual(['scope fertig', 'certificate fertig']);
  });

  it('hört beim ersten Fehler auf und nennt den Grund', async () => {
    let last: SetupStage[] = [];
    const work = vi.fn(async () => {
      throw new Error('kein Zertifikat');
    });
    const failure = await runStages([stage('scope'), stage('certificate')], async (stages) => void (last = stages), work);
    expect(failure).toBe('kein Zertifikat');
    expect(work).toHaveBeenCalledTimes(1);
    expect(last).toMatchObject([{ status: 'error', detail: 'kein Zertifikat' }, { status: 'pending' }]);
  });
});

describe('finished', () => {
  const attachRun = async () => undefined;
  it('wirft mit dem Grund des Laufs', async () => {
    await expect(finished(runs.gut as HaproxyRun, { attachRun })).resolves.toBeUndefined();
    await expect(finished(runs.schlecht as HaproxyRun, { attachRun })).rejects.toThrow('Prüfen: unknown keyword');
    await expect(finished(runs.offen as HaproxyRun, { attachRun })).rejects.toThrow(/nach zwanzig Minuten/);
  });

  it('wartet länger, als der langsamste DNS-Anbieter für den TXT-Eintrag brauchen darf', async () => {
    await finished(runs.gut as HaproxyRun, { attachRun });
    const waited = vi.mocked(waitForRun).mock.lastCall![1];
    expect(waited).toBe(20 * 60_000);
    for (const id of DNS_PROVIDER_IDS) expect(waited, id).toBeGreaterThan(visibleLimit(id) + 4 * 60_000);
  });
});

describe('prechecked', () => {
  it('macht aus einem Konflikt der Konfiguration eine Absage und lässt andere Fehler, wie sie sind', async () => {
    await expect(prechecked(async () => Promise.reject(new HaproxyConfigError('Domain vergeben')))).rejects.toMatchObject({ status: 409 });
    await expect(prechecked(async () => Promise.reject(new TypeError('kaputt')))).rejects.toBeInstanceOf(TypeError);
  });
});
