import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  base64ToBytes,
  bytesToBase64,
  defaultPageDesign,
  designTheme,
  isDefaultDesign,
  logoDataUri,
  parsePageDesign,
  sniffLogoType,
  DESIGN_TEXT_LIMITS,
  PAGE_MAX_BYTES,
  type PageDesign,
} from '@/lib/haproxy/page-design';
import {
  DESIGN_PAGES,
  designPageFile,
  designPageHtml,
  designPageSizes,
  designSizeError,
  logoByteBudget,
} from '@/lib/haproxy/design-pages';
import { errorFiles, renderErrorFile } from '@/lib/haproxy/error-pages';
import { lockPages, renderLockPage } from '@/lib/haproxy/lock-page';
import { renderErrorPage, renderStaticPage } from '@/ui/static/page';

/**
 * Das Design der Seiten, die HAProxy selbst ausliefert.
 *
 * Drei Dinge, die sonst erst auf einer Maschine auffallen:
 *  - Die Vorgabe muss Byte für Byte festgehaltene Seiten ergeben. Eine
 *    unbemerkte Änderung ließe jede bestehende Installation nach dem Update als
 *    „Andere Seite“ gelten, und der nächste Klick ersetzte womöglich eine Seite
 *    von Hand.
 *  - Was ein Benutzer eintippt, landet in einer Seite, die HAProxy jedem
 *    Besucher zeigt: maskiert, Farben nur in der einen Form, ein Logo nur als
 *    eingebettetes Bild.
 *  - Eine zu große Seite nimmt HAProxy an und beantwortet sie mit 500
 *    (Passwortabfrage) oder lehnt die ganze Konfiguration ab (Fehlerdatei).
 */

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Die Prüfsummen der Seiten von Strix ohne eigenes Design („Standard“). Ändert
 * sich die Vorlage absichtlich, ändern sich diese Zahlen mit, und jede
 * Installation sieht ihre Dateien danach als „Andere Seite“. Das ist dann eine
 * Entscheidung, kein Versehen: zuletzt die gemeinsame Karte mit beiden Sprachen.
 */
const STANDARD: Record<string, string> = {
  'error-400': 'be32d25de71e3281878307edd3b844c79defc6083d29c2c26a0ad36afbcb2496',
  'error-401': '5a78a286a144468d224cb475c77be7abc458e0573b3d66de4bf96263b0058a31',
  'error-403': '4679ed45354c01bd91e345caf93bae882b283c847b89d22dbfbb510593054bad',
  'error-404': '92723645edec60c2b870e3eff049b0a7c1ebca3b058d878252ae963e169e555e',
  'error-405': 'a22b67a9f94e6fc174e6759df63767e6f64c4faeea8c131a7fc4ffab512a7086',
  'error-408': 'c6a52600b5cba67b1391a1fa82db045ad8d6d34970dfa5ed53ef49ccddc67787',
  'error-410': '8d2b208129a98d80e2ce0a4f00a3bcda1a375b69519078b786c90a0bf8a94471',
  'error-413': 'c2fb6fa38dee6facde7687e0720d9c043a67266494bafb6b216c2a542b4bf2be',
  'error-429': 'fa86f94052f723640f7b34e38a065ba550aca7cdbf638182a9c3fe0bbf39bf19',
  'error-500': 'a036b1801cbe09390e96d5b58ce3e06acfd715451e901d78bf1b6256a49ee5e4',
  'error-501': '79165d056e339aabc865577181a6623e30f9a47bef1aa0f9291c8c834335b94a',
  'error-502': 'ea3117c120b730b91820fef4f99713c1bfb21ea37fdb1659f12e89468e016a99',
  'error-503': 'e8d6c658735cc28cf1abead3335cc485b93d24576812ed03ef0a834acbcbdc8d',
  'error-504': '91c841d9b53f7ab4a484770903588068577f8feadbd813261c6dd88efb471a53',
  'lock.html': '821f66288af334a6d92bf258fcc051e6aa9eaf7150ac93e89893891a61ed0780',
  'lock-wrong.html': '97ae265732f8cf18e257de72f55bc2f7f958e46672c4f6c243dc138d04938864',
  'lock-throttled.html': 'd43553d2ecfab9ae1a0173c6f5af87e9cde65e1921ee7196062a28d72ef577e5',
};

