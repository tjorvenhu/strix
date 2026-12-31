/**
 * Das Design der Seiten, die HAProxy selbst ausliefert: Fehlerseiten und
 * Passwortabfrage. Farben, Logo, Schriftzug, Fußzeile und Texte.
 *
 * ── Was hier steht und was nicht ──
 *
 * Die Form des Designs, seine Prüfung und der Weg vom Design zu dem, was der
 * Baustein `ui/static/page.ts` annimmt (`designTheme`). Wie eine Seite aussieht,
 * steht dort. Wo das Design liegt, steht in `page-design-store.ts`, wie es auf
 * die Maschine kommt, in `page-design-apply.ts`.
 *
 * ── Drei Arten (`mode`) ──
 *
 *  - `standard`: die Seite von Strix, nur die Sprache ist wählbar.
 *  - `designed`: dieselbe Seite mit eigenen Farben, Logo und Texten.
 *  - `custom`: eine eigene HTML-Datei für alle Fehlerseiten (`custom-page.ts`).
 *    Die Passwortabfrage bleibt dabei die von Strix: sie braucht ein Formular,
 *    das die Regel in `haproxy.cfg` versteht.
 *
 * Die Felder der anderen Arten bleiben beim Wechsel gespeichert: wer zurück
 * auf „Selbst gestalten“ geht, findet sein Design wieder. Was gilt, sagt nur
 * `mode` (`builtInDesign`).
 *
 * Eine Zeile ohne `mode` stammt von vor der Wahl. Trägt sie eigene Farben,
 * Logo, Name, Fußzeile oder Texte, ist sie `designed`, sonst `standard`
 * (`parsePageDesign`). Beides ergibt dieselben Seiten wie vorher.
 *
 * ── Vorgabe heißt: nichts gesetzt ──
 *
 * Eine Farbe `null`, ein Text ohne Eintrag, das Logo `strix`, die Sprache `de`:
 * daraus entsteht dieselbe Seite wie bei `standard`. `designed` ohne jede
 * Änderung und `standard` schreiben also dieselben Dateien.
 * `tests/haproxy/page-design.test.ts` hält die Prüfsummen fest, auch die der
 * englischen Fassung: ändert sich die Vorlage, sieht jede Installation ihre
 * Dateien danach als „Andere Seite“, und das ist dann eine Entscheidung.
 *
 * ── Die Sprache ──
 *
 * `locale` gilt nur für die Texte, die Strix mitbringt: die Vorgaben je Status
 * und der Passwortabfrage, Knöpfe, Hinweise, `<html lang>`. Ein eigener Text
 * bleibt, wie er eingegeben wurde. Eine Zeile ohne das Feld (gespeichert, bevor
 * es die Wahl gab) ist deutsch.
 *
 * ── Das Logo steckt in der Seite ──
 *
 * Eine Fehlerdatei ist eine vollständige HTTP-Antwort in einer Datei, und vor
 * einer Passwortsperre bekäme jede weitere Anfrage wieder die Abfrage. Ein Bild
 * zum Nachladen gibt es also nicht. Das eigene Logo geht als Data-URI in ein
 * `<img>`. Dort führt ein SVG kein Skript aus und lädt nichts nach, deshalb wird
 * es nicht als Markup in die Seite gesetzt.
 *
 * ── Die Größe ──
 *
 * HAProxy hält jede dieser Seiten in einem Puffer (`tune.bufsize`, 16384 Bytes,
 * die Grundkonfiguration setzt nichts anderes), von dem `tune.maxrewrite` (1024)
 * für Kopfzeilen frei bleiben soll. Gemessen mit HAProxy 2.4, 2.8, 3.0 und 3.4:
 *
 *  - Eine Fehlerdatei (`errorfile`, samt ihren Kopfzeilen) über rund 16290
 *    Bytes lehnt `haproxy -c` ab.
 *  - Die Passwortabfrage (`http-request return … file`) nimmt `haproxy -c` fast
 *    bis 16384 Bytes an. Ab 15361 warnt es („payload runs over the buffer space
 *    reserved to headers rewriting“), ab rund 16160 (2.4) bis 16180 (3.4)
 *    antwortet HAProxy dem Besucher mit 500, bei gültiger Konfiguration. Diese
 *    Grenze fängt also keine Prüfung ab, nur diese hier.
 *
 * `PAGE_MAX_BYTES` liegt unter beiden und unter der Warnung, mit gut 1 KB
 * Abstand zur 500. `scripts/verify-proxy-pages.ts` liefert ein Design genau an
 * dieser Grenze mit echtem HAProxy aus.
 *
 * Rein und ohne Umgebung: das Formular rechnet damit im Browser dieselbe Seite
 * aus wie die Route auf dem Server.
 */

