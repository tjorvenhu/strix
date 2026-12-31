import { describe, it, expect } from 'vitest';
import { carriesState, refusalOf, tookState, warningsFor } from '@/lib/sync/compare';
import type { BundleMeta } from '@/lib/sync/bundle';
import { SYNC_PROTOCOL, type NodeReport } from '@/lib/sync/types';

/**
 * Was ein Hauptknoten aus der Auskunft eines anderen Knotens schließt: nimmt
 * er an, was fällt auf, trägt er den Stand schon.
 */

const OWN = '1'.repeat(32);
const FINGERPRINT = 'f'.repeat(64);
const DATA = 'd'.repeat(64);
type Applied = NonNullable<NodeReport['applied']>;
const APPLIED: Applied = {
  fingerprint: FINGERPRINT,
  seq: 10,
  at: '2026-11-26T10:00:00.000Z',
  data: DATA,
};
const MARKS = { fingerprint: FINGERPRINT, dataFingerprint: DATA };

function report(over: Partial<NodeReport> = {}): NodeReport {
  return {
    protocol: SYNC_PROTOCOL,
    nodeId: '2'.repeat(32),
    name: 'proxy02',
    role: 'replica',
    strixVersion: '0.6.1',
    haproxyVersion: '3.2.4',
    exposure: 'public',
    primary: { nodeId: OWN, name: 'proxy01' },
    applied: APPLIED,
      intact: true,
    dataIntact: true,
    apply: null,
    ...over,
  };
}

function meta(over: Partial<BundleMeta['sender']> = {}, skipped: string[] = []): BundleMeta {
  return {
    protocol: SYNC_PROTOCOL,
    seq: 11,
    fingerprint: FINGERPRINT,
    dataFingerprint: DATA,
    sender: { nodeId: OWN, name: 'proxy01', strixVersion: '0.6.1', haproxyVersion: '3.2.4', exposure: 'public', ...over },
    roots: ['haproxy', 'acme'],
    skipped,
  };
}

describe('nimmt die Gegenstelle an', () => {
  it('ein Folgeknoten, der an diesen Hauptknoten gebunden ist oder noch an keinen', () => {
    expect(refusalOf(report(), OWN)).toBeNull();
    expect(refusalOf(report({ primary: null, applied: null }), OWN)).toBeNull();
  });

  it('zwei Hauptknoten gleichen nicht ab', () => {
    // Der Fall nach einem Ausfall: der Folgeknoten wurde befördert, der alte Hauptknoten kommt zurück.
    const refusal = refusalOf(report({ role: 'primary' }), OWN);
    expect(refusal).toContain('ist selbst Hauptknoten');
    expect(refusal).toContain('proxy02');
  });

  it('ein Knoten, der einzeln arbeitet, ist kein Folgeknoten', () => {
    expect(refusalOf(report({ role: 'single' }), OWN)).toContain('nicht als Folgeknoten eingerichtet');
  });

  it('ein Folgeknoten eines anderen Hauptknotens bleibt bei dem', () => {
    const refusal = refusalOf(report({ primary: { nodeId: '9'.repeat(32), name: 'proxy09' } }), OWN);
    expect(refusal).toContain('an den Hauptknoten proxy09 gebunden');
  });

  it('die eigene Adresse ist keine Gegenstelle', () => {
    // Die gemeinsame Adresse zeigt gerade auf diesen Knoten selbst.
    expect(refusalOf(report({ nodeId: OWN }), OWN)).toContain('zu diesem Knoten selbst');
  });

  it('eine andere Fassung des Abgleichs wird nicht halb verstanden', () => {
    expect(refusalOf(report({ protocol: SYNC_PROTOCOL + 1 }), OWN)).toContain('andere Fassung des Abgleichs');
  });
});