function digests(design?: PageDesign): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of errorFiles(design)) out[`error-${file.status}`] = sha256(file.content);
  for (const page of lockPages(design)) out[page.file] = sha256(page.html);
  return out;
}

function parsed(raw: unknown): PageDesign {
  const result = parsePageDesign(raw);
  if (!result.ok) throw new Error(result.error);
  return result.design;
}

function design(over: Partial<PageDesign>): PageDesign {
  return { ...defaultPageDesign(), ...over };
}

/** Ein PNG aus Signatur und Füllung. Für `sniffLogoType` reicht der Anfang. */
function png(size: number): string {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < size; i++) bytes[i] = (i * 31) % 256;
  return bytesToBase64(bytes);
}

const svg = (markup: string) => bytesToBase64(new TextEncoder().encode(markup));

describe('die Vorgabe', () => {
  it('ergibt Byte für Byte die festgehaltenen Seiten', () => {
    expect(digests(defaultPageDesign())).toEqual(STANDARD);
  });

  it('auch ohne Angabe, also mit dem Design, das im Prozess gilt', () => {
    expect(digests()).toEqual(STANDARD);
  });

  it('auch nach dem Weg durch die Prüfung und die Datenbank', () => {
    // Was gespeichert und wieder gelesen wurde, trägt Metadaten der Zeile mit.
    const stored = { ...JSON.parse(JSON.stringify(defaultPageDesign())), $id: 'main', $createdAt: 'x' };
    const read = parsed(stored);
    expect(isDefaultDesign(read)).toBe(true);
    expect(digests(read)).toEqual(STANDARD);
  });

  it('auch wenn ein Text genau der Vorgabe entspricht', () => {
    const same = parsed({ errors: { 503: { title: 'Gerade nicht erreichbar' } } });
    expect(sha256(renderErrorFile(503, same))).toBe(STANDARD['error-503']);
  });
});

/**
 * Die Prüfsummen der englischen Vorgabe. Sie hängen an den Einträgen unter
 * `lib/i18n/en/` (fast alle in `mail.ts`, „Passwort", „Zurück", „Erneut
 * versuchen" und „Das Passwort stimmt nicht." stehen in `common.ts`, `auth.ts`,
 * „Seite nicht gefunden" in `shell.ts`): wer dort einen Text der Seiten ändert, ändert diese
 * Zahlen mit, und jede englische Installation sieht ihre Dateien danach als
 * „Andere Seite“.
 */
const ENGLISH: Record<string, string> = {
  'error-400': 'a7465b331aae59ef94116d4963e4ddfd7aa041a35e52dee001fc3489c21b3dea',
  'error-401': '43cfdf3084463f1795c81d65529f854e947a2acf7391d05e9d344eb121a85d65',
  'error-403': '3d2d8e9649f12df1ebf218843dc105516f9aa172a66cd3c3825ec2df72dba194',
  'error-404': 'b7c024cc55b720c5c29041654027f93a84098cf829b1655fc2dc1e8d351a31de',
  'error-405': '5a724f2d912fce34c5548e17fafc9bab7b7df4d262a4b97bd27d5a97aefd065b',
  'error-408': 'b4591b8e72c59709c31127dba98dec370ea260b4f02a3d5fce6e1665fc4bab92',
  'error-410': '42b7348b123f71f077a095d92e5706aab949932d80391f404331e000e2c437c6',
  'error-413': 'c725d6b0363e1eb254320277e6af605dcc91490c81cf8e9c817cb62b945c56af',
  'error-429': '6a5e4cefb5518707a19fa5c4610d601de8f7cf352242a49cd9b75c7609005af2',
  'error-500': 'f858e7f2aa42f8b4cb26c043f92425da9640aae5cb7620b290b2577487eac09d',
  'error-501': '49680072523b327874a0f71f27e927f2fde6e697108e2b1a481472b6f409cef3',
  'error-502': '9387511464cfcfe872b35ee90f27d6c764c05796ab39d13038f3c9780d7898ac',
  'error-503': '29fc71503ee7ad34790e1db749d1a8e1314330fbd048902df646996d1c82e41f',
  'error-504': '2ed4f90acb9d3801ceb674cea6f7553f885b75209c66c456e6bd7ee5fca21514',
  'lock.html': 'd60946b9a4dfbdd4a5db842ccc36c18f5278d136714e0b6fe90b76efb7b2e7cb',
  'lock-wrong.html': 'a10900892f0efccdea30336d27a330959229e640b6c7bf25994a24c0d59f8d8d',
  'lock-throttled.html': '6bfa4d9e6517f843c31965f48566a2ec57e71e9dafe7d2e91a4be00322440ca5',
};

