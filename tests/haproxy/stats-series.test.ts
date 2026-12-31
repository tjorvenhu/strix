import { describe, it, expect } from 'vitest';
import type { MetricSlot } from '@/lib/db/metrics-query';
import { foldInBackends, STEPS, stepFor, sumUp, toPoints } from '@/lib/haproxy/stats-series';
import { HAPROXY_METRICS_RETENTION_DAYS } from '@/lib/haproxy/stats-collect';
import { clampHours } from '@/lib/haproxy/stats-overview';

/**
 * Aus Fenstern werden Diagrammpunkte. Wie Zeilen zu Fenstern werden, prüft
 * `tests/db/metrics-query.test.ts` gegen ein echtes Postgres.
 */

const NOON = Date.parse('2026-02-06T12:00:00.000Z');

function slot(values: Partial<MetricSlot> = {}): MetricSlot {
  return {
    kind: 'backend', scope: 'a', at: NOON, rounds: 1,
    requests: null, http2xx: null, http3xx: null, http4xx: null, http5xx: null, httpOther: null,
    denied: null, errors: null, retries: null, bytesInKb: null, bytesOutKb: null,
    sessionsCurrent: null, sessionsMax: null,
    responseMsTop: null, responseMsWeight: null, totalMsTop: null, totalMsWeight: null, queueMsTop: null, queueMsWeight: null,
    ...values,
  };
}

describe('stepFor', () => {
  it('wählt das Raster nach dem Zeitraum', () => {
    expect(stepFor(3).width).toBe(60_000);
    expect(stepFor(6).width).toBe(2 * 60_000);
    expect(stepFor(24).width).toBe(10 * 60_000);
    expect(stepFor(72).width).toBe(30 * 60_000);
    expect(stepFor(336).width).toBe(2 * 60 * 60_000);
  });

  it('bleibt in jeder Stufe unter rund 200 Punkten je Reihe', () => {
    // Feiner zu rastern macht die Kurve nicht genauer, sondern nur langsamer:
    // eine Kachel ist rund 900 Pixel breit.
    for (const { hours, width } of STEPS) expect((hours * 3_600_000) / width).toBeLessThanOrEqual(200);
  });
});

describe('toPoints', () => {
  it('sortiert nach der Zeit', () => {
    const points = toPoints([slot({ at: NOON + 60_000, requests: 2 }), slot({ requests: 1 })]);
    expect(points.map((point) => point.requests)).toEqual([1, 2]);
    expect(points[0].at).toBe('2026-02-06T12:00:00.000Z');
  });

  it('mittelt Momentanwerte über die Runden', () => {
    expect(toPoints([slot({ rounds: 2, sessionsCurrent: 8 })])[0].sessionsCurrent).toBe(4);
  });

  it('teilt Antwortzeiten durch ihr Gewicht, und ohne eine Anfrage gibt es keine', () => {
    expect(toPoints([slot({ responseMsTop: 402_700, responseMsWeight: 10_003 })])[0].responseMs).toBe(40);
    expect(toPoints([slot({ responseMsTop: 0, responseMsWeight: 0 })])[0].responseMs).toBeNull();
  });

  it('macht aus Unbekanntem keine 0', () => {
    // Eine Stunde ohne Messung ist eine Lücke in der Kurve und kein Nullbalken.
    const [point] = toPoints([slot({ sessionsCurrent: 3 })]);
    expect(point.requests).toBeNull();
    expect(point.bytesOutKb).toBeNull();
    expect(point.responseMs).toBeNull();
  });
});

describe('foldInBackends', () => {
  const at = '2026-02-06T12:00:00.000Z';
  const frontend = [{ at, requests: 500, denied: 4, errors: 1, sessionsCurrent: 12, responseMs: null, retries: null }];
  const backend = [{ at, requests: 480, denied: 2, errors: 3, responseMs: 87, totalMs: 91, queueMs: 0, retries: 6 }];
  const merged = foldInBackends(frontend, backend);

  it('trägt die reinen Backend-Spalten nach', () => {
    // Ohne sie blieben Antwortzeiten und Wiederholungen in der Übersicht für immer leer.
    expect(merged[0].responseMs).toBe(87);
    expect(merged[0].totalMs).toBe(91);
    expect(merged[0].queueMs).toBe(0);
    expect(merged[0].retries).toBe(6);
  });

  it('lässt die Flussgrößen beim Frontend', () => {
    // Die Backends aufzusummieren wäre falsch: eine Anfrage über eine
    // Pfad-Regel zählt in deren eigenem Backend mit.
    expect(merged[0].requests).toBe(500);
    expect(merged[0].sessionsCurrent).toBe(12);
  });

  it('addiert Fehler beider Seiten, Abweisungen stehen schon ganz im Frontend', () => {
    // ereq an der Eingangsseite, econ/eresp an der Zielseite: verschiedene Ereignisse.
    // Lehnt eine Regel im Backend ab, zählt HAProxy an beiden Stellen.
    expect(merged[0].denied).toBe(4);
    expect(merged[0].errors).toBe(4);
  });

  it('zählt Aufrufe unbekannter Domains nicht als abgewiesen', () => {
    const unknown = [{ at, denied: 3 }];
    expect(foldInBackends(frontend, backend, unknown)[0].denied).toBe(1);
    expect(foldInBackends(frontend, [], unknown)[0].denied).toBe(1);
  });

  it('behält einen Zeitpunkt, den nur eine Seite kennt', () => {
    const only = foldInBackends(frontend, []);
    expect(only).toHaveLength(1);
    expect(only[0].requests).toBe(500);
    expect(only[0].retries ?? null).toBeNull();
  });
});

describe('sumUp', () => {
  it('summiert Mengen und wiegt Antwortzeiten nach Anfragen', () => {
    const totals = sumUp([
      { at: 'a', requests: 100, responseMs: 40, sessionsCurrent: 2 },
      { at: 'b', requests: 200, responseMs: 60, sessionsCurrent: 4 },
    ]);
    expect(totals.requests).toBe(300);
    expect(totals.responseMs).toBe(53);
    expect(totals.sessionsCurrent).toBe(3);
  });

  it('eine Summe aus lauter Unbekanntem ist keine Null', () => {
    const totals = sumUp([{ at: 'a', requests: null }]);
    expect(totals.requests).toBeNull();
    expect(totals.responseMs).toBeNull();
  });
});

describe('clampHours', () => {
  it('reicht nicht weiter zurück, als Messungen aufgehoben werden', () => {
    expect(clampHours(720)).toBe(HAPROXY_METRICS_RETENTION_DAYS * 24);
    expect(clampHours(336)).toBe(336);
    expect(clampHours(0)).toBe(1);
    expect(clampHours(Number.NaN)).toBe(1);
  });
});
