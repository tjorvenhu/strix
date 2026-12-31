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
  'error-400': 'a755d10b1fbf8af85266937b15e4d4159e089eb1ef75d511d2521785d90bbea6',
  'error-401': '86175109098291fc3aed2bb75f8a94f4f11d6034c3596581865abe957bcbda76',
  'error-403': 'ec62d42f97348a62639cf7f9f163ed5ac165adde5571f5a37fd3ed40045499b0',
  'error-404': 'a4d29ad425309c41e9c999490468aa7d271104eebcbd7159faddb2cbd04e0fb7',
  'error-405': '5965192c5e1e8135a5395710193b240335e03da8ade849fac62b7750619231d5',
  'error-408': '162a15e8f7e3cf292a6d84647997efe4ba503fa244ec9582e351012375222fda',
  'error-410': '31e035d18d1329b1c2446c909f2abdb530b889f30a76eb65b5ab28aa54a2c411',
  'error-413': '0d6b56a1e7ac5d4b33d6e345db22b7d160c660220c9096f42ab64876ff0842bf',
  'error-429': '4c1ffac1efd13373510370c8d28679a7f5aaaddebe1f4342b7b71b2e3d599800',
  'error-500': '4d88d32ec0f44c32e174dac36167c965106ae8be0772144c465cbc4d3ad75ec7',
  'error-501': '444b0b4aac72d260940f4bf6cb547fac9f993af29033dfcf7b7fc4f43d52b20b',
  'error-502': 'a9c41b0b84b0d8e083f0ccd87eb965fd2fdaea27544db8b56dadfcac6ebbeaed',
  'error-503': '50aafa92766d5a291f9191cc936aef33770276ebeb636b352e6fcb0e0ebd1d45',
  'error-504': '347c3ff0b7a493d0a5afd1803e73bae0f65566fae4ac306a7f997089e325afb8',
  'lock.html': '0b3e0e02ee635a053cfd281cb82034a3d3baad80176fcf6a40122937d253f014',
  'lock-wrong.html': 'b34ccd654168eab03a4fe12d6931b6ef3bf3f459c0626727eef907f527eabe77',
  'lock-throttled.html': 'a35aab66b7078fea91def62b632e9a0bfaf1c38e898d5fcd6a80c511a99b8e8e',
  'paused.html': '2a2f1ba595d38c70a33c560122dd5b4f02bd488358379d332a21e4695a623103',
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
  'error-400': '08a9c6c78ba9713d125559af3c3527f73c382338569dc2e098907f559e072583',
  'error-401': '110304291ef30a7adaad9d35cbb2152366b9979eb58a56081ce5c228d96b109a',
  'error-403': '356c9692dbcddbed68eef732ec4e2f9b4be035a10afef2aef9562a8fe4f1f9fc',
  'error-404': '741d268585b89b1f23c7f57106930fad083b9a4866a20926c0c6d8e74285416f',
  'error-405': 'f46c32949ef0939e678f26c8e4bd09655623237502c549b2856c11e3d70bc572',
  'error-408': 'd2d526e0e2da4129279fe7ca156b0692848150b138003de3faff54b5f69a25ff',
  'error-410': '62b5496088aff6f1b32c2f8abd67caef8c21ea72990906f5b728080216d3144a',
  'error-413': 'ab224b8c18e14250a7ea0fd6654238f120c6dfe337c133d72d696d2dca05b2c0',
  'error-429': '27c5c8cb8cd93f7a2177f626684dcce94e160117617aef112c383265d104e4c4',
  'error-500': 'fd7143dc9e83d96bb6d9266995ce421df8d2f22a4f8e91c3e9e4f57baa4c11b0',
  'error-501': 'd247e32bd806895add819c550a35bebc92a83f66a1cdd638fa204d3231b48bdb',
  'error-502': 'faf1bee345abdf46df72754ba9fc9cf4732e912d8aa9430c9e9cb1be57aeefc8',
  'error-503': '4f40f386c451949b087e8387af796c10392577787ab41759c19755f6ffc5c7d9',
  'error-504': 'a490da88b70fe49dc2f4b1cff2f0b6c8bd2d8c231d753625439aea3c7dc65e98',
  'lock.html': '3e43e16986a947cae6571011388209765b7f2d11a754f5e28a20005be6b337fc',
  'lock-wrong.html': 'bfcbff11e2497902f1891f52f93f67973e98c9466238f9b6e55ed18acc53ef5e',
  'lock-throttled.html': '6098f7505e8573fdc9534973ecdcdac4644b352ed4dd75dfa7e8ef77dc084ecb',
  'paused.html': 'f8e4744485eeda5ec96117b4417ba9ee12f10badeff8198eb8d571824f41d088',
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
    expect(ids).toEqual(expect.arrayContaining(['lock-ask', 'lock-wrong', 'lock-throttled', 'paused']));
    expect(ids.slice(0, 5)).toEqual(['error-404', 'error-403', 'error-502', 'error-503', 'error-504']);
  });
});
