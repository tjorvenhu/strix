/**
 * Das Logo für Seiten ohne Stylesheet und ohne zweite Anfrage: `public/strix-logo.svg`
 * als Text.
 *
 * Als Text im Modul, weil eine eigenständige Seite nichts nachladen kann (siehe `page.ts`).
 * `tests/ui/static-logo.test.ts` vergleicht den Text mit der Datei: wer das Logo tauscht,
 * erfährt dort, dass diese Fassung nachgezogen werden muss.
 */
export const STATIC_LOGO_SVG =
  `<svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" viewBox="5 2 212 60" role="img" aria-label="Strix"><path fill="#1d5fd1" fill-rule="evenodd" d="M32 3C41.5 3 50.5 5.4 57.5 9.6C59 29 54.5 47.5 32 61C9.5 47.5 5 29 6.5 9.6C13.5 5.4 22.5 3 32 3ZM32 20.5C28.6 12.6 18.4 11 14.6 17.6C10 26.6 17 42 32 52.4C47 42 54 26.6 49.4 17.6C45.6 11 35.4 12.6 32 20.5Z"/><path fill="#c97a08" fill-rule="evenodd" d="M17.4 26.4C18.2 21.6 25.4 21.8 28 27.4C29.4 31.6 25.4 35.2 21.4 33.4C18.6 32.2 17 29.4 17.4 26.4ZM46.6 26.4C45.8 21.6 38.6 21.8 36 27.4C34.6 31.6 38.6 35.2 42.6 33.4C45.4 32.2 47 29.4 46.6 26.4ZM32 26L34.6 38.6L32 47L29.4 38.6Z"/><path fill="#14181f" fill-rule="evenodd" d="M97.6 24.6C95.9 22.5 93.3 21.5 90.2 21.5C86.8 21.5 84.8 22.7 84.8 24.7C84.8 26.7 86.7 27.5 91.6 28.4C99.6 29.9 103.4 32.9 103.4 38.9C103.4 45.3 98.2 49.2 90 49.2C83.4 49.2 78.4 47 75.2 43L80.6 38.2C82.9 41 86 42.5 90 42.5C93.8 42.5 95.8 41.3 95.8 39.2C95.8 37.2 94 36.3 88.8 35.3C81 33.8 77.2 30.8 77.2 25C77.2 18.8 82.2 14.8 90.2 14.8C95.8 14.8 100 16.6 102.9 20ZM106.6 15.5H132.6V22.7H123.4V48.5H115.8V22.7H106.6ZM137.4 15.5H151.6C158.8 15.5 163.2 19.5 163.2 26C163.2 30.7 160.8 34.1 156.6 35.6L164.6 48.5H155.8L148.7 36.5H145V48.5H137.4ZM145 22.4V29.8H150.9C153.9 29.8 155.5 28.5 155.5 26.1C155.5 23.7 153.9 22.4 150.9 22.4ZM169.4 15.5H177V48.5H169.4ZM181.6 15.5H190.6L198.1 26.3L205.6 15.5H214.4L202.5 31.8L214.8 48.5H205.8L198 37.4L190.1 48.5H181.4L193.6 32Z"/></svg>`