describe('die Sprache der Vorgabetexte', () => {
  const english = design({ locale: 'en' });

  it('ist ohne Wahl Deutsch, auch für eine Zeile von vor der Wahl', () => {
    expect(defaultPageDesign().locale).toBe('de');
    const { locale: _locale, ...before } = defaultPageDesign();
    expect(parsed(before).locale).toBe('de');
    expect(isDefaultDesign(parsed(before))).toBe(true);
    expect(digests(parsed({ ...before, locale: 'de' }))).toEqual(STANDARD);
  });

  it('ergibt Byte für Byte die englischen Seiten', () => {
    expect(digests(english)).toEqual(ENGLISH);
  });

  it('übersteht den Weg durch Prüfung und Datenbank', () => {
    const read = parsed(JSON.parse(JSON.stringify(english)));
    expect(read.locale).toBe('en');
    expect(isDefaultDesign(read)).toBe(false);
    expect(digests(read)).toEqual(ENGLISH);
  });

  it('lehnt eine andere Sprache ab', () => {
    expect(parsePageDesign({ locale: 'fr' }).ok).toBe(false);
  });

  it('setzt <html lang> und die Texte von Strix auf Englisch', () => {
    const file = renderErrorFile(503, english);
    expect(file).toContain('<html lang="en">');
    expect(file).toContain('<title>Temporarily unavailable (503)</title>');
    expect(file).toContain('id="en" aria-label="English" checked');
    expect(file).toContain('<span lang="en">Try again</span>');
    expect(renderErrorFile(404, english)).toContain('Nothing is set up at this address.');

    const lock = renderLockPage('throttled', english);
    expect(lock).toContain('<html lang="en">');
    expect(lock).toContain('Too many attempts. Please try again in ten minutes.');
    expect(renderLockPage('ask', english)).toContain('<span lang="en">Password</span></label>');
  });

  it('lässt eigene Texte, wie sie sind', () => {
    const custom = parsed({ locale: 'en', errors: { 503: { title: 'Wartung' } }, lock: { submit: 'Weiter' } });
    expect(renderErrorFile(503, custom)).toContain('<h1>Wartung</h1>');
    expect(renderErrorFile(503, custom)).toContain('Please try again shortly.');
    expect(renderLockPage('ask', custom)).toContain('Weiter');
    expect(renderLockPage('ask', custom)).toContain('This page is protected by a password.');
  });

  it('bleibt unter der Grenze und lässt Platz für ein Logo', () => {
    expect(designSizeError(english)).toBeNull();
    expect(designPageSizes(english)[0].bytes).toBeLessThan(PAGE_MAX_BYTES);
    expect(logoByteBudget(english)).toBeGreaterThan(5_000);
  });
});

