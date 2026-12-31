import { msgid } from '@/lib/i18n/translate';

/**
 * Wo steht, was geschah. Nur ein Fehler vom Server trägt eine Kennung (`digest`), und nur er steht im
 * Log des Containers. Alles andere geschah im Browser, davon weiß der Server nichts.
 */
export function pageErrorText(error: { digest?: string }): string {
  return error.digest
    ? msgid('Der Server hat einen Fehler gemeldet. Was geschehen ist, steht im Log des Containers strix, Kennung {digest}.')
    : msgid('Der Fehler ist in Ihrem Browser aufgetreten, nicht auf dem Server.');
}