import { isHexColor } from '@/lib/branding/color';
import { ERROR_PAGE_STATUSES, type StaticTheme } from '@/ui/static/page';
import { createTranslator, formatNumber, isLocale, DEFAULT_LOCALE, type Locale, type Translator } from '@/lib/i18n';
import { isRecord, oneLine } from '../plain-values';
import { cleanCustomSource, type CustomPage } from './custom-page';

/** Was eine fertige Seite samt Logo höchstens wiegen darf, in Bytes. */
export const PAGE_MAX_BYTES = 15_000;

export const LOGO_TYPES = {
  'image/svg+xml': 'SVG',
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP',
} as const;

export type LogoMime = keyof typeof LOGO_TYPES;

/** `data` ist die Datei als Base64. `mime` kommt aus ihrem Inhalt, nie aus der Endung. */
export interface LogoFile {
  mime: LogoMime;
  data: string;
}

export type DesignLogo =
  | { kind: 'strix' }
  | { kind: 'none' }
  /** `dark` ist die Fassung für dunkle Flächen. */
  | ({ kind: 'custom'; dark?: LogoFile } & LogoFile);

export interface DesignColors {
  accent: string | null;
  background: string | null;
  text: string | null;
}

export interface ErrorTextOverride {
  title?: string;
  text?: string;
}

export interface LockTexts {
  title: string | null;
  subtitle: string | null;
  submit: string | null;
}

const PAGE_MODES = ['standard', 'designed', 'custom'] as const;

export type PageMode = (typeof PAGE_MODES)[number];

export interface PageDesign {
  /** Welche Art gilt. Die Felder der anderen bleiben gespeichert. */
  mode: PageMode;
  colors: DesignColors;
  logo: DesignLogo;
  /** Schriftzug neben dem Logo. Leer heißt keiner. */
  brand: string;
  /** Zeile am Fuß jeder Seite. Leer heißt keine. */
  footer: string;
  /** Je Status nur, was von der Vorgabe abweicht. */
  errors: Partial<Record<number, ErrorTextOverride>>;
  lock: LockTexts;
  /** Sprache der Vorgabetexte. Eigene Texte bleiben, wie sie sind. */
  locale: Locale;
  /** Die eigene HTML-Datei, nur bei `mode: 'custom'` in Gebrauch. */
  custom: CustomPage;
}

export function defaultPageDesign(): PageDesign {
  return {
    mode: 'standard',
    colors: { accent: null, background: null, text: null },
    logo: { kind: 'strix' },
    brand: '',
    footer: '',
    errors: {},
    lock: { title: null, subtitle: null, submit: null },
    locale: 'de',
    custom: { html: '' },
  };
}

/** Für ein Design in der Form, in der `parsePageDesign` es zurückgibt. */
export function isDefaultDesign(design: PageDesign): boolean {
  return JSON.stringify(design) === JSON.stringify(defaultPageDesign());
}

/** Ob Farben, Logo, Name, Fußzeile oder ein Text von der Vorgabe abweichen. Sprache und Art zählen nicht. */
function hasOwnDesign(design: Pick<PageDesign, 'colors' | 'logo' | 'brand' | 'footer' | 'errors' | 'lock'>): boolean {
  const base = defaultPageDesign();
  const fields = (d: typeof design) => JSON.stringify([d.colors, d.logo, d.brand, d.footer, d.errors, d.lock]);
  return fields(design) !== fields(base);
}

