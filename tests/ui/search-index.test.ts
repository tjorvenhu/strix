import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_WORDS, SEARCH_ENTRIES } from '@/components/shell/searchIndex';
import { featureHref } from '@/components/system/features';
import { ENTERPRISE_FEATURES } from '@/lib/enterprise-features';
import { EXPERIMENTAL_FEATURES } from '@/lib/haproxy/experimental-features';
import { matchesSearch, rankSearch, searchWords } from '@/lib/search';

/** Die Suche findet Einstellungen auch unter anderen Namen, und kein Reiter fehlt darin. */

const find = (query: string) => rankSearch(SEARCH_ENTRIES, query, ({ title, page, words }) => ({ title, rest: `${page} ${words}` })).map(({ row: { title, page } }) => `${page}: ${title}`);

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(path.join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [path.join(dir, entry.name)] : []));
const pages = files('app/(app)');

describe('Suche nach Einstellungen', () => {
  it.each([
    ['Sprache', 'Konto: Sprache'],
    ['sprache ändern', 'Konto: Sprache'],
    ['language', 'Konto: Sprache'],
    ['Sprahce', 'Konto: Sprache'],
    ['2fa', 'Konto: Zweiter Faktor'],
    ['kennwort', 'Konto: Passwort ändern'],
    ['telegram', 'Benachrichtigungen: Kanäle'],
    ['laender', 'Zugriff: Länder'],
    ['lander', 'Zugriff: Länder'],
    ['sso', 'Benutzer: Anbieter'],
    ['rollback', 'HAProxy: Fassungen'],
    ['restore', 'Sicherung: Zurückspielen'],
    ['zertifikat hochladen', 'Zertifikate: Zertifikate'],
    ['acme server', 'Zertifikate: ACME-Server'],
    ['eigener acme', 'Allgemein, an und aus: Eigener ACME-Server'],
    ['sticky', 'Ziele, im Ziel unter „Ziel“: Sitzungsbindung'],
    ['load balancer', 'HAProxy: Load Balancer davor'],
  ])('„%s“ findet zuerst „%s“', (query, first) => {
    expect(find(query)[0]).toBe(first);
  });

  it('nennt zu „Sprache“ auch die der Mails und der Fehlerseiten', () => {
    expect(find('sprache')).toEqual(expect.arrayContaining(['Benachrichtigungen: Sprache der Mails', 'Fehlerseiten: Sprache der Vorgabetexte']));
  });

  it('vermutet einen Tippfehler nur, wo sonst nichts passt', () => {
    expect(find('ACME')).not.toContain('Logs: HAProxy-Log');
    expect(find('zertifkat').length).toBeGreaterThan(0);
  });

  it('findet jede Funktion unter „Allgemein“ einzeln, auch ausgeschaltet', () => {
    const off = rankSearch(SEARCH_ENTRIES.filter((entry) => !entry.feature), 'ACME', ({ title, page, words }) => ({ title, rest: `${page} ${words}` }));
    expect(off.map(({ row }) => row.href)).toContain('/system?funktion=acmeServer');
    for (const key of [...ENTERPRISE_FEATURES, ...EXPERIMENTAL_FEATURES]) expect(SEARCH_ENTRIES.map(({ href }) => href)).toContain(featureHref(key));
  });

  it('kennt jeden Schalter und jeden Abschnitt eines Formulars', () => {
    // Kein Ort, den jemand sucht: Felder eines Assistenten und Angaben zu einem Eintrag, den man gerade anlegt.
    const INSIDE = new Set([
      'Geprüft: {name}', 'Verschlüsselt: {name}', 'Im Ordner', 'Dauerhaft (301)', 'DNS-Einträge', 'DNS-Einträge anlegen',
      'Die Domain führt trotzdem zu diesem Server, etwa über eine Adressumsetzung (NAT).', 'Am Captive Portal freigeschaltet', 'Zuletzt getan',
    ]);
    const labels = [...pages, ...files('components')].flatMap((file) => {
      const text = fs.readFileSync(file, 'utf8');
      return [/form-section-title">\s*\{t\('([^']+)'/g, /<SwitchRow[^>]*?label=\{t\('([^']+)'/g].flatMap((form) => [...text.matchAll(form)].map((match) => match[1]));
    });
    expect(labels.length).toBeGreaterThan(40);
    expect([...new Set(labels)].filter((label) => !INSIDE.has(label) && find(label).length === 0)).toEqual([]);
  });

  it('findet zu Unsinn nichts', () => {
    expect(find('xqzvw')).toEqual([]);
    expect(find('   ')).toEqual([]);
  });

  it('kennt jeden Reiter jeder Seite', () => {
    const hrefs = SEARCH_ENTRIES.map((entry) => entry.href);
    const missing = pages.flatMap((file) => {
      const text = fs.readFileSync(file, 'utf8');
      const route = /useArea\([^,]+, '([^']+)'/.exec(text)?.[1];
      if (!route) return [];
      const keys = [...text.matchAll(/^\s+\{ key: '([a-z-]+)', label: msgid/gm)].map((match) => match[1]);
      return keys.slice(1).map((key) => `${route}?bereich=${key}`).filter((href) => !hrefs.includes(href));
    });
    expect(missing).toEqual([]);
  });

  it('führt nur auf Seiten, die es gibt', () => {
    const routes = new Set(pages.filter((file) => file.endsWith('page.tsx')).map((file) => `/${path.relative('app/(app)', path.dirname(file)).replaceAll('\\', '/')}`));
    const targets = [...SEARCH_ENTRIES.map((entry) => entry.href.split('?')[0]), ...Object.keys(PAGE_WORDS)];
    expect(targets.filter((href) => !routes.has(href))).toEqual([]);
  });
});

describe('matchesSearch', () => {
  it('nimmt Umlaute in jeder Schreibweise', () => {
    for (const query of ['müller', 'mueller', 'muller', 'MÜLLER']) expect(matchesSearch(['Bäckerei Müller'], searchWords(query)), query).toBe(true);
    expect(matchesSearch(['shop.example.org', '10.0.0.5'], searchWords('shop 10.0'))).toBe(true);
  });
});
