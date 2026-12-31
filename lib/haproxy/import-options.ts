/**
 * Was eine fremde Konfiguration an Healthcheck, Umschreibung und Komprimierung hinschreibt, in den Angaben,
 * die ein Ziel in Strix kennt. Jede Funktion bekommt die Wörter einer Zeile, wie `import.ts` sie zerlegt.
 *
 * Dieselbe Regel wie dort: es wird nicht geraten. `null` heißt, dass Strix die Zeile nicht abbildet.
 *
 * Rein. `tests/haproxy/import.test.ts`.
 */

import { validateHealthcheck, type HealthcheckOptions } from './healthcheck';
import { isRewritePrefix, type PathRewrite } from './path-rewrite';

/* ── Healthcheck ── */

export interface ForeignCheck extends HealthcheckOptions {
  /** Ob alles daran übernommen ist. Sonst sagt der Hinweis, was Strix stattdessen prüft. */
  exact: boolean;
}

/** `option httpchk …` und die `http-check`-Zeilen eines Backends. */
export function readForeignCheck(lines: readonly (readonly string[])[]): ForeignCheck {
  // Ohne `expect` zählen für HAProxy 2xx und 3xx.
  const check: ForeignCheck = { healthcheckPath: '/', healthcheckHost: null, healthcheckStatus: '200-399', exact: true };
  let method = 'OPTIONS';
  // Strix schickt eine Anfrage und erwartet eine Antwort. Eine Folge davon ist mehr, als es prüft.
  const seen = new Set<string>();

  for (const words of lines) {
    if (words[0].toLowerCase() === 'option') {
      const rest = words.slice(2);
      if (rest.length === 1) check.healthcheckPath = rest[0];
      if (rest.length > 1) [method, check.healthcheckPath] = rest;
      // Die alte Schreibweise hängt die Kopfzeilen an die Fassung: `HTTP/1.1\r\nHost:\ app.example.org`.
      const headers = rest.slice(2).join(' ').split('\r\n').slice(1).filter(Boolean);
      for (const header of headers) {
        const host = /^host:\s*(\S+)$/i.exec(header);
        if (host) check.healthcheckHost = host[1].toLowerCase();
        else check.exact = false;
      }
      continue;
    }
    const [, kind, ...rest] = words;
    if (seen.has(kind)) check.exact = false;
    seen.add(kind);
    if (kind === 'send') {
      for (let i = 0; i < rest.length; ) {
        const word = rest[i];
        if (word === 'meth') method = rest[i + 1] ?? '';
        else if (word === 'uri') check.healthcheckPath = rest[i + 1] ?? '';
        else if (word === 'hdr' && rest[i + 1]?.toLowerCase() === 'host') check.healthcheckHost = (rest[i + 2] ?? '').toLowerCase();
        else if (word !== 'ver') check.exact = false;
        i += word === 'hdr' ? 3 : 2;
      }
    } else if (kind === 'expect' && rest.length === 2 && rest[0] === 'status' && validateHealthcheck({ healthcheckStatus: rest[1] }) === null) {
      check.healthcheckStatus = rest[1];
    } else {
      // Etwa `expect string` oder `rstatus`: Strix liest nur Codes. Weit statt eng, sonst fiele ein gesundes Ziel aus.
      check.exact = false;
      check.healthcheckStatus = '200-499';
    }
  }
  if (method.toUpperCase() !== 'GET') check.exact = false;
  // `%[…]` darin ist ein Ausdruck, den Strix nicht schreibt.
  if (check.healthcheckHost && validateHealthcheck({ healthcheckHost: check.healthcheckHost })) {
    check.healthcheckHost = null;
    check.exact = false;
  }
  return check;
}

/* ── Pfade umschreiben ── */

/** Ein Muster ohne Sonderzeichen als Text. `\.` meint den Punkt, ein nackter Punkt träfe auch anderes. */
const literal = (pattern: string) => pattern.replace(/\\([.+-])/g, '$1').replace(/\[([.+])\]/g, '$1');

