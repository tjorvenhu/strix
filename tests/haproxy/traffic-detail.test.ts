import { describe, expect, it } from 'vitest';
import { filterOf, openDimensions, statusColor, statusName } from '@/lib/haproxy/traffic-detail';

describe('Ebenen der Einzelheiten', () => {
  it('legt die Eingrenzungen zu einem Filter zusammen, der Dienst der Seite gilt immer mit', () => {
    expect(filterOf([])).toEqual({});
    expect(filterOf([{ dim: 'country', value: 'DE' }, { dim: 'status', value: '404' }], 'shop')).toEqual({
      backend: 'shop', country: 'DE', status: '404',
    });
    expect(filterOf([{ dim: 'path', value: '/', backend: 'wiki' }])).toEqual({ path: '/', backend: 'wiki' });
  });

  it('bietet nur an, was noch etwas aufteilt', () => {
    expect(openDimensions({})).toEqual(['backend', 'path', 'ip', 'country', 'status', 'method']);
    expect(openDimensions({ ip: '203.0.113.7' })).toEqual(['backend', 'path', 'status', 'method']);
    expect(openDimensions({ path: '/', backend: 'wiki', country: 'DE' })).toEqual(['ip', 'status', 'method']);
  });

  it('kennt Name und Farbe eines Status', () => {
    expect(statusName('404')).toBe('Seite nicht gefunden');
    expect(statusName('418')).toBeNull();
    expect(statusColor('503')).toBe('var(--viz-5xx)');
    expect(statusColor('-1')).toBe('var(--text-tertiary)');
  });
});