describe('was auffällt, ohne zu hindern', () => {
  it('nichts, wenn beide Knoten gleich dastehen', () => {
    expect(warningsFor(report(), meta())).toEqual([]);
  });

  it('verschiedene Fassungen von Strix und HAProxy', () => {
    expect(warningsFor(report({ strixVersion: '0.6.0', haproxyVersion: '3.0.9' }), meta())).toEqual([
      { code: 'strix_version', here: '0.6.1', there: '0.6.0' },
      { code: 'haproxy_version', here: '3.2.4', there: '3.0.9' },
    ]);
  });

  it('eine unbekannte Fassung von HAProxy ist keine andere', () => {
    expect(warningsFor(report({ haproxyVersion: null }), meta())).toEqual([]);
    expect(warningsFor(report(), meta({ haproxyVersion: null }))).toEqual([]);
  });

  it('eine andere Art der Installation', () => {
    // Kein Hinweis mehr: die Art der Installation kommt mit dem Abgleich.
    expect(warningsFor(report({ exposure: 'internal' }), meta())).toEqual([]);
  });

  it('was beim Packen übergangen wurde', () => {
    expect(warningsFor(report(), meta({}, ['haproxy/verweis.cfg', 'acme/socket']))).toEqual([{ code: 'skipped', count: 2 }]);
  });
});

describe('trägt der Folgeknoten den Stand', () => {
  it('ja, bei gleichem Fingerabdruck, und unberührten Dateien', () => {
    expect(carriesState(report(), MARKS)).toBe(true);
    // Nicht zu sagen ist nicht „geändert".
    expect(carriesState(report({ intact: null, dataIntact: null }), MARKS)).toBe(true);
  });

  it('nein, wenn er noch nie etwas übernommen hat', () => {
    expect(carriesState(report({ applied: null }), MARKS)).toBe(false);
  });

  it('nein, wenn sich hier etwas geändert hat', () => {
    expect(carriesState(report(), { ...MARKS, fingerprint: '0'.repeat(64) })).toBe(false);
  });

  it('nein, wenn dort jemand Dateien geändert hat', () => {
    expect(carriesState(report({ intact: false }), MARKS)).toBe(false);
  });

  it('nein, wenn sich hier ein Konto, eine Einstellung, eine Zone oder ein API-Key geändert hat', () => {
    expect(carriesState(report(), { ...MARKS, dataFingerprint: '0'.repeat(64) })).toBe(false);
    // Ein Folgeknoten, der noch nie Daten übernommen hat (Stand von vor dem Datenteil).
    expect(carriesState(report({ applied: { ...APPLIED, data: null } }), MARKS)).toBe(false);
  });

  it('nein, wenn dort jemand an den Daten geändert hat', () => {
    expect(carriesState(report({ dataIntact: false }), MARKS)).toBe(false);
    // Übernommen hat er den Stand trotzdem: das ist der Fall, der nur einmal je Stunde nachgezogen wird.
    expect(tookState(report({ dataIntact: false }), MARKS)).toBe(true);
    expect(tookState(report({ intact: false }), MARKS)).toBe(true);
  });

  it('beim Aussehen nur, wo beide Knoten es kennen', () => {
    const LOOK = 'a'.repeat(64);
    const marks = { ...MARKS, lookFingerprint: LOOK };
    // Ein älterer Folgeknoten nennt es nicht. Er bekäme sonst bei jeder Prüfung ein Paket.
    expect(carriesState(report(), marks)).toBe(true);
    expect(carriesState(report({ applied: { ...APPLIED, look: null } }), marks)).toBe(false);
    expect(carriesState(report({ applied: { ...APPLIED, look: LOOK } }), marks)).toBe(true);
    expect(carriesState(report({ applied: { ...APPLIED, look: null } }), MARKS)).toBe(true);
  });

  it('ein Teil, den das Paket nicht trägt, zählt nicht', () => {
    // Ein Paket nur mit Dateien.
    expect(carriesState(report({ applied: { ...APPLIED, data: null }, dataIntact: false }), { ...MARKS, dataFingerprint: null })).toBe(true);
  });
});
