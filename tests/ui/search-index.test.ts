import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PAGE_WORDS, SEARCH_ENTRIES } from '@/components/shell/searchIndex';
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
  ])('„%s“ findet zuerst „%s“', (query, first) => {
    expect(find(query)[0]).toBe(first);
  });

  it('nennt zu „Sprache“ auch die der Mails und der Fehlerseiten', () => {
    expect(find('sprache')).toEqual(expect.arrayContaining(['Benachrichtigungen: Sprache der Mails', 'Fehlerseiten: Sprache der Vorgabetexte']));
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
