/**
 * Pfade umschreiben: das Ziel bekommt einen anderen Anfang des Pfads, als der Besucher aufruft.
 *
 *     /app/preise → /preise        der Anfang /app fällt weg (`to: '/'`)
 *     /app/preise → /shop/preise   er wird ersetzt
 *     /preise     → /shop/preise   mit `from: '/'` kommt einer davor
 *
 * Eine Zeile im Backend, am Ziel und an jeder Pfad-Regel für sich. Das Backend kommt nach allen Regeln
 * des Frontends an die Reihe: Sperren, Ausnahmen, Weichen, Schutzregeln und das Log sehen deshalb
 * weiter den Pfad, den der Besucher aufgerufen hat.
 *
 * ── Was dabei gilt ──
 *
 * - Ein Anfang endet an einem Schrägstrich: `/app` meint `/app` und `/app/…`, nicht `/apple`.
 * - `/app` ohne Schrägstrich am Ende wird zu `/`. Einen leeren Pfad gibt es nicht.
 * - Beim Wegnehmen gehen auch mehrere Schrägstriche mit: aus `/app//boese.example` würde sonst
 *   `//boese.example`, und das lesen Anwendungen als Adresse eines anderen Servers.
 * - Die Parameter hinter dem `?` bleiben, wie sie sind.
 * - Die Antwort bleibt unberührt: `Location`, Cookie-Pfade und Links, die das Ziel selbst schreibt,
 *   nennen den Pfad, den es kennt (docs/reverse-proxy.md, „Pfade umschreiben“).
 *
 * Rein. Geprüft gegen HAProxy 2.8, 3.0 und 3.4 (`scripts/verify-target-options.ts`).
 */

import { msg, type Message } from '../i18n/translate';

export interface PathRewrite {
  /** Der Anfang, den der Besucher aufruft. `/` meint jeden Pfad. */
  from: string;
  /** Der Anfang, den das Ziel bekommt. `/`: `from` fällt weg. */
  to: string;
}

/** Buchstaben, die weder im Muster noch im Ersatz etwas bedeuten, Punkt und Plus ausgenommen (`escaped`). */
const PREFIX = /^(?:\/|(?:\/[A-Za-z0-9._~@:+=,-]+)+)$/;
export const REWRITE_PATH_MAX = 200;

export function isRewritePrefix(path: string): boolean {
  return path.length <= REWRITE_PATH_MAX && PREFIX.test(path) && !path.split('/').some((part) => part === '.' || part === '..');
}

const escaped = (path: string) => path.replace(/[.+]/g, '[$&]');
const plain = (pattern: string) => pattern.replace(/\[([.+])\]/g, '$1');

const LINE = 'http-request replace-path ';

export function rewriteLine({ from, to }: PathRewrite): string {
  if (to === '/') return `${LINE}^${escaped(from)}(/+|$)(.*)$ /\\2`;
  return `${LINE}^${from === '/' ? '(/.*)' : `${escaped(from)}(/.*)?`}$ ${to}\\1`;
}

const REMOVES = /^http-request replace-path \^(\S+)\(\/\+\|\$\)\(\.\*\)\$ \/\\2$/;
const REPLACES = /^http-request replace-path \^(\S*)\(\/\.\*\)\??\$ (\S+)\\1$/;

/** Die Zeile als Umschreibung. `null`: so hätte `rewriteLine` sie nicht geschrieben. */
export function readRewriteLine(line: string): PathRewrite | null {
  const removes = REMOVES.exec(line);
  const replaces = removes ? null : REPLACES.exec(line);
  const rewrite = removes ? { from: plain(removes[1]), to: '/' } : replaces ? { from: plain(replaces[1]) || '/', to: replaces[2] } : null;
  return rewrite && validateRewrite(rewrite) === null && rewriteLine(rewrite) === line ? rewrite : null;
}

export function validateRewrite({ from, to }: PathRewrite): Message | null {
  for (const path of [from, to]) {
    if (!isRewritePrefix(path)) {
      return msg('Ungültiger Pfad zum Umschreiben: „{path}“. Er beginnt mit / und endet ohne, etwa /app. Leerzeichen, %, ? und * gehen nicht.', { path });
    }
  }
  return from === to ? msg('Der Pfad {path} würde durch sich selbst ersetzt.', { path: from }) : null;
}

/** Ein Schrägstrich am Ende sagt nichts: `/app/` und `/app` meinen denselben Anfang. */
const trimmed = (value: unknown) => {
  const path = String(value ?? '').trim();
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
};

/** Aus einem Request-Rumpf. Ohne zwei Angaben ist es keine Umschreibung, eine halbe fällt in der Prüfung auf. */
export function readRewriteInput(value: unknown): PathRewrite | null {
  if (typeof value !== 'object' || value === null) return null;
  const { from, to } = value as Record<string, unknown>;
  const rewrite = { from: trimmed(from), to: trimmed(to) };
  return rewrite.from === '' && rewrite.to === '' ? null : rewrite;
}

/** Was das Ziel bekommt, für das Beispiel im Formular und die Tests. */
export function rewritePath({ from, to }: PathRewrite, path: string): string {
  const base = from === '/' ? '' : from;
  if (path !== base && !path.startsWith(`${base}/`)) return path;
  const rest = path.slice(base.length);
  return to === '/' ? `/${rest.replace(/^\/+/, '')}` : `${to}${rest}`;
}
