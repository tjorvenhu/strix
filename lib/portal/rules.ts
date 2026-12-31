/** Was am Captive Portal einstellbar ist. Rein: Oberfläche, Route und Einstellungen fragen dasselbe. */

import { msg, type Message } from '../i18n/translate';

export const PORTAL_MINUTES = [15, 30, 60, 120, 240, 480, 720, 1440] as const;
export const DEFAULT_PORTAL_MINUTES = 60;

export const validPortalMinutes = (value: unknown): value is number => (PORTAL_MINUTES as readonly unknown[]).includes(value);

export const BAD_MINUTES: Message = msg('Diese Dauer gibt es nicht. Möglich sind: {values} Minuten.', { values: PORTAL_MINUTES.join(', ') });
