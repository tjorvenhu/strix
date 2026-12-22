/**
 * Das Logo für Seiten ohne Stylesheet und ohne zweite Anfrage: `public/tyto-logo.svg`
 * als Text.
 *
 * Als Text im Modul, weil eine eigenständige Seite nichts nachladen kann (siehe `page.ts`).
 * `tests/ui/static-logo.test.ts` vergleicht den Text mit der Datei: wer das Logo tauscht,
 * erfährt dort, dass diese Fassung nachgezogen werden muss.
 */
export const STATIC_LOGO_SVG =
  `<svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" viewBox="5 2 199 60" role="img" aria-label="Tyto"><path fill="#1d5fd1" fill-rule="evenodd" d="M32 3C41.5 3 50.5 5.4 57.5 9.6C59 29 54.5 47.5 32 61C9.5 47.5 5 29 6.5 9.6C13.5 5.4 22.5 3 32 3ZM32 20.5C28.6 12.6 18.4 11 14.6 17.6C10 26.6 17 42 32 52.4C47 42 54 26.6 49.4 17.6C45.6 11 35.4 12.6 32 20.5Z"/><path fill="#c97a08" fill-rule="evenodd" d="M17.4 26.4C18.2 21.6 25.4 21.8 28 27.4C29.4 31.6 25.4 35.2 21.4 33.4C18.6 32.2 17 29.4 17.4 26.4ZM46.6 26.4C45.8 21.6 38.6 21.8 36 27.4C34.6 31.6 38.6 35.2 42.6 33.4C45.4 32.2 47 29.4 46.6 26.4ZM32 26L34.6 38.6L32 47L29.4 38.6Z"/><path fill="#14181f" fill-rule="evenodd" d="M76 15.5H102V22.7H92.8V48.5H85.2V22.7H76ZM104 15.5H112.8L120.4 28.6L128 15.5H136.8L124.2 36.2V48.5H116.6V36.2ZM138.8 15.5H164.8V22.7H155.6V48.5H148V22.7H138.8ZM185.4 14.8A17.2 17.2 0 1 1 185.4 49.2A17.2 17.2 0 1 1 185.4 14.8ZM185.4 22.3A9.7 9.7 0 1 0 185.4 41.7A9.7 9.7 0 1 0 185.4 22.3Z"/></svg>`
