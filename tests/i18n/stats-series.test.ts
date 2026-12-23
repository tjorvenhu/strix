import { describe, expect, it, vi } from 'vitest';

/** Wie im Browser: das englische Wörterbuch kommt erst, nachdem die Module gelaufen sind. */
const dictionaries = vi.hoisted((): { en?: Record<string, string> } => ({}));
vi.mock('#i18n-dictionaries', () => ({ dictionaries, loadDictionary: () => null }));

describe('Legenden der Statistik', () => {
  it('sind übersetzt, auch wenn das Wörterbuch nach dem Modul geladen wird', async () => {
    const { seriesPerLocale } = await import('@/app/(app)/reverse-proxy/statistiken/format');
    const series = seriesPerLocale([{ key: 'denied', name: 'Abgewiesen', color: 'red' }]);
    dictionaries.en = { Abgewiesen: 'Denied' };
    expect(series.en[0].name).toBe('Denied');
    expect(series.de[0].name).toBe('Abgewiesen');
    // Dasselbe Objekt bei jedem Zugriff, sonst zeichnet `MetricChart` jedes Mal neu.
    expect(series.en).toBe(series.en);
  });
});