/**
 * Das Design, nach dem eine Seite im Aufbau von Strix entsteht. Bei `designed`
 * das eigene, sonst die Vorgabe in der gewählten Sprache: bei `standard` für
 * alle Seiten, bei `custom` für die Passwortabfrage.
 */
export function builtInDesign(design: PageDesign): PageDesign {
  return design.mode === 'designed' ? design : { ...defaultPageDesign(), locale: design.locale };
}

export const DESIGN_TEXT_LIMITS = {
  title: 80,
  text: 300,
  submit: 40,
  brand: 40,
  footer: 200,
} as const;

/* ── Das Logo ── */

export function base64ToBytes(data: string): Uint8Array | null {
  if (data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Ein SVG beginnt mit `<svg`, davor höchstens XML-Kopf, Kommentare und ein
 * DOCTYPE ohne eigene Deklarationen. Ein DOCTYPE mit `[ … ]` fällt durch: dort
 * stünden Entitäten, und die braucht kein Logo.
 */
const SVG_START =
  /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE\s+svg[^>[]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i;

/**
 * Was eine Datei ist, nach ihren ersten Bytes. Die Endung und der Typ, den der
 * Browser meldet, sind Behauptungen dessen, der hochlädt.
 */
export function sniffLogoType(bytes: Uint8Array): LogoMime | null {
  const starts = (signature: number[], at = 0) => signature.every((byte, i) => bytes[at + i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  const text = decodeUtf8(bytes);
  return text !== null && SVG_START.test(text) ? 'image/svg+xml' : null;
}

/**
 * Das Logo als Data-URI.
 *
 * Ein SVG ist Text, und Base64 macht jeden Text um ein Drittel länger. Es geht
 * deshalb auch prozentkodiert, und genommen wird die kürzere Fassung: bei 15 KB
 * für die ganze Seite entscheidet das, ob ein Logo hineinpasst. Am Bild ändert
 * keine der beiden etwas.
 */
export function logoDataUri(logo: LogoFile): string {
  const base64 = `data:${logo.mime};base64,${logo.data}`;
  if (logo.mime !== 'image/svg+xml') return base64;

  const bytes = base64ToBytes(logo.data);
  const text = bytes ? decodeUtf8(bytes) : null;
  if (text === null) return base64;

  // Zurückgenommen wird nur, was in einem Attribut in Anführungszeichen ohne
  // Maskierung stehen darf. Der Apostroph wird kodiert: als `&#39;` wäre er länger.
  const encoded = encodeURIComponent(text)
    .replace(/%20/g, ' ')
    .replace(/%3D/g, '=')
    .replace(/%3A/g, ':')
    .replace(/%2F/g, '/')
    .replace(/%2C/g, ',')
    .replace(/%3B/g, ';')
    .replace(/'/g, '%27');
  const plain = `data:image/svg+xml;charset=utf-8,${encoded}`;
  return plain.length < base64.length ? plain : base64;
}

/** Was `ui/static/page.ts` aus dem Design braucht. */
export function designTheme(design: PageDesign): StaticTheme {
  return {
    accent: design.colors.accent,
    background: design.colors.background,
    text: design.colors.text,
    ...(design.logo.kind === 'strix'
      ? {}
      : { logo: design.logo.kind === 'none' ? null : { src: logoDataUri(design.logo), ...(design.logo.dark ? { darkSrc: logoDataUri(design.logo.dark) } : {}) } }),
    ...(design.brand ? { brand: design.brand } : {}),
    ...(design.footer ? { footer: design.footer } : {}),
  };
}

/* ── Prüfen ── */

export type DesignParse = { ok: true; design: PageDesign } | { ok: false; error: string };

const fail = (error: string): DesignParse => ({ ok: false, error });

type T = Translator['t'];

/** `null` und `undefined` heißen Vorgabe. Ein leerer Text ist keine Vorgabe, sondern ein Fehler. */
function readText(value: unknown, name: string, max: number, t: T): { value: string | null } | { error: string } {
  if (value === null || value === undefined) return { value: null };
  if (typeof value !== 'string') return { error: t('{name} ist kein Text.', { name }) };
  const text = oneLine(value);
  if (!text) return { error: t('{name} darf nicht leer sein. Für den Text von Strix setzen Sie das Feld zurück.', { name }) };
  if (text.length > max) return { error: t('{name} ist länger als {max} Zeichen.', { name, max }) };
  return { value: text };
}

/** Ein Feld, das leer bleiben darf (Schriftzug, Fußzeile). */
function readOptionalText(value: unknown, name: string, max: number, t: T): { value: string } | { error: string } {
  if (value === null || value === undefined) return { value: '' };
  if (typeof value !== 'string') return { error: t('{name} ist kein Text.', { name }) };
  const text = oneLine(value);
  if (text.length > max) return { error: t('{name} ist länger als {max} Zeichen.', { name, max }) };
  return { value: text };
}

function readColor(value: unknown, name: string, t: T): { value: string | null } | { error: string } {
  if (value === null || value === undefined || value === '') return { value: null };
  if (!isHexColor(value)) return { error: t('{name} ist keine Farbe in der Form #rrggbb.', { name }) };
  return { value: value.toLowerCase() };
}

/** Ein Logo, das in keine Seite passen kann, schon vor dem Entpacken. */
function logoTooLargeMessage(locale: Locale, max: number): string {
  const { t } = createTranslator(locale);
  if (max !== PAGE_MAX_BYTES) return t('Das Bild ist zu groß. Erlaubt sind bis {max} KB.', { max: formatNumber(locale, max / 1024) });
  return t(
    'Das Logo ist zu groß. Die ganze Seite darf samt Logo höchstens {max} Bytes haben.',
    { max: formatNumber(locale, PAGE_MAX_BYTES) }
  );
}

function byteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Die eigene HTML-Datei. Die Größe der ganzen Seite prüft `designSizeError`. */
function readSource(value: unknown, name: string, t: T, locale: Locale): { value: string } | { error: string } {
  if (value === null || value === undefined) return { value: '' };
  if (typeof value !== 'string') return { error: t('{name} ist kein Text.', { name }) };
  const text = cleanCustomSource(value);
  const bytes = byteSize(text);
  if (bytes > PAGE_MAX_BYTES) {
    return {
      error: t('{name} hat {bytes} Bytes. Eine ganze Seite darf höchstens {max} Bytes haben.', {
        name,
        bytes: formatNumber(locale, bytes),
        max: formatNumber(locale, PAGE_MAX_BYTES),
      }),
    };
  }
  return { value: text };
}

function readCustom(value: unknown, mode: PageMode, t: T, locale: Locale): { value: CustomPage } | { error: string } {
  if (value !== null && value !== undefined && !isRecord(value)) return { error: t('Die eigene HTML-Datei ist ungültig.') };
  const raw = isRecord(value) ? value : {};

  // Ein früher gespeichertes `css` fällt hier weg: die Datei ist jetzt das HTML allein.
  const html = readSource(raw.html, t('Das HTML'), t, locale);
  if ('error' in html) return html;

  // Leer stört nur, wer die Datei ausliefert: liegt bei einer anderen Art eine
  // leere Vorlage, soll sie das Speichern dort nicht aufhalten.
  if (mode === 'custom' && !html.value) {
    return { error: t('Das HTML ist leer. Geben Sie die ganze Seite ein oder wählen Sie eine andere Art.') };
  }
  return { value: { html: html.value } };
}

/** Für die Route, die einen zu großen Rumpf gar nicht erst liest: dort kann das Logo oder das eigene HTML schuld sein. */
export function requestTooLargeMessage(locale: Locale = DEFAULT_LOCALE): string {
  return createTranslator(locale).t(
    'Die Eingabe ist zu groß. Jede Seite darf samt Logo oder eigenem HTML höchstens {max} Bytes haben.',
    { max: formatNumber(locale, PAGE_MAX_BYTES) }
  );
}

function readLogo(value: unknown, t: T, locale: Locale, max: number): { value: DesignLogo } | { error: string } {
  if (value === null || value === undefined) return { value: { kind: 'strix' } };
  if (!isRecord(value)) return { error: t('Das Logo ist ungültig.') };
  if (value.kind === 'strix' || value.kind === 'none') return { value: { kind: value.kind } };
  if (value.kind !== 'custom') return { error: t('Das Logo ist ungültig.') };
  const file = readLogoFile(value, t, locale, max);
  if ('error' in file) return file;
  if (value.dark === null || value.dark === undefined) return { value: { kind: 'custom', ...file.value } };
  const dark = readLogoFile(value.dark, t, locale, max);
  return 'error' in dark ? dark : { value: { kind: 'custom', ...file.value, dark: dark.value } };
}

function readLogoFile(value: unknown, t: T, locale: Locale, max: number): { value: LogoFile } | { error: string } {
  if (!isRecord(value) || typeof value.data !== 'string') return { error: t('Das Logo ist ungültig.') };
  // Mehr Base64 kann kein Logo tragen, das passt. Vor dem Entpacken geprüft.
  if (value.data.length > Math.ceil(max / 3) * 4) return { error: logoTooLargeMessage(locale, max) };
  const bytes = base64ToBytes(value.data);
  if (!bytes) return { error: t('Das Logo ließ sich nicht lesen.') };
  const mime = sniffLogoType(bytes);
  if (!mime) {
    return {
      error: t('Das Logo ist kein SVG, PNG, JPEG oder WebP. Geprüft wird der Inhalt der Datei, nicht ihre Endung.'),
    };
  }
  return { value: { mime, data: value.data } };
}

/**
 * Aus einer Eingabe ein Design, oder der Grund, warum nicht.
 *
 * Die eine Prüfung für Formular, Route und gelesene Zeile. Sie sagt nichts über
 * die Größe der fertigen Seiten: die hängt an den Vorlagen und steht in
 * `design-pages.ts` (`designSizeError`).
 *
 * `messages` ist die Sprache des Grundes, also die der Oberfläche, nicht die
 * der Seiten (`design.locale`). `logoMax` ist größer, wo nicht HAProxy die Seite
 * ausliefert (`lib/portal/design-store.ts`).
 */
export function parsePageDesign(raw: unknown, messages: Locale = DEFAULT_LOCALE, logoMax = PAGE_MAX_BYTES): DesignParse {
  const { t } = createTranslator(messages);
  if (!isRecord(raw)) return fail(t('Das Design ist ungültig.'));

  const colorsIn = isRecord(raw.colors) ? raw.colors : {};
  const accent = readColor(colorsIn.accent, t('Die Akzentfarbe'), t);
  if ('error' in accent) return fail(accent.error);
  const background = readColor(colorsIn.background, t('Der Hintergrund'), t);
  if ('error' in background) return fail(background.error);
  const text = readColor(colorsIn.text, t('Die Textfarbe'), t);
  if ('error' in text) return fail(text.error);

  const logo = readLogo(raw.logo, t, messages, logoMax);
  if ('error' in logo) return fail(logo.error);

  const brand = readOptionalText(raw.brand, t('Der Schriftzug'), DESIGN_TEXT_LIMITS.brand, t);
  if ('error' in brand) return fail(brand.error);
  const footer = readOptionalText(raw.footer, t('Die Fußzeile'), DESIGN_TEXT_LIMITS.footer, t);
  if ('error' in footer) return fail(footer.error);

  const errors: Partial<Record<number, ErrorTextOverride>> = {};
  if (raw.errors !== null && raw.errors !== undefined) {
    if (!isRecord(raw.errors)) return fail(t('Die Texte der Fehlerseiten sind ungültig.'));
    for (const [key, value] of Object.entries(raw.errors)) {
      const status = Number(key);
      if (!ERROR_PAGE_STATUSES.includes(status)) {
        return fail(t('Für den Status {status} gibt es keine Fehlerseite.', { status: key }));
      }
      if (value === null || value === undefined) continue;
      if (!isRecord(value)) return fail(t('Die Texte für den Status {status} sind ungültig.', { status }));
      const title = readText(value.title, t('Die Überschrift für {status}', { status }), DESIGN_TEXT_LIMITS.title, t);
      if ('error' in title) return fail(title.error);
      const body = readText(value.text, t('Der Text für {status}', { status }), DESIGN_TEXT_LIMITS.text, t);
      if ('error' in body) return fail(body.error);
      const entry: ErrorTextOverride = {
        ...(title.value === null ? {} : { title: title.value }),
        ...(body.value === null ? {} : { text: body.value }),
      };
      if (Object.keys(entry).length > 0) errors[status] = entry;
    }
  }

  const lockIn = isRecord(raw.lock) ? raw.lock : {};
  const lockTitle = readText(lockIn.title, t('Die Überschrift der Passwortabfrage'), DESIGN_TEXT_LIMITS.title, t);
  if ('error' in lockTitle) return fail(lockTitle.error);
  const lockSubtitle = readText(lockIn.subtitle, t('Der Text der Passwortabfrage'), DESIGN_TEXT_LIMITS.text, t);
  if ('error' in lockSubtitle) return fail(lockSubtitle.error);
  const lockSubmit = readText(lockIn.submit, t('Die Beschriftung des Knopfs'), DESIGN_TEXT_LIMITS.submit, t);
  if ('error' in lockSubmit) return fail(lockSubmit.error);

  if (raw.locale !== undefined && raw.locale !== null && !isLocale(raw.locale)) {
    return fail(t('Die Sprache der Vorgabetexte ist Deutsch oder Englisch.'));
  }

  const own = {
    colors: { accent: accent.value, background: background.value, text: text.value },
    logo: logo.value,
    brand: brand.value,
    footer: footer.value,
    errors,
    lock: { title: lockTitle.value, subtitle: lockSubtitle.value, submit: lockSubmit.value },
  };

  if (raw.mode !== undefined && raw.mode !== null && !PAGE_MODES.includes(raw.mode as PageMode)) {
    return fail(t('Die Art der Fehlerseiten ist unbekannt.'));
  }
  // Eine Zeile von vor der Wahl: ein eigenes Design bleibt eines.
  const mode: PageMode = PAGE_MODES.includes(raw.mode as PageMode)
    ? (raw.mode as PageMode)
    : hasOwnDesign(own)
      ? 'designed'
      : 'standard';

  const custom = readCustom(raw.custom, mode, t, messages);
  if ('error' in custom) return fail(custom.error);

  return {
    ok: true,
    design: {
      mode,
      ...own,
      locale: isLocale(raw.locale) ? raw.locale : 'de',
      custom: custom.value,
    },
  };
}

/* ── Das Design, das gerade gilt ──
 *
 * `renderErrorFile` und `lockPages` werden an Stellen aufgerufen, die kein
 * Design kennen und keines kennen sollen: der Vergleich mit der Datei auf der
 * Platte, die Seiten der Passwortsperre vor jedem Schreibvorgang
 * (`provision.ts`). Sie nehmen, was hier steht.
 *
 * Gesetzt wird es beim Start (`lib/bootstrap.ts`) und bei jedem Lesen und
 * Speichern (`page-design-store.ts`). Am globalen Objekt und nicht im Modul:
 * Next baut die Routen einzeln, und jede hätte sonst ihre eigene Fassung.
 * Strix läuft als genau eine Instanz, das setzt auch der Lock in `provision.ts`
 * voraus.
 */

const holder = globalThis as typeof globalThis & { __strixPageDesign?: PageDesign };

export function activeDesign(): PageDesign {
  return holder.__strixPageDesign ?? defaultPageDesign();
}

export function setActiveDesign(design: PageDesign): void {
  holder.__strixPageDesign = design;
}
