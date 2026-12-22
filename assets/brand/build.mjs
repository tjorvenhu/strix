/**
 * Baut alle Fassungen des Logos aus den drei Zeichnungen unten:
 *
 *   node assets/brand/build.mjs
 *
 * Danach `ui/static/logo.ts` prüfen (`tests/ui/static-logo.test.ts`): die Seiten
 * von HAProxy tragen das Logo als Text, das Skript schreibt ihn mit.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

/** Der Kopf der Schleiereule: ein Schild mit ausgespartem, herzförmigem Gesicht. */
const SHIELD =
  'M32 3C41.5 3 50.5 5.4 57.5 9.6C59 29 54.5 47.5 32 61C9.5 47.5 5 29 6.5 9.6C13.5 5.4 22.5 3 32 3Z' +
  'M32 20.5C28.6 12.6 18.4 11 14.6 17.6C10 26.6 17 42 32 52.4C47 42 54 26.6 49.4 17.6C45.6 11 35.4 12.6 32 20.5Z';
/** Augen und Schnabel, frei im Gesicht. */
const FACE =
  'M17.4 26.4C18.2 21.6 25.4 21.8 28 27.4C29.4 31.6 25.4 35.2 21.4 33.4C18.6 32.2 17 29.4 17.4 26.4Z' +
  'M46.6 26.4C45.8 21.6 38.6 21.8 36 27.4C34.6 31.6 38.6 35.2 42.6 33.4C45.4 32.2 47 29.4 46.6 26.4Z' +
  'M32 26L34.6 38.6L32 47L29.4 38.6Z';
const WORD =
  'M76 15.5H102V22.7H92.8V48.5H85.2V22.7H76Z' +
  'M104 15.5H112.8L120.4 28.6L128 15.5H136.8L124.2 36.2V48.5H116.6V36.2Z' +
  'M138.8 15.5H164.8V22.7H155.6V48.5H148V22.7H138.8Z' +
  'M185.4 14.8A17.2 17.2 0 1 1 185.4 49.2A17.2 17.2 0 1 1 185.4 14.8Z' +
  'M185.4 22.3A9.7 9.7 0 1 0 185.4 41.7A9.7 9.7 0 1 0 185.4 22.3Z';

const LIGHT = { shield: '#1d5fd1', face: '#c97a08', word: '#14181f' };
const DARK = { shield: '#5ea4ff', face: '#ffbf4d', word: '#f2f4f7' };

const LOGO_BOX = '5 2 199 60';
const MARK_BOX = '2 2 60 60';

const path = (fill, d) => `<path fill="${fill}" fill-rule="evenodd" d="${d}"/>`;
const mark = (c) => path(c.shield, SHIELD) + path(c.face, FACE);
const svg = (box, body, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${extra}>${body}</svg>`;
const logo = (c, extra) => svg(LOGO_BOX, mark(c) + path(c.word, WORD), extra);

/** Das Symbol im Tab: heller Kopf auf eigener Fläche, damit es auf jedem Grund steht. */
const tile = (radius) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${radius}" fill="#15181e"/>` +
  `<g transform="translate(3.2 3.2) scale(.9)">${mark(DARK)}</g></svg>`;

const named = ' role="img" aria-label="Tyto"';
const files = {
  'public/tyto-logo.svg': logo(LIGHT, named),
  'public/tyto-logo-white.svg': logo(DARK, named),
  'public/tyto-mark.svg': svg(MARK_BOX, mark(LIGHT), named),
  'public/favicon.svg': tile(12),
  'assets/brand/tyto-logo.svg': logo(LIGHT, named),
  'assets/brand/tyto-logo-white.svg': logo(DARK, named),
  'assets/brand/tyto-mark.svg': svg(MARK_BOX, mark(LIGHT), named),
};
for (const [file, text] of Object.entries(files)) writeFileSync(file, `${text}\n`);

const png = (text, width, height, file) =>
  sharp(Buffer.from(text), { density: 600 }).resize(width, height, { fit: 'contain', background: '#0000' }).png().toFile(file);

mkdirSync('public/email', { recursive: true });
await png(tile(12), 32, 32, 'public/favicon-32x32.png');
await png(tile(12), 96, 96, 'public/favicon-96x96.png');
// iOS rundet selbst ab.
await png(tile(0), 180, 180, 'public/apple-touch-icon.png');
await png(logo(LIGHT, ''), 284, 86, 'public/email/tyto-logo.png');
await png(logo(DARK, ''), 284, 86, 'public/email/tyto-logo-dark.png');

const target = 'ui/static/logo.ts';
const source = readFileSync(target, 'utf8');
const text = logo(LIGHT, named).replace('<svg ', '<svg width="100%" height="100%" ');
writeFileSync(target, source.replace(/(export const STATIC_LOGO_SVG =\s*)`[^`]*`/, (_, head) => `${head}\`${text}\``));
