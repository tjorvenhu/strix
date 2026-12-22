/**
 * Hell oder dunkel: die Wahl im Browser.
 *
 * Ein Cookie und kein `localStorage`, weil das Wurzel-Layout es auf dem Server
 * liest und `data-theme` schon in der ersten Antwort steht. Sonst erschiene die
 * Seite kurz in der anderen Fassung. Ohne Wahl gilt das System
 * (`color-scheme: light dark` in `ui/css/08-shell-tokens.css`).
 *
 * Ohne einen Import: Server und Browser brauchen dieselbe Antwort.
 */

export type Theme = 'system' | 'light' | 'dark';

export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

/** Nicht `httpOnly`: der Umschalter setzt es im Browser. Geheim ist daran nichts. */
export const THEME_COOKIE = 'strix-theme';

const MAX_AGE = 365 * 24 * 60 * 60;

export function parseTheme(value: string | null | undefined): Theme {
  return value === 'light' || value === 'dark' ? value : 'system';
}

/** Im Browser: Cookie setzen und die Seite sofort umstellen. */
export function applyTheme(theme: Theme): void {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${MAX_AGE}; samesite=lax`;
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** Im Browser: was gerade gilt. */
export function currentTheme(): Theme {
  return parseTheme(document.documentElement.dataset.theme);
}