describe('parsePageDesign', () => {
  it('nennt den Grund in der Sprache der Oberfläche', () => {
    expect(parsePageDesign({ colors: { accent: 'rot' } }, 'en')).toEqual({
      ok: false,
      error: 'The accent color is not a color in the form #rrggbb.',
    });
  });

  it('nimmt Farben nur als #rrggbb und schreibt sie klein', () => {
    expect(parsed({ colors: { accent: '#A1B2C3' } }).colors.accent).toBe('#a1b2c3');
    for (const bad of ['#fff', 'red', '#12345g', '#000000;}body{x:y', 'rgb(0,0,0)', ' #000000', 7]) {
      const result = parsePageDesign({ colors: { accent: bad } });
      expect(result.ok, String(bad)).toBe(false);
    }
  });

  it('liest leer und null als Vorgabe', () => {
    const read = parsed({ colors: { accent: '', background: null } });
    expect(read.colors).toEqual({ accent: null, background: null, text: null });
  });

  it('macht aus Umbrüchen und Steuerzeichen Leerzeichen', () => {
    const read = parsed({ errors: { 503: { title: ' Wartung\r\n\u0000heute ' } } });
    expect(read.errors[503]).toEqual({ title: 'Wartung heute' });
  });

  it('lehnt einen leeren Text ab, statt ihn als Vorgabe zu lesen', () => {
    const result = parsePageDesign({ lock: { title: '   ' } });
    expect(result).toEqual({ ok: false, error: expect.stringContaining('darf nicht leer sein') });
  });

  it('hält die Längen ein', () => {
    expect(parsePageDesign({ errors: { 404: { title: 'x'.repeat(DESIGN_TEXT_LIMITS.title + 1) } } }).ok).toBe(false);
    expect(parsePageDesign({ lock: { submit: 'x'.repeat(DESIGN_TEXT_LIMITS.submit + 1) } }).ok).toBe(false);
    expect(parsePageDesign({ footer: 'x'.repeat(DESIGN_TEXT_LIMITS.footer + 1) }).ok).toBe(false);
    expect(parsePageDesign({ brand: 'x'.repeat(DESIGN_TEXT_LIMITS.brand) }).ok).toBe(true);
  });

  it('kennt nur Status, für die es eine Seite gibt', () => {
    expect(parsePageDesign({ errors: { 418: { title: 'Teekanne' } } }).ok).toBe(false);
    expect(parsePageDesign({ errors: { __proto__x: {} } }).ok).toBe(false);
  });

  it('bestimmt den Typ des Logos am Inhalt, nicht an der Angabe', () => {
    const read = parsed({ logo: { kind: 'custom', mime: 'image/svg+xml', data: png(64) } });
    expect(read.logo).toEqual({ kind: 'custom', mime: 'image/png', data: png(64) });
  });

  it('lehnt eine Datei ab, die kein erlaubtes Bild ist', () => {
    const gif = bytesToBase64(new TextEncoder().encode('GIF89a......'));
    const html = svg('<html><script>alert(1)</script></html>');
    for (const data of [gif, html, 'kein base64!', '']) {
      expect(parsePageDesign({ logo: { kind: 'custom', data } }).ok, data).toBe(false);
    }
  });

  it('lehnt ein SVG mit eigenen Entitäten ab', () => {
    const entity = svg('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>');
    expect(sniffLogoType(base64ToBytes(entity)!)).toBeNull();
    const plain = svg('<?xml version="1.0"?>\n<!-- Logo -->\n<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(sniffLogoType(base64ToBytes(plain)!)).toBe('image/svg+xml');
  });

  it('lehnt ein Logo ab, das in keine Seite passen kann, und nennt die Höchstgröße', () => {
    const result = parsePageDesign({ logo: { kind: 'custom', data: png(PAGE_MAX_BYTES + 3) } });
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining(`höchstens ${PAGE_MAX_BYTES.toLocaleString('de-DE')} Bytes`),
    });
  });

  it('ist idempotent', () => {
    const raw = {
      colors: { accent: '#FF0000', background: '#101010', text: null },
      logo: { kind: 'custom', data: png(100) },
      brand: ' Beispiel ',
      footer: 'Kontakt: it@example.org',
      errors: { 503: { text: 'Wartung.' } },
      lock: { title: 'Vorschau', subtitle: null, submit: 'Weiter' },
    };
    const once = parsed(raw);
    expect(parsed(JSON.parse(JSON.stringify(once)))).toEqual(once);
    expect(isDefaultDesign(once)).toBe(false);
  });
});