const slim = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

function asRewrite(from: string, to: string): PathRewrite | null {
  const rewrite = { from: slim(from) || '/', to: slim(to) || '/' };
  return isRewritePrefix(rewrite.from) && isRewritePrefix(rewrite.to) && rewrite.from !== rewrite.to ? rewrite : null;
}

/** `<anfang><trenner>(.*)`: was zwischen Anfang und Rest steht, sagt, ob der Schrägstrich zum Rest gehört. */
const PATTERN = /^\^?(\/(?:[A-Za-z0-9_~@:=,/-]|\\[.+-]|\[[.+]\])*?)(\(\/\)\?|\(\/\|\$\)|\(\/\+\|\$\)|\(\?:\/\|\$\)|\/\?|\/)?\(\.\*\)\$?$/;
const REPLACES = /^(\/?[A-Za-z0-9._~@:+=,/-]*?)\\([1-9])$/;
const REGSUB = /^%\[path,regsub\(\^?(\/[^,()]*?)(\/\?|\/)?,(\/[^,()]*)?\)\]$/;

/**
 * Eine Regel aus `http-request`, ohne ihre Bedingung: `replace-path`, `replace-uri` oder `set-path`, die den
 * Anfang des Pfads wegnimmt oder ersetzt. Die üblichen Schreibweisen unterscheiden sich darin, was mit
 * `/app` ohne Schrägstrich und mit `/apple` geschieht, und das steht im Hinweis.
 */
export function readForeignRewrite(words: readonly string[]): PathRewrite | null {
  const [action, pattern = '', format = ''] = words;

  if (action === 'set-path' && words.length === 2) {
    const added = /^(\/[A-Za-z0-9._~@:+=,/-]*)%\[path\]$/.exec(pattern);
    if (added) return asRewrite('/', added[1]);
    const cut = REGSUB.exec(pattern);
    if (!cut) return null;
    const [, from, separator, to = ''] = cut;
    // `regsub(^/app/,)` machte aus `/app/x` ein `x` ohne Schrägstrich, das ist keine Umschreibung eines Anfangs.
    if (separator ? !to.endsWith('/') : to.endsWith('/')) return null;
    return asRewrite(literal(from), to);
  }

  if (!(action === 'replace-path' || action === 'replace-uri') || words.length !== 3) return null;
  const replaces = REPLACES.exec(format);
  if (!replaces) return null;
  const [, to, group] = replaces;
  if (/^\^?\(\.\*\)\$?$/.test(pattern) || /^\^?\(\/\.\*\)\$?$/.test(pattern)) {
    return group === '1' && !to.endsWith('/') ? asRewrite('/', to) : null;
  }
  const match = PATTERN.exec(pattern);
  if (!match) return null;
  const [, from, separator = ''] = match;
  // Welche Klammer den Rest trägt: `(/)?` und `(/|$)` sind selbst eine, `(?:…)` nicht.
  const rest = /^\((?!\?:)/.test(separator) ? '2' : '1';
  if (group !== rest) return null;
  // Nimmt das Muster den Schrägstrich mit, muss der Ersatz ihn wieder hinschreiben, sonst nicht.
  if (separator ? !to.endsWith('/') : to.endsWith('/')) return null;
  return asRewrite(literal(from), to);
}

/* ── Komprimierung ── */

/** Ob die Zeile zu dem gehört, was die Komprimierung in Strix tut. */
export function readForeignCompression(words: readonly string[]): 'algo' | 'type' | 'offload' | null {
  const [, kind, ...rest] = words;
  if (kind === 'algo' || kind === 'algo-res') return rest.includes('gzip') ? 'algo' : null;
  if (kind === 'type' || kind === 'type-res') return 'type';
  return kind === 'offload' && rest.length === 0 ? 'offload' : null;
}
