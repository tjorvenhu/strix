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
 * Die Prüfsummen der Seiten von Tyto ohne eigenes Design („Standard“). Ändert
 * sich die Vorlage absichtlich, ändern sich diese Zahlen mit, und jede
 * Installation sieht ihre Dateien danach als „Andere Seite“. Das ist dann eine
 * Entscheidung, kein Versehen: zuletzt die gemeinsame Karte mit beiden Sprachen.
 */
const STANDARD: Record<string, string> = {
  'error-400': '79537157f0c3b197e3dffb0df21931aa9ebc145cbf6ea3174c48408e1f6e5c6e',
  'error-401': 'e3e4c180644bf0c76a86daca1157c4ef2638a0a6e333a736ff8b8840fb8f0c56',
  'error-403': '4153744999ea839d901a200ebc5d03914b076102b5db434449b0f3d2cceee1c8',
  'error-404': '5bf6c148e48c17e9e94c6aea22c7138a9db0dc3586cb1cd5c535d38706906c37',
  'error-405': 'e76c12460400adfa5017a0c2f2bb66a429d233631e16b4acdef67879c6671c02',
  'error-408': '7ddfc223ad39ca5b7135c562bcca424b152f2238b5c190cbfba7129adf0fc1fd',
  'error-410': '5b93091e5e77cc0ed157ac8ba07ac77fbcec8360e086836b4ed3e5fab09ef6ae',
  'error-413': '89e15c024ef519be7f16f5f79cacfebb88eb68081186d2dd5b02b4dcaf4f973b',
  'error-429': 'f67a9b67dd52dc1124a72d58677842dd504341954f92797ea64d418e71882c8f',
  'error-500': '2fed0a81a5e652f2b28d667c80db026d3fbfa2813196ed973ea45089560acb65',
  'error-501': 'f328eedec9417575d751fa31ef5622c94d35509b77c818c4e79b72bda48f059d',
  'error-502': 'd0df7f41006fb1bf3929d6bf3898f7ed8f020548d69cc66a3c7dc06e554e31b5',
  'error-503': 'a95116fd9e94b6669e98478cf840d2848035fa3a7c94f2498611bc43ddcb0ebe',
  'error-504': '8628dc1ffa17405f2411b3d199f850c157e55f6a69612051c45ebaf7b7ac5870',
  'lock.html': 'ff84e22ee091d4b4f9bb90cf7c72d5ba789166950b23e793fca4fe7387bf66b8',
  'lock-wrong.html': '0e28e44c6dae32e49d0b80087d01fda6e813358a4b01eb647a2db981fe320f09',
  'lock-throttled.html': '614b601c0f0d25eb8e1731479f163b663e6b4b4ff73b5726745fa0e634a28dc2',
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
  'error-400': 'e09a5d5aa6fac0e98eaa8498aefc7b04d1f3c6ac1bf0081937b8f614e09258c7',
  'error-401': '05ac33707963cca274438ed852ea134c609e57cde38588ae77fa0d5512a4c870',
  'error-403': '17d642a107cd40f683d3c809523cf687210517351a404d2dbebddc36a6d58f09',
  'error-404': 'ea322a112e8b225858e180ac96ee4deb887e4c776cc20c3f706d0c26a8361828',
  'error-405': '33c01404a705ee613a132e2a637fe5cba778a1937f2ec088ba69030deb721538',
  'error-408': '5357d15e292b4b98744354d91771cf575041f6187f172ae26a1952263ef8c156',
  'error-410': '963ffc94871965af0c446392369ca251f4b64b688c65a6b3d269889f9bd06367',
  'error-413': 'ac390446ce2947c587fe1202598677eaa76f47f83f5d9f5042dd52bf0b6b9868',
  'error-429': '6e88915ac63a9ee94d4df32fb1e1856507167369c418ca773b40c65fb0f4cb54',
  'error-500': '6f8ee9643c2c66d75d337fdbb4b83d54f1a9b042a6df66a40671b2a8d6717e92',
  'error-501': '9273a6c5716ff20285fb4cb7f125bf1605ce0df9bc1bc93ddcc7d9f33b4b7819',
  'error-502': '52cd3aa0594ecc40b57513b436f59a72e684ee59955a7a40051f2653f340bcfb',
  'error-503': 'a2193116b579f6e94fee490a004722a85f09651d1df1eb1fb8b4d3de899fb1d2',
  'error-504': 'd3bd3d27f1a448918bf2f2dd43dfaf6162f064601f32d8a26c797dfaf56dcb3f',
  'lock.html': 'f7bbbc32e6192a986d3ba3644235843808fc8065b5170be6f7918a7dfb338163',
  'lock-wrong.html': '03ade9f9f243d194b085bcb7b0c19ca2149a864618c144970e404845c2361e36',
  'lock-throttled.html': 'd8993f8ad67424da6969c36c9889380ef4edb32437dc84e32bed35eca05a8c24',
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

  it('setzt <html lang> und die Texte von Tyto auf Englisch', () => {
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

  it('zeigt ohne Logo keines, auch nicht das von Tyto', () => {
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

  it('gibt dem Baustein das Logo von Tyto, wenn keines gewählt ist', () => {
    expect('logo' in designTheme(defaultPageDesign())).toBe(false);
    expect(designTheme(parsed({ logo: { kind: 'none' } })).logo).toBeNull();
  });
});

describe('die Größe', () => {
  it('lässt mit der Vorgabe Platz für ein Logo', () => {
    expect(designSizeError(defaultPageDesign())).toBeNull();
    expect(logoByteBudget(defaultPageDesign())).toBeGreaterThan(5_000);
  });

  it('passt mit jedem Text in voller Länge und dem Logo von Tyto', () => {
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

  it('bietet jede Seite an, die Tyto schreibt, und jede genau einmal', () => {
    const ids = DESIGN_PAGES.map((page) => page.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const file of errorFiles()) expect(ids).toContain(`error-${file.status}`);
    expect(ids).toEqual(expect.arrayContaining(['lock-ask', 'lock-wrong', 'lock-throttled']));
    expect(ids.slice(0, 5)).toEqual(['error-404', 'error-403', 'error-502', 'error-503', 'error-504']);
  });
});
