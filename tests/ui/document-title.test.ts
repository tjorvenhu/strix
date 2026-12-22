import { describe, it, expect } from 'vitest';
import { documentTitle } from '@/components/DocumentTitle';
import { NAV_PAGES } from '@/components/Sidebar';

/**
 * Der Titel im Browsertab: "<Seite> · Tyto".
 *
 * Er kommt aus derselben Tabelle wie die Seitenleiste: ein neuer Menüpunkt
 * bringt seinen Titel mit.
 */

describe('documentTitle', () => {
  it('nennt die Seite aus der Navigation', () => {
    expect(documentTitle('/dashboard')).toBe('Übersicht · Tyto');
    expect(documentTitle('/reverse-proxy')).toBe('Ziele · Tyto');
    expect(documentTitle('/reverse-proxy/zertifikate')).toBe('Zertifikate · Tyto');
    expect(documentTitle('/dns')).toBe('DNS · Tyto');
    expect(documentTitle('/reverse-proxy/api')).toBe('API und MCP · Tyto');
    expect(documentTitle('/updates')).toBe('Updates · Tyto');
    expect(documentTitle('/backup')).toBe('Sicherung · Tyto');
    expect(documentTitle('/notifications')).toBe('Benachrichtigungen · Tyto');
    expect(documentTitle('/system')).toBe('Allgemein · Tyto');
    expect(documentTitle('/users')).toBe('Benutzer · Tyto');
    expect(documentTitle('/konto')).toBe('Konto · Tyto');
  });

  it('zählt Unterseiten zu ihrem Eintrag', () => {
    expect(documentTitle('/dns/zone_123')).toBe('DNS · Tyto');
    // Die Seite einer Gruppe hat keinen eigenen Eintrag.
    expect(documentTitle('/reverse-proxy/kunden-websites')).toBe('Ziele · Tyto');
  });

  it('der längere Treffer gewinnt, auch über Bereichsgrenzen hinweg', () => {
    // /reverse-proxy (Ziele) ist ein Präfix von /reverse-proxy/api, und die API
    // steht in einem anderen Bereich der Leiste.
    expect(documentTitle('/reverse-proxy/api')).toBe('API und MCP · Tyto');
    expect(documentTitle('/reverse-proxy/logs')).toBe('Logs · Tyto');
    expect(documentTitle('/reverse-proxy/statistiken')).toBe('Statistik · Tyto');
    expect(documentTitle('/reverse-proxy/einstellungen')).toBe('HAProxy · Tyto');
    expect(documentTitle('/zugriff')).toBe('Zugriff · Tyto');
  });

  it('nimmt den eigenen Namen aus „Darstellung“, die Seite selbst gewinnt gegen „Allgemein“', () => {
    expect(documentTitle('/system/darstellung')).toBe('Darstellung · Tyto');
    expect(documentTitle('/updates', (text) => text, 'Nordwind')).toBe('Updates · Nordwind');
    expect(documentTitle('/nirgends', (text) => text, 'Nordwind')).toBe('Nordwind');
  });

  it('bleibt ohne passenden Eintrag beim nackten Produktnamen', () => {
    expect(documentTitle('/gibtsnicht')).toBe('Tyto');
  });
});

describe('NAV_PAGES', () => {
  it('führt jede Adresse genau einmal', () => {
    const hrefs = NAV_PAGES.map((page) => page.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('nennt den Bereich als Nebenzeile, außer er hieße wie die Seite', () => {
    expect(NAV_PAGES.find((page) => page.href === '/reverse-proxy/logs')?.subtitle).toBe('Verkehr');
    expect(NAV_PAGES.find((page) => page.href === '/zugriff')?.subtitle).toBe('Sicherheit');
    expect(NAV_PAGES.find((page) => page.href === '/dashboard')?.subtitle).toBeUndefined();
  });
});