describe('rendern mit eigenem Design', () => {
  const custom = parsed({
    colors: { accent: '#c0ffee', background: '#101820', text: '#f0f0f0' },
    logo: { kind: 'custom', data: png(40) },
    brand: 'Beispiel GmbH',
    footer: 'Kontakt: it@example.org',
    errors: { 503: { title: 'Wartung', text: 'Wir sind gleich zurück.' } },
    lock: { title: 'Vorschau', subtitle: 'Nur für Eingeladene.', submit: 'Weiter' },
  });

  it('setzt Farben, Texte, Name und Fußzeile in die Fehlerseite', () => {
    const file = renderErrorFile(503, custom);
    expect(file.startsWith('HTTP/1.1 503 Service Unavailable\r\n')).toBe(true);
    expect(file).not.toMatch(/Content-Length/i);
    expect(file).toContain('--accent:#c0ffee');
    expect(file).toContain('--bg:#101820');
    expect(file).toContain('--text:#f0f0f0');
    expect(file).toContain('<h1>Wartung</h1>');
    expect(file).toContain('Wir sind gleich zurück.');
    expect(file).toContain('Beispiel GmbH');
    expect(file).toContain('<p class="foot">Kontakt: it@example.org</p>');
    expect(file).toContain('<img src="data:image/png;base64,');
  });

  it('lässt die anderen Fälle bei ihrem Text', () => {
    expect(renderErrorFile(404, custom)).toContain('nichts eingerichtet');
  });

  it('setzt Überschrift, Text und Knopf in die Passwortabfrage', () => {
    const html = renderLockPage('ask', custom);
    expect(html).toContain('<h1>Vorschau</h1>');
    expect(html).toContain('Nur für Eingeladene.');
    expect(html).toContain('Weiter');
    expect(html).toContain('Kontakt: it@example.org');
    // Der Hinweis der zweiten Fassung bleibt.
    expect(renderLockPage('wrong', custom)).toContain('Das Passwort stimmt nicht.');
  });

  it('wählt die Schrift auf dem Knopf nach dem Kontrast', () => {
    expect(renderErrorFile(503, parsed({ colors: { accent: '#ffee00' } }))).toContain('--on-accent:#0f0f0f');
    expect(renderErrorFile(503, parsed({ colors: { accent: '#202060' } }))).toContain('--on-accent:#fff');
  });

  it('zeigt ohne Logo keines, auch nicht das von Strix', () => {
    const none = parsed({ logo: { kind: 'none' } });
    const html = designPageHtml(DESIGN_PAGES[0], none);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<div class="logo">');
    expect(renderLockPage('ask', none)).not.toContain('class="logo"');
  });
});

describe('Maskierung', () => {
  const evil = '<script>alert("x")</script>&';

  it('maskiert jeden Text, der vom Benutzer kommt', () => {
    const read = parsed({
      brand: evil,
      footer: evil,
      errors: { 503: { title: evil, text: evil } },
      lock: { title: evil, subtitle: evil, submit: evil },
    });
    for (const html of [renderErrorFile(503, read), renderLockPage('ask', read)]) {
      expect(html).not.toContain('<script>alert');
      expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;');
    }
  });

  it('setzt ein SVG nie als Markup in die Seite, nur als Bild', () => {
    const markup =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script>' +
      '<a href="javascript:x">"\'&lt;</a></svg>';
    const read = parsed({ logo: { kind: 'custom', data: svg(markup) } });
    const html = renderErrorFile(503, read);
    expect(html).not.toContain('onload="');
    expect(html).not.toContain('<script>alert');
    expect(html).toMatch(/<img src="data:image\/svg\+xml;(?:charset=utf-8,|base64,)[^"]*"/);
  });

  it('nimmt im Baustein nur eingebettete Bilder und nur gültige Farben', () => {
    const html = renderErrorPage(503, {}, {
      logo: { src: 'https://example.org/logo.png' },
      accent: 'red;}body{display:none',
    });
    expect(html).not.toContain('example.org/logo.png');
    expect(html).not.toContain('body{display:none');
    expect(renderStaticPage({ title: 'x' }, { logo: { src: 'javascript:alert(1)' } })).not.toContain('javascript:');
  });
});

