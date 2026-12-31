/**
 * Das PROXY-Protokoll zum Ziel: HAProxy stellt jeder Verbindung eine Zeile voran, aus der das Ziel die
 * echte Adresse des Besuchers liest. Version 1 ist Text, Version 2 binär. Das Ziel muss es erwarten: eines, das es
 * nicht kennt, hält die Zeile für den Anfang der Anfrage und antwortet mit einem Fehler.
 *
 * Die andere Richtung, von einem Load Balancer davor, steht in `listeners.ts`. Rein.
 */

export type SendProxy = 'v1' | 'v2';

export const SEND_PROXY_WORDS: Record<SendProxy, string> = { v1: 'send-proxy', v2: 'send-proxy-v2' };

/** Der Healthcheck schickt sie von selbst mit, solange er denselben Port prüft. */
export const sendProxyParam = (version: SendProxy | null | undefined): string => (version ? ` ${SEND_PROXY_WORDS[version]}` : '');

export function sendProxyOf(word: string | undefined): SendProxy | null {
  return word === SEND_PROXY_WORDS.v1 ? 'v1' : word === SEND_PROXY_WORDS.v2 ? 'v2' : null;
}

/** Aus einem Request-Rumpf. Nur `null` schaltet ab, ein unbekannter Wert geht durch und wird von der Prüfung abgelehnt. */
export const readSendProxyInput = (value: unknown): SendProxy | null => (value === undefined || value === null ? null : (String(value).trim() as SendProxy));
export const isSendProxy = (value: unknown): value is SendProxy | null | undefined => value === null || value === undefined || value === 'v1' || value === 'v2';