describe('Data-URI des Logos', () => {
  it('nimmt für ein SVG die kürzere Fassung, und beide sind ein gültiges Attribut', () => {
    const markup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>';
    const uri = logoDataUri({ mime: 'image/svg+xml', data: svg(markup) });
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(uri).not.toMatch(/["<>&]/);
    expect(decodeURIComponent(uri.slice(uri.indexOf(',') + 1))).toBe(markup);
  });

  it('lässt ein Rasterbild als Base64', () => {
    expect(logoDataUri({ mime: 'image/png', data: png(20) })).toBe(`data:image/png;base64,${png(20)}`);
  });

  it('gibt dem Baustein das Logo von Strix, wenn keines gewählt ist', () => {
    expect('logo' in designTheme(defaultPageDesign())).toBe(false);
    expect(designTheme(parsed({ logo: { kind: 'none' } })).logo).toBeNull();
  });
});

describe('die Größe', () => {
  it('lässt mit der Vorgabe Platz für ein Logo', () => {
    expect(designSizeError(defaultPageDesign())).toBeNull();
    expect(logoByteBudget(defaultPageDesign())).toBeGreaterThan(5_000);
  });

  it('passt mit jedem Text in voller Länge und dem Logo von Strix', () => {
    // Zwei Bytes je Zeichen, wie ein Text aus Umlauten.
    const long = (max: number) => 'ü'.repeat(max);
    const errors = Object.fromEntries(
      DESIGN_PAGES.filter((page) => page.kind === 'error').map((page) => [
        page.kind === 'error' ? page.status : 0,
        { title: long(DESIGN_TEXT_LIMITS.title), text: long(DESIGN_TEXT_LIMITS.text) },
      ])
    );
    const full = parsed({
      brand: long(DESIGN_TEXT_LIMITS.brand),
      footer: long(DESIGN_TEXT_LIMITS.footer),
      errors,
      lock: {
        title: long(DESIGN_TEXT_LIMITS.title),
        subtitle: long(DESIGN_TEXT_LIMITS.text),
        submit: long(DESIGN_TEXT_LIMITS.submit),
      },
    });
    expect(designSizeError(full)).toBeNull();
  });

  it('nimmt ein Logo genau bis zur genannten Höchstgröße', () => {
    const withPng = parsed({ logo: { kind: 'custom', data: png(8) } });
    const budget = logoByteBudget(withPng);

    const fits = parsed({ logo: { kind: 'custom', data: png(budget) } });
    expect(designSizeError(fits)).toBeNull();
    expect(designPageSizes(fits)[0].bytes).toBeLessThanOrEqual(PAGE_MAX_BYTES);

    const over = parsed({ logo: { kind: 'custom', data: png(budget + 1) } });
    const error = designSizeError(over);
    expect(error).toContain('Das Logo passt nicht in die Seite');
    expect(error).toContain(`höchstens ${budget.toLocaleString('de-DE')} Bytes`);
  });

  it('nennt ohne eigenes Logo eine Grenze, die für jeden Typ hält', () => {
    const budget = logoByteBudget(defaultPageDesign());
    expect(budget).toBeLessThanOrEqual(logoByteBudget(parsed({ logo: { kind: 'custom', data: png(8) } })));
    const svgFits = svg(`<svg xmlns="http://www.w3.org/2000/svg">${'ä'.repeat(Math.floor((budget - 60) / 2))}</svg>`);
    expect(base64ToBytes(svgFits)!.length).toBeLessThanOrEqual(budget);
    expect(designSizeError(parsed({ logo: { kind: 'custom', data: svgFits } }))).toBeNull();
  });

  it('misst die Fehlerdatei samt Kopfzeilen und die Passwortabfrage als Dokument', () => {
    const custom = design({ brand: 'x' });
    const error = DESIGN_PAGES.find((page) => page.id === 'error-503')!;
    const lock = DESIGN_PAGES.find((page) => page.id === 'lock-ask')!;
    expect(designPageFile(error, custom)).toBe(renderErrorFile(503, custom));
    expect(designPageHtml(error, custom)).toBe(renderErrorFile(503, custom).split('\r\n\r\n')[1]);
    expect(designPageFile(lock, custom)).toBe(renderLockPage('ask', custom));
  });

  it('bietet jede Seite an, die Strix schreibt, und jede genau einmal', () => {
    const ids = DESIGN_PAGES.map((page) => page.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const file of errorFiles()) expect(ids).toContain(`error-${file.status}`);
    expect(ids).toEqual(expect.arrayContaining(['lock-ask', 'lock-wrong', 'lock-throttled']));
    expect(ids.slice(0, 5)).toEqual(['error-404', 'error-403', 'error-502', 'error-503', 'error-504']);
  });
});
